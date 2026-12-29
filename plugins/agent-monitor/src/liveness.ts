// Which running process belongs to a session, and what a session whose log has gone quiet is doing.
// "Some Claude process is running" says nothing about one session: the desktop apps stay open all day, so every
// transcript that did not end cleanly used to look like a hung one. Nor is silence a hang: nothing is written while the
// model thinks, while a command runs, or while a permission prompt waits for you (Feishu #5272).
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { commandActivity, type CommandActivity } from './processes.ts';
import type { AgentFamily, AgentProcessGroup, ProcessNode, SessionState } from './types.ts';

export type ClaudeLiveStatus = 'busy' | 'idle' | 'waiting';

export interface Liveness {
  live: boolean;
  pid: number | null;
  /** What Claude Code itself says the session is doing; null when it does not say. */
  status: ClaudeLiveStatus | null;
  /** What the process has running; null where `ps` cannot look (Cowork runs its commands in a virtual machine). */
  commands: CommandActivity | null;
}

/** What a classifier is told about the process of a session. */
export type TurnProcess = Partial<Pick<Liveness, 'status' | 'commands'>> & {
  /** When one of its sub-agents last wrote. The session itself writes nothing while it waits for them. */
  helperWriteMs?: number;
};

export interface ClaudeLiveIndex {
  bySession: Map<string, Liveness>;
  registeredPids: Set<number>;
}

const NOT_LIVE: Liveness = { live: false, pid: null, status: null, commands: null };

/** Start times come from `ps`, which counts whole seconds and runs a moment after the clock was read. */
const START_SLACK_MS = 2_000;

function* nodesOf(groups: AgentProcessGroup[], family: AgentFamily): Generator<ProcessNode> {
  const queue = [...(groups.find(g => g.family === family)?.roots ?? [])];
  while (queue.length) {
    const n = queue.shift()!;
    yield n;
    queue.push(...n.children);
  }
}

/** A process that started after the session's last write cannot be the one that was running it. */
function startedBefore(n: ProcessNode, lastWriteMs: number, now: number): boolean {
  return now - n.elapsedSec * 1000 <= lastWriteMs + START_SLACK_MS;
}

function sameFolder(a: string | null, b: string | null): boolean {
  return Boolean(a && b && (a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)));
}

/** Claude Code, also when an app or an editor started it. Goes by the command line: `ps` cuts the program name short. */
function isClaudeCode(n: ProcessNode): boolean {
  return n.role !== 'shell' && /(?:^|\/)claude(?:\.exe)?(?:\s|$)|@anthropic-ai\/claude-code/.test(n.args);
}

