// Process tree builder, AI Agent classifier, shell child tracker, and stall detector.
import { execFile } from 'node:child_process';
import type { AgentFamily, AgentProcessGroup, ProcessNode } from './types.ts';

export interface RawProcess {
  pid: number;
  ppid: number;
  cpu: number;
  rssKb: number;
  elapsedSec: number;
  state: string;
  command: string;
  args: string;
}

export const FAMILY_META: Record<AgentFamily, { label: string; appName: string }> = {
  claude: { label: 'Claude', appName: 'Claude' },
  codex: { label: 'Codex', appName: 'Codex' },
  deepseek: { label: 'DeepSeek Harness', appName: 'DeepSeek Harness' },
  antigravity: { label: 'Antigravity', appName: 'Antigravity' },
  cursor: { label: 'Cursor', appName: 'Cursor' },
  gemini: { label: 'Gemini CLI', appName: 'Terminal' },
  opencode: { label: 'OpenCode', appName: 'Terminal' },
  other: { label: 'Other Agent', appName: 'Terminal' },
};

/** Parses `ps` elapsed formats: `MM:SS`, `HH:MM:SS`, `D-HH:MM:SS`. */
export function parseElapsed(raw: string): number {
  const s = raw.trim();
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s);
  if (!m) return 0;
  const days = Number(m[1] ?? 0);
  const hours = m[2] !== undefined ? Number(m[2]) : 0;
  const mins = Number(m[3] ?? 0);
  const secs = Number(m[4] ?? 0);
  return days * 86400 + hours * 3600 + mins * 60 + secs;
}

