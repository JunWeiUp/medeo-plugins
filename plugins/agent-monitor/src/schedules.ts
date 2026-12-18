// Scheduled tasks inspector: user crontab + macOS LaunchAgents plists with Agent-related tagging & safe toggle.
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { CronJobEntry } from './types.ts';

const AGENT_HINT_RE = /\b(claude|codex|dsh|deepseek|antigravity|agy|gemini|opencode|agent|medeo|paseo|openclaw|mcp)\b/i;

const runExec = (cmd: string, args: string[], timeout = 4000) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }),
    );
  });

/** Parses `crontab -l` lines into structured CronJobEntry items. */
export function parseCrontab(stdout: string): CronJobEntry[] {
  const out: CronJobEntry[] = [];
  let idx = 0;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    // Skip environment variable assignments such as SHELL=/bin/zsh or PATH=...
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(line)) continue;
    let schedule = '';
    let command = '';
    if (line.startsWith('@')) {
      const m = /^(@\w+)\s+(.+)$/.exec(line);
      if (!m) continue;
      schedule = m[1];
      command = m[2].trim();
    } else {
      const m = /^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/.exec(line);
      if (!m) continue;
      schedule = m[1];
      command = m[2].trim();
    }
    idx++;
    const shortName = command.split(/\s+/)[0]?.split('/').pop() || `cron-${idx}`;
    out.push({
      id: `cron:${idx}:${shortName}`,
      source: 'crontab',
      name: shortName,
      schedule,
      command: command.slice(0, 260),
      enabled: true,
      filePath: null,
      label: null,
      agentRelated: AGENT_HINT_RE.test(command),
      lastExitCode: null,
    });
  }
  return out;
}

/** Parses `launchctl list` output into a map of label -> last exit code. */
export function parseLaunchctlList(stdout: string): Map<string, { pid: number | null; exitCode: number | null }> {
  const map = new Map<string, { pid: number | null; exitCode: number | null }>();
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('PID')) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 3) continue;
    const pid = cols[0] === '-' ? null : Number(cols[0]) || null;
    const exitCode = cols[1] === '-' ? null : Number(cols[1]);
    const label = cols.slice(2).join(' ');
    map.set(label, { pid, exitCode: Number.isFinite(exitCode) ? exitCode : null });
  }
  return map;
}

function formatCalendarInterval(cal: unknown): string {
  const formatOne = (item: Record<string, unknown>) => {
    const h = item.Hour !== undefined ? String(item.Hour).padStart(2, '0') : '*';
    const m = item.Minute !== undefined ? String(item.Minute).padStart(2, '0') : '00';
    const wd = item.Weekday !== undefined ? `W${item.Weekday} ` : '';
    const d = item.Day !== undefined ? `D${item.Day} ` : '';
    return `${wd}${d}${h}:${m}`;
  };
  if (Array.isArray(cal)) return cal.slice(0, 3).map(c => (c && typeof c === 'object' ? formatOne(c as Record<string, unknown>) : '*')).join(', ');
  if (cal && typeof cal === 'object') return formatOne(cal as Record<string, unknown>);
  return 'Scheduled';
}

/** Parses a JSON-converted LaunchAgent plist object into a CronJobEntry. */
export function parseLaunchAgentJson(
  data: Record<string, unknown>,
  filePath: string,
  runtimeStatus?: { pid: number | null; exitCode: number | null },
): CronJobEntry | null {
  const label = typeof data.Label === 'string' && data.Label.trim() ? data.Label.trim() : path.basename(filePath, '.plist');
  const args = Array.isArray(data.ProgramArguments)
    ? data.ProgramArguments.map(String)
    : typeof data.Program === 'string'
      ? [data.Program]
      : [];
  const command = args.join(' ').trim() || '(no command)';
  const disabled = data.Disabled === true;

  let schedule = 'On demand';
  if (typeof data.StartInterval === 'number' && data.StartInterval > 0) {
    const sec = data.StartInterval;
    schedule = sec >= 3600 ? `Every ${Math.round(sec / 3600)}h` : sec >= 60 ? `Every ${Math.round(sec / 60)}m` : `Every ${sec}s`;
  } else if (data.StartCalendarInterval) {
    schedule = formatCalendarInterval(data.StartCalendarInterval);
  } else if (data.KeepAlive) {
    schedule = 'KeepAlive';
  } else if (data.RunAtLoad) {
    schedule = 'At login';
  }

  return {
    id: `launchd:${label}`,
    source: 'launchd',
    name: label.split('.').slice(-2).join('.') || label,
    schedule,
    command: command.slice(0, 260),
    enabled: !disabled && Boolean(runtimeStatus || data.RunAtLoad || data.StartInterval || data.StartCalendarInterval || data.KeepAlive),
    filePath,
    label,
    agentRelated: AGENT_HINT_RE.test(`${label} ${command}`),
    lastExitCode: runtimeStatus?.exitCode ?? null,
  };
}