/** Desktop apps and app servers run sessions of every folder; a command-line agent only those of its own. */
function servesEveryFolder(n: ProcessNode): boolean {
  return !isClaudeCode(n)
    && (n.cwd === '/' || /\.app\/Contents\/MacOS\//.test(n.args) || /\b(app-server|serve)\b/.test(n.args));
}

/** Whether a process of `family` can be the one running a session in `cwd` that last wrote at `lastWriteMs`. */
export function appLiveness(
  groups: AgentProcessGroup[],
  family: AgentFamily,
  cwd: string | null,
  lastWriteMs: number,
  now: number,
): Liveness {
  const owners = (groups.find(g => g.family === family)?.roots ?? [])
    .filter(r => startedBefore(r, lastWriteMs, now) && (servesEveryFolder(r) || sameFolder(r.cwd, cwd)));
  if (!owners.length) return NOT_LIVE;
  return { live: true, pid: owners[0].pid, status: null, commands: commandActivity(owners, now) };
}

/** Reads `<config dir>/sessions/<pid>.json`, which Claude Code keeps for as long as a session is open. */
export async function loadClaudeLiveIndex(configDirs: string[], groups: AgentProcessGroup[], now: number): Promise<ClaudeLiveIndex> {
  const index: ClaudeLiveIndex = { bySession: new Map(), registeredPids: new Set() };
  const running = new Map<number, ProcessNode>();
  for (const n of nodesOf(groups, 'claude')) running.set(n.pid, n);
  if (!running.size) return index;

  for (const dir of configDirs) {
    const root = path.join(dir, 'sessions');
    for (const name of await readdir(root).catch(() => [] as string[])) {
      const node = /^\d+\.json$/.test(name) ? running.get(Number.parseInt(name, 10)) : undefined;
      if (!node) continue;
      let rec: Record<string, unknown> | null = null;
      try {
        rec = JSON.parse(await readFile(path.join(root, name), 'utf8'));
      } catch { /* being rewritten; the next refresh reads it */ }
      if (!rec || typeof rec.sessionId !== 'string' || !rec.sessionId) continue;
      // The file outlives a crash: a process that started after it is another one that got the same number.
      if (typeof rec.startedAt === 'number' && !startedBefore(node, rec.startedAt, now)) continue;
      index.registeredPids.add(node.pid);
      index.bySession.set(rec.sessionId, {
        live: true,
        pid: node.pid,
        status: rec.status === 'busy' || rec.status === 'idle' || rec.status === 'waiting' ? rec.status : null,
        commands: commandActivity([node], now),
      });
    }
  }
  return index;
}

/** The process of one Claude Code session: the one that says so, else (older versions) an unnamed one in its folder. */
export function claudeCodeLiveness(
  index: ClaudeLiveIndex,
  groups: AgentProcessGroup[],
  sessionId: string,
  cwd: string | null,
  lastWriteMs: number,
  now: number,
): Liveness {
  const known = index.bySession.get(sessionId);
  if (known) return known;
  for (const n of nodesOf(groups, 'claude')) {
    if (index.registeredPids.has(n.pid) || !isClaudeCode(n)) continue;
    if (!sameFolder(n.cwd, cwd) || !startedBefore(n, lastWriteMs, now)) continue;
    return { live: true, pid: n.pid, status: null, commands: commandActivity([n], now) };
  }
  return NOT_LIVE;
}

/** A tool call that has no result yet, and when it was made. */
export interface OpenCall {
  name: string;
  at: number;
}

const ASKS_PERSON_RE = /askuserquestion|ask_user|exitplanmode|permission|request_(?:approval|user_input|directory|file_access)$/i;
const AGENT_TOOL_RE = /^(?:Agent|Task)$/;
const SHELL_TOOL_RE = /^(?:Bash|PowerShell)$/;
/** Done in an instant once allowed, so one that is still open is behind a permission prompt. */
const INSTANT_TOOL_RE = /^(?:Edit|MultiEdit|Write|NotebookEdit|Read|Glob|Grep)$/;

/** Tools that do nothing but wait for the person. */
export const asksPerson = (tool: string) => ASKS_PERSON_RE.test(tool);
export const startsAgent = (tool: string) => AGENT_TOOL_RE.test(tool);

/**
 * What an unfinished turn is doing once its log has gone quiet. Only two things count as stalled, because nothing else is
 * left to wait for: the model has not answered for `stallMs`, or a command has run that long without ending or using CPU.
 */
export function quietTurn(
  call: OpenCall | null,
  quietMs: number,
  stallMs: number,
  now: number,
  commands: CommandActivity | null | undefined,
): { state: SessionState; reason: string; unread: boolean } {
  const running = (reason: string) => ({ state: 'running' as const, reason, unread: false });
  const waiting = { state: 'waiting' as const, reason: 'Tool or permission may be awaiting input', unread: true };
  const stalled = { state: 'stalled' as const, reason: `No progress for ${Math.round(quietMs / 60_000)}m`, unread: true };

  // A command's shell starts once the call is allowed; none since the call means it still waits for that.
  const shells = call ? (commands?.shellsSince ?? []).filter(t => t >= call.at - START_SLACK_MS) : [];
  if (call && (INSTANT_TOOL_RE.test(call.name) || (SHELL_TOOL_RE.test(call.name) && commands && !shells.length))) return waiting;
  if (commands?.active) return running('Running a long command');
  if (!call) return quietMs >= stallMs ? stalled : running('Working on response');
  if (startsAgent(call.name)) return running('Waiting for its sub-agent'); // listed, and judged, on its own
  if (shells.length) return now - Math.min(...shells) >= stallMs ? stalled : running('Running tool call');
  return quietMs >= stallMs ? waiting : running('Running tool call');
}
