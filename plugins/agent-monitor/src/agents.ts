// Multi-AAA live session scanner (Claude Code/Desktop, Codex, DeepSeek Harness, Antigravity).
// Strictly read-only: reads recent session metadata/tails to classify Waiting -> Running -> Stalled -> Done -> Idle.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { AgentFamily, AgentProcessGroup, AgentSession, SessionState } from './types.ts';

const RECENT_MS = 24 * 60 * 60_000;
const RUNNING_MS = 2 * 60_000;
const DONE_MS = 30 * 60_000;
const TAIL_BYTES = 24 * 1024;

export interface SessionScanOptions {
  home: string;
  now?: number;
  stallMinutes: number;
  processGroups: AgentProcessGroup[];
}

async function readTail(file: string, bytes = TAIL_BYTES): Promise<string> {
  const fh = await open(file, 'r').catch(() => null);
  if (!fh) return '';
  try {
    const info = await fh.stat();
    const len = Math.min(info.size, bytes);
    if (len <= 0) return '';
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, Math.max(0, info.size - len));
    return buf.toString('utf8');
  } finally {
    await fh.close().catch(() => {});
  }
}

function safeJson(line: string): Record<string, any> | null {
  try {
    const v = JSON.parse(line);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

function cleanTitle(raw: string | null | undefined, fallback: string): string {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return fallback;
  return s.length > 96 ? `${s.slice(0, 95)}…` : s;
}

/** Pure classifier for a Claude Code JSONL tail. */
export function classifyClaudeTail(
  tail: string,
  mtimeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
): { title: string | null; cwd: string | null; state: SessionState; reason: string; unread: boolean } {
  const lines = tail.split(/\r?\n/).filter(l => l.trim().startsWith('{'));
  let title: string | null = null;
  let cwd: string | null = null;
  let lastType = '';
  let lastStopReason = '';
  let hasToolUse = false;
  let pendingApproval = false;

  for (const line of lines) {
    const rec = safeJson(line);
    if (!rec) continue;
    if (typeof rec.cwd === 'string' && rec.cwd) cwd = rec.cwd;
    if (rec.type === 'summary' && typeof rec.summary === 'string') title = rec.summary;
    if (rec.type === 'user') {
      const content = rec.message?.content;
      if (!title && typeof content === 'string' && !content.startsWith('<')) title = content;
      if (Array.isArray(content)) {
        const txt = content.find((c: any) => c?.type === 'text' && typeof c.text === 'string' && !c.text.startsWith('<'));
        if (!title && txt) title = txt.text;
      }
      lastType = 'user';
      hasToolUse = false;
      pendingApproval = false;
    } else if (rec.type === 'assistant') {
      lastType = 'assistant';
      lastStopReason = String(rec.message?.stop_reason ?? '');
      const content = rec.message?.content;
      hasToolUse = Array.isArray(content) && content.some((c: any) => c?.type === 'tool_use');
      pendingApproval = Array.isArray(content) && content.some((c: any) =>
        c?.type === 'tool_use' && /askuserquestion|request_approval|permission/i.test(String(c.name ?? '')),
      );
    }
  }

  const ageMs = Math.max(0, now - mtimeMs);
  if (pendingApproval && ageMs < RECENT_MS) {
    return { title, cwd, state: 'waiting', reason: 'Waiting for your confirmation / answer', unread: true };
  }
  if (hasLiveProcess && (lastType === 'user' || hasToolUse)) {
    if (ageMs <= RUNNING_MS) {
      return { title, cwd, state: 'running', reason: hasToolUse ? 'Running tool call' : 'Generating response', unread: false };
    }
    if (ageMs >= stallMinutes * 60_000) {
      return { title, cwd, state: 'stalled', reason: `No log update for ${Math.round(ageMs / 60_000)}m while process active`, unread: true };
    }
    return { title, cwd, state: 'waiting', reason: 'Tool or permission may be awaiting input', unread: true };
  }
  if (lastType === 'assistant' && lastStopReason === 'end_turn' && ageMs <= DONE_MS) {
    return { title, cwd, state: 'done', reason: 'Completed turn — ready for review', unread: true };
  }
  if (ageMs <= RUNNING_MS) {
    return { title, cwd, state: 'running', reason: 'Recently active', unread: false };
  }
  return { title, cwd, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false };
}

/** Pure classifier for a Codex rollout JSONL tail. */
export function classifyCodexTail(
  tail: string,
  mtimeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
): { title: string | null; cwd: string | null; state: SessionState; reason: string; unread: boolean } {
  const lines = tail.split(/\r?\n/).filter(l => l.trim().startsWith('{'));
  let title: string | null = null;
  let cwd: string | null = null;
  let lastEvent = '';
  let waitingUser = false;

  for (const line of lines) {
    const rec = safeJson(line);
    if (!rec) continue;
    if (rec.type === 'session_meta' && typeof rec.payload?.cwd === 'string') cwd = rec.payload.cwd;
    const p = rec.payload ?? rec;
    if (typeof p.cwd === 'string' && !cwd) cwd = p.cwd;
    if (rec.type === 'event_msg' || rec.type === 'response_item') {
      const kind = String(p.type ?? rec.type);
      lastEvent = kind;
      if (kind === 'user_message' && typeof p.message === 'string' && !title) title = p.message;
      if (kind === 'request_user_input' || kind === 'exec_approval_request' || kind === 'apply_patch_approval_request') {
        waitingUser = true;
      } else if (kind === 'task_complete' || kind === 'agent_message') {
        waitingUser = false;
      }
    }
  }

  const ageMs = Math.max(0, now - mtimeMs);
  if (waitingUser && ageMs < RECENT_MS) {
    return { title, cwd, state: 'waiting', reason: 'Waiting for command / input approval', unread: true };
  }
  if (hasLiveProcess && ageMs <= RUNNING_MS && lastEvent !== 'task_complete') {
    return { title, cwd, state: 'running', reason: `Active (${lastEvent || 'working'})`, unread: false };
  }
  if (hasLiveProcess && lastEvent !== 'task_complete' && lastEvent !== 'agent_message' && ageMs >= stallMinutes * 60_000) {
    return { title, cwd, state: 'stalled', reason: `No progress for ${Math.round(ageMs / 60_000)}m`, unread: true };
  }
  if ((lastEvent === 'task_complete' || lastEvent === 'agent_message') && ageMs <= DONE_MS) {
    return { title, cwd, state: 'done', reason: 'Task finished — ready to check', unread: true };
  }
  if (ageMs <= RUNNING_MS) return { title, cwd, state: 'running', reason: 'Recently active', unread: false };
  return { title, cwd, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false };
}

function matchPid(family: AgentFamily, cwd: string | null, groups: AgentProcessGroup[]): number | null {
  const group = groups.find(g => g.family === family);
  if (!group) return null;
  if (cwd) {
    const queue = [...group.roots];
    while (queue.length) {
      const n = queue.shift()!;
      if (n.cwd && (n.cwd === cwd || n.cwd.startsWith(cwd + '/'))) return n.pid;
      queue.push(...n.children);
    }
  }
  return group.rootPids[0] ?? null;
}

async function scanClaudeSessions(home: string, now: number, stallMinutes: number, groups: AgentProcessGroup[]): Promise<AgentSession[]> {
  const root = path.join(home, '.claude', 'projects');
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
  const candidates: { file: string; mtimeMs: number; dirName: string }[] = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const sub = path.join(root, d.name);
    const files = await readdir(sub, { withFileTypes: true }).catch(() => []);
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
      const full = path.join(sub, f.name);
      const st = await stat(full).catch(() => null);
      if (st && now - st.mtimeMs <= RECENT_MS) candidates.push({ file: full, mtimeMs: st.mtimeMs, dirName: d.name });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const live = groups.some(g => g.family === 'claude');
  const sessions: AgentSession[] = [];
  for (const c of candidates.slice(0, 12)) {
    const tail = await readTail(c.file);
    const info = classifyClaudeTail(tail, c.mtimeMs, now, live, stallMinutes);
    const id = path.basename(c.file, '.jsonl');
    const project = info.cwd ? path.basename(info.cwd) : c.dirName.replace(/^-/, '').split('-').slice(-2).join('/');
    sessions.push({
      id: `claude:${id}`,
      family: 'claude',
      appLabel: 'Claude Code',
      appName: 'Claude',
      title: cleanTitle(info.title, project || id.slice(0, 12)),
      project,
      cwd: info.cwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(c.mtimeMs),
      idleMinutes: Math.max(0, Math.round((now - c.mtimeMs) / 60_000)),
      sourcePath: c.file,
      pid: matchPid('claude', info.cwd, groups),
      unread: info.unread,
    });
  }
  return sessions;
}

async function scanCodexSessions(home: string, now: number, stallMinutes: number, groups: AgentProcessGroup[]): Promise<AgentSession[]> {
  const root = path.join(home, '.codex', 'sessions');
  const candidates: { file: string; mtimeMs: number }[] = [];
  const walk = async (dir: string, depth: number) => {
    if (depth > 4) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
      } else if (e.isFile() && e.name.endsWith('.jsonl')) {
        const st = await stat(full).catch(() => null);
        if (st && now - st.mtimeMs <= RECENT_MS) candidates.push({ file: full, mtimeMs: st.mtimeMs });
      }
    }
  };
  await walk(root, 0);
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const live = groups.some(g => g.family === 'codex');
  const sessions: AgentSession[] = [];
  for (const c of candidates.slice(0, 12)) {
    const tail = await readTail(c.file);
    const info = classifyCodexTail(tail, c.mtimeMs, now, live, stallMinutes);
    const id = path.basename(c.file, '.jsonl');
    const project = info.cwd ? path.basename(info.cwd) : null;
    sessions.push({
      id: `codex:${id}`,
      family: 'codex',
      appLabel: 'Codex',
      appName: 'Codex',
      title: cleanTitle(info.title, project || id.slice(0, 24)),
      project,
      cwd: info.cwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(c.mtimeMs),
      idleMinutes: Math.max(0, Math.round((now - c.mtimeMs) / 60_000)),
      sourcePath: c.file,
      pid: matchPid('codex', info.cwd, groups),
      unread: info.unread,
    });
  }
  return sessions;
}