/** Parses `ps -axo pid=,ppid=,pcpu=,rss=,etime=,stat=,comm=,args=` output. */
export function parsePsOutput(stdout: string): RawProcess[] {
  const out: RawProcess[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = /^(\d+)\s+(\d+)\s+([0-9.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(trimmed);
    if (!m) continue;
    const pid = Number(m[1]);
    const ppid = Number(m[2]);
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    const comm = m[7];
    const args = m[8] || comm;
    out.push({
      pid,
      ppid,
      cpu: Number(m[3]) || 0,
      rssKb: Number(m[4]) || 0,
      elapsedSec: parseElapsed(m[5]),
      state: m[6],
      command: comm.split('/').pop() || comm,
      args,
    });
  }
  return out;
}

export function classifyAgentFamily(command: string, args: string): AgentFamily | null {
  const hay = `${command} ${args}`.toLowerCase();
  // Exclude Medeo's own monitor / electron / grep processes from false positives.
  if (hay.includes('medeo-platform-host') || hay.includes('agent-monitor')) return null;

  if (/\bclaude\b/.test(hay) || hay.includes('/claude.app/') || hay.includes('/claude-3p/') || hay.includes('@anthropic-ai/claude-code') || hay.includes('cowork_vm_swift') || /\bvzgvisor\b/.test(hay)) return 'claude';
  if (/\bcodex\b/.test(hay) || hay.includes('/codex.app/') || hay.includes('@openai/codex')) return 'codex';
  if (/\bdsh\b/.test(hay) || hay.includes('deepseek harness') || hay.includes('@deepseek-ai/dsh')) return 'deepseek';
  if (hay.includes('antigravity') || /\bagy\b/.test(hay) || hay.includes('antigravity-acp')) return 'antigravity';
  if (hay.includes('/cursor.app/') || /\bcursor-agent\b/.test(hay)) return 'cursor';
  if (hay.includes('@google/gemini-cli') || /(?:^|\s|\/)gemini(?:\s|$)/.test(hay)) return 'gemini';
  if (/\bopencode\b/.test(hay) || hay.includes('/opencode.app/')) return 'opencode';
  return null;
}

export function classifyRole(command: string, args: string, isRoot: boolean): ProcessNode['role'] {
  const cmd = command.toLowerCase();
  const low = args.toLowerCase();
  if (low.includes('mcp') || low.includes('modelcontextprotocol')) return 'mcp';
  if (/^(zsh|bash|sh|fish|nu|pwsh|dash)$/.test(cmd)) return 'shell';
  if (/^(cargo|rustc|swiftc|xcodebuild|clang|tsc|esbuild|vite|webpack|gradle|go|pytest|vitest|jest|npm|pnpm|yarn)$/.test(cmd)) return 'build';
  if (!isRoot && /(gateway|daemon|helper|language[-_]?server|\blsp\b|renderer|gpu-process|crashpad|utility|extensionhost)/i.test(low)) return 'daemon';
  if (isRoot) return 'agent';
  if (classifyAgentFamily(command, args) !== null) return 'subagent';
  return 'child';
}

export interface TreeBuildOptions {
  stallMinutes: number;
  selfPid?: number;
  cwds?: Map<number, string>;
}

function waitsByDesign(node: ProcessNode): boolean {
  if (node.role === 'shell') return !/\s-[a-z]*c\b/.test(node.args);
  return /^(npm|pnpm|yarn|vite|webpack|esbuild|gradle)$/.test(node.command.toLowerCase())
    || /(?:^|[\s:-])(watch|serve|server|dev|start|daemon)\b/i.test(node.args);
}

export interface CommandActivity {
  /** When each shell command the process has running was started. */
  shellsSince: number[];
  /** One of its commands is using CPU: a long build or test, not a hang. */
  active: boolean;
}

/** Commands running under these processes. MCP servers, helpers and the agents themselves are none. */
export function commandActivity(roots: ProcessNode[], now: number): CommandActivity {
  const found: CommandActivity = { shellsSince: [], active: false };
  const visit = (n: ProcessNode, inShell: boolean) => {
    // By the command line: the role of a shell whose command merely mentions "mcp" says otherwise.
    const shell = /^(?:\S*\/)?(?:zsh|bash|sh|fish|dash)\s(?:--?[a-z]+\s+)*-[a-z]*c\b/.test(n.args);
    if (shell) found.shellsSince.push(now - n.elapsedSec * 1000);
    if (n.cpu >= 1 && (shell || inShell || n.role === 'build' || n.role === 'child')) found.active = true;
    for (const c of n.children) visit(c, shell || inShell);
  };
  for (const r of roots) for (const c of r.children) visit(c, false);
  return found;
}

function detectStall(node: ProcessNode, stallSec: number): { stalled: boolean; reason: string | null } {
  // A zombie, or a disk wait (`U` / `D`) that has left the process no CPU: anything busy passes through one now and then.
  if (node.state.includes('Z') && node.elapsedSec > 60) {
    return { stalled: true, reason: 'Zombie process' };
  }
  if ((node.state.includes('U') || node.state.includes('D')) && node.elapsedSec > 180 && node.cpu < 0.05) {
    return { stalled: true, reason: 'Uninterruptible I/O wait' };
  }
  // Only flag spawned shell or build tasks — never idle background daemons/gateways/LSPs.
  if ((node.role === 'shell' || node.role === 'build') && node.elapsedSec >= stallSec) {
    // Quiet is normal for a dev server, a watcher, an interactive shell, or anything waiting for its own child.
    if (node.cpu < 0.05 && node.children.length === 0 && !waitsByDesign(node)) {
      return { stalled: true, reason: `Silent ${node.role} for ${Math.round(node.elapsedSec / 60)}m (0% CPU)` };
    }
    if (node.cpu >= 95) {
      return { stalled: true, reason: `Runaway CPU (${Math.round(node.cpu)}%) for ${Math.round(node.elapsedSec / 60)}m` };
    }
  }
  return { stalled: false, reason: null };
}

/** Groups all running AI Agents and their full descendant process trees (shells, MCPs, compilers, subagents). */
export function buildAgentProcessGroups(raw: RawProcess[], opts: TreeBuildOptions): AgentProcessGroup[] {
  const byPid = new Map<number, RawProcess>();
  const childrenByPpid = new Map<number, RawProcess[]>();
  const selfPid = opts.selfPid ?? -1;

  for (const p of raw) {
    if (p.pid === selfPid) continue;
    byPid.set(p.pid, p);
    const list = childrenByPpid.get(p.ppid);
    if (list) list.push(p);
    else childrenByPpid.set(p.ppid, [p]);
  }

  const familyByPid = new Map<number, AgentFamily>();
  for (const p of raw) {
    if (p.pid === selfPid) continue;
    const f = classifyAgentFamily(p.command, p.args);
    if (f) familyByPid.set(p.pid, f);
  }

  // A process is a tree root if it belongs to an Agent family and none of its ancestors belong to the SAME family.
  const isRootForFamily = (p: RawProcess, fam: AgentFamily): boolean => {
    let cur = p.ppid;
    let hops = 0;
    while (cur > 1 && hops < 32) {
      if (familyByPid.get(cur) === fam) return false;
      const parent = byPid.get(cur);
      if (!parent || parent.ppid === cur) break;
      cur = parent.ppid;
      hops++;
    }
    return true;
  };

  const stallSec = Math.max(120, opts.stallMinutes * 60);
  const visited = new Set<number>();

  const buildNode = (p: RawProcess, family: AgentFamily, isRoot: boolean, depth = 0): ProcessNode => {
    visited.add(p.pid);
    const childRaw = depth < 12 ? (childrenByPpid.get(p.pid) ?? []) : [];
    const children: ProcessNode[] = [];
    for (const c of childRaw) {
      if (visited.has(c.pid)) continue;
      // If a child belongs to a different Agent family (e.g., an IDE spawning Claude Code), let it appear in its own group too unless same family.
      const cf = familyByPid.get(c.pid);
      if (cf && cf !== family) continue;
      children.push(buildNode(c, family, false, depth + 1));
    }
    children.sort((a, b) => b.cpu - a.cpu || b.rssKb - a.rssKb);
    const node: ProcessNode = {
      pid: p.pid,
      ppid: p.ppid,
      command: p.command,
      args: p.args.slice(0, 320),
      cpu: Math.round(p.cpu * 10) / 10,
      rssKb: p.rssKb,
      elapsedSec: p.elapsedSec,
      state: p.state,
      family,
      role: classifyRole(p.command, p.args, isRoot),
      cwd: opts.cwds?.get(p.pid) ?? null,
      stalled: false,
      stallReason: null,
      children,
    };
    const stall = detectStall(node, stallSec);
    node.stalled = stall.stalled;
    node.stallReason = stall.reason;
    return node;
  };

  const groupedRoots = new Map<AgentFamily, ProcessNode[]>();
  for (const [pid, fam] of familyByPid) {
    const p = byPid.get(pid);
    if (!p || !isRootForFamily(p, fam)) continue;
    const node = buildNode(p, fam, true);
    const list = groupedRoots.get(fam);
    if (list) list.push(node);
    else groupedRoots.set(fam, [node]);
  }

  const groups: AgentProcessGroup[] = [];
  for (const [family, roots] of groupedRoots) {
    let processCount = 0;
    let shellChildCount = 0;
    let totalCpu = 0;
    let totalRssKb = 0;
    let maxElapsedSec = 0;
    let stalledCount = 0;

    const walk = (n: ProcessNode) => {
      processCount++;
      if (n.role === 'shell' || n.role === 'build') shellChildCount++;
      totalCpu += n.cpu;
      totalRssKb += n.rssKb;
      if (n.elapsedSec > maxElapsedSec) maxElapsedSec = n.elapsedSec;
      if (n.stalled) stalledCount++;
      for (const c of n.children) walk(c);
    };
    roots.sort((a, b) => b.cpu - a.cpu || b.rssKb - a.rssKb);
    for (const r of roots) walk(r);

    const meta = FAMILY_META[family];
    groups.push({
      id: `proc:${family}`,
      family,
      label: meta.label,
      appName: meta.appName,
      rootPids: roots.map(r => r.pid),
      processCount,
      shellChildCount,
      totalCpu: Math.round(totalCpu * 10) / 10,
      totalRssKb,
      maxElapsedSec,
      stalledCount,
      roots,
    });
  }

  return groups.sort((a, b) => b.stalledCount - a.stalledCount || b.totalCpu - a.totalCpu || b.totalRssKb - a.totalRssKb);
}

/** Lists active PIDs belonging to any group (for socket / cwd matching). */
export function flattenGroupPids(groups: AgentProcessGroup[]): Map<number, AgentFamily> {
  const map = new Map<number, AgentFamily>();
  const walk = (n: ProcessNode, f: AgentFamily) => {
    map.set(n.pid, f);
    for (const c of n.children) walk(c, f);
  };
  for (const g of groups) for (const r of g.roots) walk(r, g.family);
  return map;
}

const runExec = (cmd: string, args: string[], timeout = 6000) =>
  new Promise<string>((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 8 << 20 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });

/** When the Mac last woke up, from `kern.waketime`; 0 if it has not slept since it started. */
export function parseWakeTimeMs(raw: string): number {
  return Number(/\bsec = (\d+)/.exec(raw)?.[1] ?? 0) * 1000;
}

/**
 * Samples live macOS processes + optional working directories for Agent PIDs. Also returns the stall threshold for this
 * scan: nothing moves while the Mac sleeps, so no silence is a hang before it has been awake for that long.
 */
export async function collectProcesses(stallSetting: number): Promise<{ raw: RawProcess[]; groups: AgentProcessGroup[]; stallMinutes: number }> {
  const [stdout, wake] = await Promise.all([
    runExec('/bin/ps', ['-axo', 'pid=,ppid=,pcpu=,rss=,etime=,stat=,comm=,args=']),
    runExec('/usr/sbin/sysctl', ['-n', 'kern.waketime']),
  ]);
  const stallMinutes = Date.now() - parseWakeTimeMs(wake) < stallSetting * 60_000 ? Infinity : stallSetting;
  const raw = parsePsOutput(stdout);
  const initial = buildAgentProcessGroups(raw, { stallMinutes, selfPid: process.pid });
  const pidMap = flattenGroupPids(initial);
  const pids = [...pidMap.keys()].slice(0, 60);
  const cwds = new Map<number, string>();
  if (pids.length > 0) {
    const lsofOut = await runExec('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-F', 'pn', '-p', pids.join(',')], 4000);
    let currentPid = 0;
    for (const line of lsofOut.split(/\r?\n/)) {
      if (line.startsWith('p')) currentPid = Number(line.slice(1)) || 0;
      else if (line.startsWith('n') && currentPid > 0) cwds.set(currentPid, line.slice(1));
    }
  }
  const groups = cwds.size > 0 ? buildAgentProcessGroups(raw, { stallMinutes, selfPid: process.pid, cwds }) : initial;
  return { raw, groups, stallMinutes };
}