async function readPlistAsJson(filePath: string): Promise<Record<string, unknown> | null> {
  // Prefer plutil on macOS so both binary and XML plists decode accurately.
  const res = await runExec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', filePath], 3000);
  if (res.ok && res.stdout.trim().startsWith('{')) {
    try {
      return JSON.parse(res.stdout) as Record<string, unknown>;
    } catch { /* fallback below */ }
  }
  const raw = await readFile(filePath, 'utf8').catch(() => '');
  if (!raw.includes('<plist')) return null;
  const label = /<key>Label<\/key>\s*<string>([^<]+)<\/string>/.exec(raw)?.[1];
  const prog = /<key>Program<\/key>\s*<string>([^<]+)<\/string>/.exec(raw)?.[1];
  return label ? { Label: label, Program: prog ?? '' } : null;
}

export async function collectSchedules(home: string): Promise<CronJobEntry[]> {
  const [cronRes, launchctlRes] = await Promise.all([
    runExec('/usr/bin/crontab', ['-l'], 3000),
    runExec('/bin/launchctl', ['list'], 3000),
  ]);
  const crons = cronRes.ok ? parseCrontab(cronRes.stdout) : [];
  const runtimeMap = launchctlRes.ok ? parseLaunchctlList(launchctlRes.stdout) : new Map();

  const launchDir = path.join(home, 'Library', 'LaunchAgents');
  const files = await readdir(launchDir, { withFileTypes: true }).catch(() => []);
  const launchEntries: CronJobEntry[] = [];
  for (const f of files) {
    if (!f.isFile() || !f.name.endsWith('.plist')) continue;
    const full = path.join(launchDir, f.name);
    const data = await readPlistAsJson(full);
    if (!data) continue;
    const label = typeof data.Label === 'string' ? data.Label : path.basename(full, '.plist');
    const entry = parseLaunchAgentJson(data, full, runtimeMap.get(label));
    if (entry) launchEntries.push(entry);
  }

  return [...crons, ...launchEntries].sort((a, b) =>
    Number(b.agentRelated) - Number(a.agentRelated)
    || Number(b.enabled) - Number(a.enabled)
    || a.name.localeCompare(b.name),
  );
}

/** Safely enables or disables a user LaunchAgent inside ~/Library/LaunchAgents only. */
export async function toggleLaunchAgent(
  home: string,
  label: string,
  filePath: string,
  enable: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const expectedDir = path.resolve(home, 'Library', 'LaunchAgents');
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(`${expectedDir}/`) || !resolved.endsWith('.plist')) {
    return { ok: false, error: 'Refused: path is outside ~/Library/LaunchAgents' };
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (uid === null) return { ok: false, error: 'Unsupported platform' };
  const domain = `gui/${uid}`;
  const args = enable ? ['bootstrap', domain, resolved] : ['bootout', `${domain}/${label}`];
  const res = await runExec('/bin/launchctl', args, 5000);
  if (!res.ok) {
    // Fallback for legacy unload/load semantics when bootout returns already-unloaded.
    const fallback = await runExec('/bin/launchctl', [enable ? 'load' : 'unload', resolved], 5000);
    if (!fallback.ok) return { ok: false, error: (res.stderr || fallback.stderr || 'launchctl failed').trim().slice(0, 140) };
  }
  return { ok: true };
}
