// Unified Scheduled Tasks Inspector:
// Discovers T3 Code scheduled_tasks, Codex/ChatGPT Automations, Claude Desktop/Code scheduled tasks,
// Paseo schedules, user crontab, and macOS LaunchAgents (with safe LaunchAgent toggle).
import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { discoverClaudeConfigDirs, discoverClaudeDesktopDataDirs } from './claude-paths.ts';
import type { CronJobEntry } from './types.ts';

const AGENT_HINT_RE = /\b(claude|codex|dsh|deepseek|antigravity|agy|gemini|opencode|agent|medeo|paseo|t3|openclaw|mcp)\b/i;

const runExec = (cmd: string, args: string[], timeout = 4000) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }),
    );
  });

const SQLITE3_BIN = process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3';

async function querySqliteJson(dbPath: string, sql: string): Promise<Record<string, any>[]> {
  const st = await stat(dbPath).catch(() => null);
  if (!st?.isFile()) return [];
  let res = await runExec(SQLITE3_BIN, ['-readonly', '-json', dbPath, sql], 4000);
  if (!res.ok) {
    const uri = `file:${encodeURI(dbPath).replace(/\?/g, '%3F').replace(/#/g, '%23')}?immutable=1`;
    res = await runExec(SQLITE3_BIN, ['-json', uri, sql], 4000);
  }
  if (!res.ok || !res.stdout.trim()) return [];
  try {
    const parsed = JSON.parse(res.stdout);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ Human-readable schedule formatters

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Formats T3 Code `schedule_json` into a compact schedule label. */
export function formatT3Schedule(scheduleJson: string): string {
  try {
    const s = JSON.parse(scheduleJson) as Record<string, any>;
    if (s.type === 'fixed_time') {
      const time = String(s.timeOfDay ?? '');
      if (Array.isArray(s.weekdays) && s.weekdays.length > 0 && s.weekdays.length < 7) {
        const days = s.weekdays.map((d: number) => WEEKDAYS[d] ?? `D${d}`).join(',');
        return `${days} ${time}`.trim();
      }
      return time ? `Daily ${time}` : 'Daily';
    }
    if (s.type === 'interval') {
      const mins = Number(s.intervalMinutes ?? s.minutes ?? (Number(s.intervalMs ?? 0) / 60_000));
      if (Number.isFinite(mins) && mins > 0) {
        return mins >= 60 && mins % 60 === 0 ? `Every ${mins / 60}h` : `Every ${Math.round(mins)}m`;
      }
      return 'Interval';
    }
    if (s.type === 'cron' && typeof s.expression === 'string') return s.expression;
    if (s.type === 'one_shot' || s.type === 'once') return s.runAt ? `Once ${String(s.runAt).slice(0, 16)}` : 'Once';
    return String(s.expression ?? s.cron ?? s.type ?? 'Scheduled');
  } catch {
    return scheduleJson.slice(0, 48) || 'Scheduled';
  }
}

/** Formats Codex / ChatGPT iCalendar RRULE strings cleanly. */
export function formatRrule(raw: string): string {
  const s = raw.replace(/^RRULE:/i, '').trim();
  if (!s) return 'Scheduled';
  const parts = Object.fromEntries(
    s.split(';').map(kv => {
      const [k, v = ''] = kv.split('=');
      return [k.toUpperCase(), v];
    }),
  );
  const freq = parts.FREQ ?? '';
  const interval = Number(parts.INTERVAL ?? 1) || 1;
  const pad2 = (x: string) => x.padStart(2, '0');
  if (freq === 'MINUTELY') {
    return interval >= 60 && interval % 60 === 0 ? `Every ${interval / 60}h` : `Every ${interval}m`;
  }
  if (freq === 'HOURLY') return interval === 1 ? 'Hourly' : `Every ${interval}h`;
  if (freq === 'DAILY') {
    const mins = pad2(parts.BYMINUTE ?? '0');
    const hours = (parts.BYHOUR ?? '').split(',').filter(Boolean).map(h => `${pad2(h)}:${mins}`).join(', ');
    const once = parts.COUNT === '1' ? ' (once)' : '';
    const prefix = interval > 1 ? `Every ${interval}d` : 'Daily';
    return `${prefix}${hours ? ` ${hours}` : ''}${once}`;
  }
  if (freq === 'WEEKLY') {
    const days = parts.BYDAY ? `${parts.BYDAY} ` : '';
    const hours = parts.BYHOUR ? `${pad2(parts.BYHOUR)}:${pad2(parts.BYMINUTE ?? '0')}` : '';
    return `Weekly ${days}${hours}`.trim();
  }
  return s.slice(0, 52);
}

/** Parses one Codex / ChatGPT `automation.toml` file without external TOML dependencies. */
export function parseCodexAutomationToml(text: string, filePath: string): CronJobEntry | null {
  const getStr = (key: string) => {
    const m = new RegExp(`^\\s*${key}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm').exec(text);
    return m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, ' ').trim() : '';
  };
  const id = getStr('id') || path.basename(path.dirname(filePath));
  const name = getStr('name') || id;
  if (!name) return null;
  const status = getStr('status').toUpperCase() || 'ACTIVE';
  const rrule = getStr('rrule');
  const prompt = getStr('prompt');
  const kind = getStr('kind') || 'automation';
  return {
    id: `codex-auto:${id}`,
    source: 'codex',
    name,
    schedule: formatRrule(rrule),
    command: (prompt || `Codex / ChatGPT ${kind}`).slice(0, 220),
    enabled: status === 'ACTIVE' || status === 'ENABLED',
    filePath,
    label: id,
    agentRelated: true,
    lastExitCode: null,
    lastStatus: status.toLowerCase(),
  };
}

// ------------------------------------------------------------------ Source Collectors

async function collectT3Schedules(home: string): Promise<CronJobEntry[]> {
  const dbPath = path.join(home, '.t3', 'userdata', 'statev2.sqlite');
  const rows = await querySqliteJson(
    dbPath,
    'SELECT task_id, title, prompt, enabled, schedule_json, last_run_status, last_run_error, run_count, next_run_at, last_run_at FROM scheduled_tasks ORDER BY enabled DESC, updated_at DESC;',
  );
  return rows.map((r): CronJobEntry => {
    const id = String(r.task_id ?? '');
    const enabled = Number(r.enabled) === 1;
    const lastStatus = typeof r.last_run_status === 'string' ? r.last_run_status : null;
    const promptPreview = String(r.prompt ?? '').replace(/\s+/g, ' ').trim();
    return {
      id: `t3:${id}`,
      source: 't3-code',
      name: String(r.title || id),
      schedule: formatT3Schedule(String(r.schedule_json ?? '')),
      command: promptPreview.slice(0, 220) || 'T3 Code scheduled task',
      enabled,
      filePath: dbPath,
      label: id,
      agentRelated: true,
      lastExitCode: lastStatus === 'failed' ? 1 : lastStatus === 'succeeded' ? 0 : null,
      runCount: typeof r.run_count === 'number' ? r.run_count : null,
      lastStatus,
      nextRunAt: typeof r.next_run_at === 'string' ? r.next_run_at : null,
      lastRunAt: typeof r.last_run_at === 'string' ? r.last_run_at : null,
    };
  });
}

async function collectCodexAutomations(home: string): Promise<CronJobEntry[]> {
  const byId = new Map<string, CronJobEntry>();

  // 1) Read ~/.codex/sqlite/codex.db and codex-dev.db (ChatGPT Desktop / Codex App unified store)
  for (const dbName of ['codex.db', 'codex-dev.db']) {
    const dbPath = path.join(home, '.codex', 'sqlite', dbName);
    const rows = await querySqliteJson(
      dbPath,
      'SELECT id, name, prompt, status, rrule, next_run_at, last_run_at FROM automations;',
    );
    for (const r of rows) {
      const id = String(r.id ?? '');
      if (!id) continue;
      const status = String(r.status ?? 'ACTIVE').toUpperCase();
      const tomlPath = path.join(home, '.codex', 'automations', id, 'automation.toml');
      const tomlExists = Boolean(await stat(tomlPath).catch(() => null));
      byId.set(id, {
        id: `codex-auto:${id}`,
        source: 'codex',
        name: String(r.name || id),
        schedule: formatRrule(String(r.rrule ?? '')),
        command: String(r.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 220) || 'Codex / ChatGPT automation',
        enabled: status === 'ACTIVE' || status === 'ENABLED',
        filePath: tomlExists ? tomlPath : dbPath,
        label: id,
        agentRelated: true,
        lastExitCode: null,
        lastStatus: status.toLowerCase(),
        nextRunAt: typeof r.next_run_at === 'number' ? new Date(r.next_run_at).toISOString() : null,
        lastRunAt: typeof r.last_run_at === 'number' ? new Date(r.last_run_at).toISOString() : null,
      });
    }
  }

  // 2) Fallback / supplement from ~/.codex/automations/*/automation.toml
  const autoRoot = path.join(home, '.codex', 'automations');
  const dirs = await readdir(autoRoot, { withFileTypes: true }).catch(() => []);
  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    const tomlPath = path.join(autoRoot, d.name, 'automation.toml');
    const text = await readFile(tomlPath, 'utf8').catch(() => '');
    if (!text) continue;
    const entry = parseCodexAutomationToml(text, tomlPath);
    if (entry && !byId.has(entry.label ?? d.name)) {
      byId.set(entry.label ?? d.name, entry);
    }
  }

  return [...byId.values()];
}

/** Parses Claude Desktop / Claude Code / Cowork `scheduled-tasks.json` files. */
export function parseClaudeScheduledTasksJson(text: string, filePath: string): CronJobEntry[] {
  try {
    const data = JSON.parse(text) as Record<string, any> | any[];
    const list = Array.isArray(data)
      ? data
      : Array.isArray(data.scheduledTasks)
        ? data.scheduledTasks
        : Array.isArray(data.tasks)
          ? data.tasks
          : [];
    const out: CronJobEntry[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id ?? item.taskId ?? item.name ?? out.length);
      const name = String(item.name ?? item.title ?? id);
      const sched = String(item.cron ?? item.cronExpression ?? item.schedule ?? item.rrule ?? 'Scheduled');
      const enabled = item.enabled !== false && String(item.status ?? '').toLowerCase() !== 'paused';
      const prompt = String(item.prompt ?? item.instruction ?? item.command ?? '').replace(/\s+/g, ' ').trim();
      out.push({
        id: `claude-sched:${id}`,
        source: 'claude',
        name,
        schedule: sched.startsWith('FREQ=') || sched.startsWith('RRULE:') ? formatRrule(sched) : sched,
        command: prompt.slice(0, 220) || 'Claude scheduled task',
        enabled,
        filePath,
        label: id,
        agentRelated: true,
        lastExitCode: null,
        lastStatus: typeof item.lastRunStatus === 'string' ? item.lastRunStatus : (enabled ? 'active' : 'paused'),
        lastRunAt: typeof item.lastRunAt === 'string' ? item.lastRunAt : null,
        nextRunAt: typeof item.nextRunAt === 'string' ? item.nextRunAt : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function collectClaudeSchedules(home: string): Promise<CronJobEntry[]> {
  const candidates: string[] = [];
  const cfgDirs = await discoverClaudeConfigDirs(home);
  for (const d of cfgDirs) candidates.push(path.join(d, 'scheduled-tasks.json'));
  if (!cfgDirs.length) candidates.push(path.join(home, '.claude', 'scheduled-tasks.json'));

  const desktopDirs = await discoverClaudeDesktopDataDirs(home);
  for (const app of desktopDirs) {
    for (const sub of ['claude-code-sessions', 'local-agent-mode-sessions']) {
      const base = path.join(app.dir, sub);
      const orgDirs = await readdir(base, { withFileTypes: true }).catch(() => []);
      for (const org of orgDirs) {
        if (!org.isDirectory() || org.name.startsWith('.') || org.name === 'skills-plugin') continue;
        const acctDirs = await readdir(path.join(base, org.name), { withFileTypes: true }).catch(() => []);
        for (const acct of acctDirs) {
          if (!acct.isDirectory() || acct.name.startsWith('.')) continue;
          candidates.push(path.join(base, org.name, acct.name, 'scheduled-tasks.json'));
        }
      }
    }
  }
  const byId = new Map<string, CronJobEntry>();
  for (const f of candidates) {
    const text = await readFile(f, 'utf8').catch(() => '');
    if (!text) continue;
    for (const entry of parseClaudeScheduledTasksJson(text, f)) {
      if (!byId.has(entry.id)) byId.set(entry.id, entry);
    }
  }
  return [...byId.values()];
}

/** Parses one Paseo `~/.paseo/schedules/*.json` file. */
export function parsePaseoScheduleJson(text: string, filePath: string): CronJobEntry | null {
  try {
    const data = JSON.parse(text) as Record<string, any>;
    const id = String(data.id ?? path.basename(filePath, '.json'));
    const name = String(data.name ?? id);
    const status = String(data.status ?? 'active').toLowerCase();
    const cad = data.cadence ?? {};
    let schedule = 'Scheduled';
    if (cad.type === 'cron' && typeof cad.expression === 'string') {
      schedule = cad.expression.replace(/\s+/g, ' ').trim();
    } else if (cad.type === 'interval' && cad.minutes) {
      schedule = `Every ${cad.minutes}m`;
    } else if (typeof cad === 'string') {
      schedule = cad;
    }
    const prompt = String(data.prompt ?? '').replace(/\s+/g, ' ').trim();
    const runs = Array.isArray(data.runs) ? data.runs : [];
    const lastRun = runs.at(-1);
    return {
      id: `paseo:${id}`,
      source: 'paseo',
      name,
      schedule,
      command: prompt.slice(0, 220) || 'Paseo scheduled job',
      enabled: status === 'active' || status === 'enabled',
      filePath,
      label: id,
      agentRelated: true,
      lastExitCode: lastRun?.status === 'failed' ? 1 : lastRun?.status === 'succeeded' ? 0 : null,
      runCount: runs.length,
      lastStatus: status,
      lastRunAt: typeof data.lastRunAt === 'string' ? data.lastRunAt : null,
      nextRunAt: typeof data.nextRunAt === 'string' ? data.nextRunAt : null,
    };
  } catch {
    return null;
  }
}

async function collectPaseoSchedules(home: string): Promise<CronJobEntry[]> {
  const dir = path.join(home, '.paseo', 'schedules');
  const files = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: CronJobEntry[] = [];
  for (const f of files) {
    if (!f.isFile() || !f.name.endsWith('.json')) continue;
    const full = path.join(dir, f.name);
    const text = await readFile(full, 'utf8').catch(() => '');
    const entry = text ? parsePaseoScheduleJson(text, full) : null;
    if (entry) out.push(entry);
  }
  return out;
}

/** Parses `crontab -l` lines into structured CronJobEntry items. */
export function parseCrontab(stdout: string): CronJobEntry[] {
  const out: CronJobEntry[] = [];
  let idx = 0;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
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

const SOURCE_ORDER: Record<CronJobEntry['source'], number> = {
  't3-code': 0,
  codex: 1,
  claude: 2,
  paseo: 3,
  'agent-config': 4,
  crontab: 5,
  launchd: 6,
};

export async function collectSchedules(home: string): Promise<CronJobEntry[]> {
  const [t3, codex, claude, paseo, cronRes, launchctlRes] = await Promise.all([
    collectT3Schedules(home),
    collectCodexAutomations(home),
    collectClaudeSchedules(home),
    collectPaseoSchedules(home),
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

  return [...t3, ...codex, ...claude, ...paseo, ...crons, ...launchEntries].sort((a, b) =>
    Number(b.agentRelated) - Number(a.agentRelated)
    || Number(b.enabled) - Number(a.enabled)
    || SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source]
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
    const fallback = await runExec('/bin/launchctl', [enable ? 'load' : 'unload', resolved], 5000);
    if (!fallback.ok) return { ok: false, error: (res.stderr || fallback.stderr || 'launchctl failed').trim().slice(0, 140) };
  }
  return { ok: true };
}