async function scanDeepSeekSessions(home: string, now: number, groups: AgentProcessGroup[]): Promise<AgentSession[]> {
  const dir = path.join(home, '.dsh', 'storages', 'session_projcache', 'sessions');
  const files = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const candidates: { file: string; mtimeMs: number }[] = [];
  for (const f of files) {
    if (!f.isFile() || !f.name.endsWith('.json')) continue;
    const full = path.join(dir, f.name);
    const st = await stat(full).catch(() => null);
    if (st && now - st.mtimeMs <= RECENT_MS) candidates.push({ file: full, mtimeMs: st.mtimeMs });
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const live = groups.some(g => g.family === 'deepseek');
  const sessions: AgentSession[] = [];
  for (const c of candidates.slice(0, 10)) {
    const raw = safeJson(await readFile(c.file, 'utf8').catch(() => ''));
    if (!raw) continue;
    const id = String(raw.sessionId ?? path.basename(c.file, '.json'));
    const ts = Number(raw.timeContext?.lastMessageTime ?? raw.sessionListMetadata?.lastPromptAt ?? c.mtimeMs) || c.mtimeMs;
    const cwd = typeof raw.cwd === 'string' ? raw.cwd : null;
    const title = raw.sessionListMetadata?.title ?? raw.title ?? raw.sessionListMetadata?.firstPrompt;
    const ageMs = Math.max(0, now - ts);
    const state: SessionState = live && ageMs <= RUNNING_MS ? 'running' : ageMs <= DONE_MS ? 'done' : 'idle';
    sessions.push({
      id: `deepseek:${id}`,
      family: 'deepseek',
      appLabel: 'DeepSeek Harness',
      appName: 'DeepSeek Harness',
      title: cleanTitle(title, cwd ? path.basename(cwd) : id.slice(0, 16)),
      project: cwd ? path.basename(cwd) : null,
      cwd,
      state,
      stateReason: state === 'running' ? 'Active DSH session' : state === 'done' ? 'Recently updated' : `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`,
      updatedAt: Math.round(ts),
      idleMinutes: Math.max(0, Math.round(ageMs / 60_000)),
      sourcePath: c.file,
      pid: matchPid('deepseek', cwd, groups),
      unread: state === 'done',
    });
  }
  return sessions;
}

/** Synthesizes live entries only for genuinely active Agent process groups (CPU >= 2% or stalled) that didn't emit a JSONL file. */
function synthesizeFromProcesses(existing: AgentSession[], groups: AgentProcessGroup[], now: number): AgentSession[] {
  const familiesPresent = new Set(existing.filter(s => s.state === 'running' || s.state === 'waiting' || s.state === 'stalled').map(s => s.family));
  const extra: AgentSession[] = [];
  for (const g of groups) {
    if (familiesPresent.has(g.family)) continue;
    const primary = g.roots[0];
    if (!primary) continue;
    // Skip idle background apps/daemons so Overview only highlights real active work.
    if (g.stalledCount === 0 && g.totalCpu < 2.0) continue;
    const state: SessionState = g.stalledCount > 0 ? 'stalled' : 'running';
    const cwdName = primary.cwd && primary.cwd !== '/' ? path.basename(primary.cwd) : null;
    extra.push({
      id: `proc-session:${g.family}:${primary.pid}`,
      family: g.family,
      appLabel: g.label,
      appName: g.appName,
      title: cwdName ? `${g.label} · ${cwdName}` : `${g.label} (PID ${primary.pid})`,
      project: cwdName,
      cwd: primary.cwd,
      state,
      stateReason: g.stalledCount > 0 ? `${g.stalledCount} stalled task(s)` : `CPU ${g.totalCpu}% · ${g.processCount} proc(s)`,
      updatedAt: now,
      idleMinutes: 0,
      sourcePath: primary.cwd ?? '',
      pid: primary.pid,
      unread: g.stalledCount > 0,
    });
  }
  return extra;
}

const STATE_RANK: Record<SessionState, number> = { waiting: 0, stalled: 1, running: 2, done: 3, idle: 4 };

export async function collectSessions(opts: SessionScanOptions): Promise<AgentSession[]> {
  const now = opts.now ?? Date.now();
  const [claude, codex, dsh] = await Promise.all([
    scanClaudeSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    scanCodexSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    scanDeepSeekSessions(opts.home, now, opts.processGroups),
  ]);
  const combined = [...claude, ...codex, ...dsh];
  const synthesized = synthesizeFromProcesses(combined, opts.processGroups, now);
  return [...combined, ...synthesized]
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || b.updatedAt - a.updatedAt)
    .slice(0, 30);
}
