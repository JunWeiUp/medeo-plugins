// Multi-AAA live session scanner (Claude Code/Desktop + subagents, Antigravity + subagents,
// Codex, DeepSeek Harness). Strictly read-only: extracts state, parent/child tree lineage,
// step count, and latest progress preview.
import { execFile } from 'node:child_process';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { AgentFamily, AgentProcessGroup, AgentSession, SessionState } from './types.ts';
import { cwdFromWorkspaceUris, discoverAntigravityRoots, projectFromWorkspaceUris } from './usage.ts';

const RECENT_MS = 24 * 60 * 60_000;
const RUNNING_MS = 2 * 60_000;
const DONE_MS = 30 * 60_000;
const TAIL_BYTES = 32 * 1024;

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

function cleanText(raw: string | null | undefined, maxLen = 96): string | null {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function cleanTitle(raw: string | null | undefined, fallback: string): string {
  return cleanText(raw, 96) ?? fallback;
}

const runSqliteJson = (dbPath: string, sql: string, timeout = 2500) =>
  new Promise<Record<string, any>[]>((resolve) => {
    execFile('/usr/bin/sqlite3', ['-readonly', '-json', dbPath, sql], { timeout, maxBuffer: 8 << 20 }, (err, stdout) => {
      if (err || !stdout.trim()) return resolve([]);
      try {
        const parsed = JSON.parse(stdout);
        resolve(Array.isArray(parsed) ? parsed : []);
      } catch {
        resolve([]);
      }
    });
  });

/** Pure classifier for a Claude Code JSONL tail. */
export function classifyClaudeTail(
  tail: string,
  mtimeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
): {
  title: string | null;
  cwd: string | null;
  state: SessionState;
  reason: string;
  unread: boolean;
  stepCount: number;
  summary: string | null;
} {
  const lines = tail.split(/\r?\n/).filter(l => l.trim().startsWith('{'));
  let title: string | null = null;
  let cwd: string | null = null;
  let lastType = '';
  let lastStopReason = '';
  let hasToolUse = false;
  let pendingApproval = false;
  let stepCount = 0;
  let latestSummary: string | null = null;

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
      stepCount++;
      lastType = 'assistant';
      lastStopReason = String(rec.message?.stop_reason ?? '');
      const content = rec.message?.content;
      hasToolUse = Array.isArray(content) && content.some((c: any) => c?.type === 'tool_use');
      pendingApproval = Array.isArray(content) && content.some((c: any) =>
        c?.type === 'tool_use' && /askuserquestion|request_approval|permission/i.test(String(c.name ?? '')),
      );
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c?.type === 'text' && typeof c.text === 'string' && c.text.trim()) {
            latestSummary = cleanText(c.text, 88);
          } else if (c?.type === 'tool_use' && typeof c.name === 'string') {
            stepCount++;
            if (!latestSummary) latestSummary = cleanText(c.name, 60);
          }
        }
      }
    }
  }

  const ageMs = Math.max(0, now - mtimeMs);
  if (pendingApproval && ageMs < RECENT_MS) {
    return { title, cwd, state: 'waiting', reason: 'Waiting for your confirmation / answer', unread: true, stepCount, summary: latestSummary };
  }
  if (hasLiveProcess && (lastType === 'user' || hasToolUse)) {
    if (ageMs <= RUNNING_MS) {
      return { title, cwd, state: 'running', reason: hasToolUse ? 'Running tool call' : 'Generating response', unread: false, stepCount, summary: latestSummary };
    }
    if (ageMs >= stallMinutes * 60_000) {
      return { title, cwd, state: 'stalled', reason: `No log update for ${Math.round(ageMs / 60_000)}m while process active`, unread: true, stepCount, summary: latestSummary };
    }
    return { title, cwd, state: 'waiting', reason: 'Tool or permission may be awaiting input', unread: true, stepCount, summary: latestSummary };
  }
  if (lastType === 'assistant' && lastStopReason === 'end_turn' && ageMs <= DONE_MS) {
    return { title, cwd, state: 'done', reason: 'Completed turn — ready for review', unread: true, stepCount, summary: latestSummary };
  }
  if (ageMs <= RUNNING_MS) {
    return { title, cwd, state: 'running', reason: 'Recently active', unread: false, stepCount, summary: latestSummary };
  }
  return { title, cwd, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false, stepCount, summary: latestSummary };
}

/** Pure classifier for a Codex rollout JSONL tail. */
export function classifyCodexTail(
  tail: string,
  mtimeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
): {
  title: string | null;
  cwd: string | null;
  state: SessionState;
  reason: string;
  unread: boolean;
  stepCount: number;
  summary: string | null;
} {
  const lines = tail.split(/\r?\n/).filter(l => l.trim().startsWith('{'));
  let title: string | null = null;
  let cwd: string | null = null;
  let lastEvent = '';
  let waitingUser = false;
  let stepCount = 0;
  let latestSummary: string | null = null;

  for (const line of lines) {
    const rec = safeJson(line);
    if (!rec) continue;
    if (rec.type === 'session_meta' && typeof rec.payload?.cwd === 'string') cwd = rec.payload.cwd;
    const p = rec.payload ?? rec;
    if (typeof p.cwd === 'string' && !cwd) cwd = p.cwd;
    if (rec.type === 'event_msg' || rec.type === 'response_item') {
      const kind = String(p.type ?? rec.type);
      lastEvent = kind;
      if (kind !== 'token_count') stepCount++;
      if (kind === 'user_message' && typeof p.message === 'string' && !title) title = p.message;
      if (kind === 'agent_message' && typeof p.message === 'string' && p.message.trim()) {
        latestSummary = cleanText(p.message, 88);
      }
      if (kind === 'request_user_input' || kind === 'exec_approval_request' || kind === 'apply_patch_approval_request') {
        waitingUser = true;
      } else if (kind === 'task_complete' || kind === 'agent_message') {
        waitingUser = false;
      }
    }
  }

  const ageMs = Math.max(0, now - mtimeMs);
  if (waitingUser && ageMs < RECENT_MS) {
    return { title, cwd, state: 'waiting', reason: 'Waiting for command / input approval', unread: true, stepCount, summary: latestSummary };
  }
  if (hasLiveProcess && ageMs <= RUNNING_MS && lastEvent !== 'task_complete') {
    return { title, cwd, state: 'running', reason: `Active (${lastEvent || 'working'})`, unread: false, stepCount, summary: latestSummary };
  }
  if (hasLiveProcess && lastEvent !== 'task_complete' && lastEvent !== 'agent_message' && ageMs >= stallMinutes * 60_000) {
    return { title, cwd, state: 'stalled', reason: `No progress for ${Math.round(ageMs / 60_000)}m`, unread: true, stepCount, summary: latestSummary };
  }
  if ((lastEvent === 'task_complete' || lastEvent === 'agent_message') && ageMs <= DONE_MS) {
    return { title, cwd, state: 'done', reason: 'Task finished — ready to check', unread: true, stepCount, summary: latestSummary };
  }
  if (ageMs <= RUNNING_MS) return { title, cwd, state: 'running', reason: 'Recently active', unread: false, stepCount, summary: latestSummary };
  return { title, cwd, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false, stepCount, summary: latestSummary };
}

export interface AntigravitySummaryRow {
  conversation_id: string;
  title?: string;
  preview?: string;
  step_count?: number;
  last_modified_time?: string | number;
  workspace_uris?: string;
  status?: string;
  parent_conversation_id?: string;
  not_fully_idle?: number | boolean;
  killed?: number | boolean;
}

/** Pure classifier turning one Antigravity `conversation_summaries` row into an AgentSession. */
export function classifyAntigravityRow(
  row: AntigravitySummaryRow,
  now: number,
  pid: number | null,
  sourcePath: string,
): AgentSession | null {
  const cid = String(row.conversation_id ?? '').trim();
  if (!cid) return null;
  const rawTs = row.last_modified_time;
  let updatedAt = 0;
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    updatedAt = rawTs < 10_000_000_000 ? rawTs * 1000 : rawTs;
  } else if (typeof rawTs === 'string' && rawTs.trim()) {
    const normalized = rawTs.includes('T') || rawTs.endsWith('Z') ? rawTs : `${rawTs.replace(' ', 'T')}Z`;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) updatedAt = parsed;
  }
  if (!updatedAt || now - updatedAt > RECENT_MS) return null;

  const ageMs = Math.max(0, now - updatedAt);
  const statusStr = String(row.status ?? '').toLowerCase();
  const notIdle = row.not_fully_idle === 1 || row.not_fully_idle === true;
  const killed = row.killed === 1 || row.killed === true;
  let state: SessionState;
  let reason: string;
  let unread = false;

  if (!killed && /wait|confirm|approval|blocked|question/i.test(statusStr)) {
    state = 'waiting';
    reason = 'Waiting for your confirmation';
    unread = true;
  } else if (!killed && ((/run|active|progress|working/i.test(statusStr) || notIdle) && ageMs <= 10 * 60_000)) {
    state = 'running';
    reason = 'Running';
  } else if (!killed && ageMs <= RUNNING_MS) {
    state = 'running';
    reason = 'Recently active';
  } else if (ageMs <= DONE_MS) {
    state = 'done';
    reason = 'Recently updated';
    unread = true;
  } else {
    state = 'idle';
    reason = `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`;
  }

  const project = projectFromWorkspaceUris(row.workspace_uris);
  const cwd = cwdFromWorkspaceUris(row.workspace_uris);
  const stepCount = Number.isFinite(Number(row.step_count)) && Number(row.step_count) > 0
    ? Math.round(Number(row.step_count))
    : null;
  const parentCid = String(row.parent_conversation_id ?? '').trim();
  const summary = cleanText(row.preview, 88);
  const title = cleanTitle(row.title || summary, project || cid.slice(0, 12));

  return {
    id: `antigravity:${cid}`,
    family: 'antigravity',
    appLabel: 'Anti-gravity',
    appName: 'T3 Code',
    title,
    project,
    cwd,
    state,
    stateReason: reason,
    updatedAt: Math.round(updatedAt),
    idleMinutes: Math.max(0, Math.round(ageMs / 60_000)),
    sourcePath,
    pid,
    unread,
    parentId: parentCid ? `antigravity:${parentCid}` : null,
    stepCount,
    summary: summary && summary !== title ? summary : null,
  };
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
  const candidates: { file: string; mtimeMs: number; dirName: string; subDir: string }[] = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const sub = path.join(root, d.name);
    const files = await readdir(sub, { withFileTypes: true }).catch(() => []);
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
      const full = path.join(sub, f.name);
      const st = await stat(full).catch(() => null);
      if (st && now - st.mtimeMs <= RECENT_MS) candidates.push({ file: full, mtimeMs: st.mtimeMs, dirName: d.name, subDir: sub });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const live = groups.some(g => g.family === 'claude');
  const sessions: AgentSession[] = [];

  for (const c of candidates.slice(0, 18)) {
    const tail = await readTail(c.file);
    const info = classifyClaudeTail(tail, c.mtimeMs, now, live, stallMinutes);
    const id = path.basename(c.file, '.jsonl');
    const sessionId = `claude:${id}`;
    const project = info.cwd ? path.basename(info.cwd) : c.dirName.replace(/^-/, '').split('-').slice(-2).join('/');
    const parentPid = matchPid('claude', info.cwd, groups);
    sessions.push({
      id: sessionId,
      family: 'claude',
      appLabel: 'Claude',
      appName: 'Claude',
      title: cleanTitle(info.title, project || id.slice(0, 12)),
      project,
      cwd: info.cwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(c.mtimeMs),
      idleMinutes: Math.max(0, Math.round((now - c.mtimeMs) / 60_000)),
      sourcePath: c.file,
      pid: parentPid,
      unread: info.unread,
      parentId: null,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });

    // Discover child subagent transcripts under `<sessionId>/subagents/*.jsonl`.
    const subagentsDir = path.join(c.subDir, id, 'subagents');
    const subFiles = await readdir(subagentsDir, { withFileTypes: true }).catch(() => []);
    const subCandidates: { file: string; mtimeMs: number; name: string }[] = [];
    for (const sf of subFiles) {
      if (!sf.isFile() || !sf.name.endsWith('.jsonl')) continue;
      const full = path.join(subagentsDir, sf.name);
      const st = await stat(full).catch(() => null);
      if (st && now - st.mtimeMs <= RECENT_MS) {
        subCandidates.push({ file: full, mtimeMs: st.mtimeMs, name: sf.name });
      }
    }
    subCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const sc of subCandidates.slice(0, 8)) {
      const subTail = await readTail(sc.file, 16 * 1024);
      const subInfo = classifyClaudeTail(subTail, sc.mtimeMs, now, live, stallMinutes);
      const subId = path.basename(sc.file, '.jsonl');
      const subTitle = cleanTitle(subInfo.title || subInfo.summary, subId);
      const subSummary = subInfo.summary && cleanTitle(subInfo.summary, '') !== subTitle ? subInfo.summary : null;
      sessions.push({
        id: `claude:${id}:${subId}`,
        family: 'claude',
        appLabel: 'Claude',
        appName: 'Claude',
        title: subTitle,
        project,
        cwd: subInfo.cwd ?? info.cwd,
        state: subInfo.state,
        stateReason: subInfo.reason,
        updatedAt: Math.round(sc.mtimeMs),
        idleMinutes: Math.max(0, Math.round((now - sc.mtimeMs) / 60_000)),
        sourcePath: sc.file,
        pid: parentPid,
        unread: subInfo.unread,
        parentId: sessionId,
        stepCount: subInfo.stepCount > 0 ? subInfo.stepCount : null,
        summary: subSummary,
      });
    }
  }
  return sessions;
}

async function scanAntigravitySessions(home: string, now: number, groups: AgentProcessGroup[]): Promise<AgentSession[]> {
  const roots = await discoverAntigravityRoots(home);
  const byId = new Map<string, AgentSession>();
  const pid = matchPid('antigravity', null, groups);

  for (const root of roots) {
    const dbPath = path.join(root, 'conversation_summaries.db');
    const st = await stat(dbPath).catch(() => null);
    if (!st?.isFile()) continue;
    const rows = await runSqliteJson(
      dbPath,
      'SELECT conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, parent_conversation_id, not_fully_idle, killed FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT 40;',
    );
    for (const raw of rows) {
      const sess = classifyAntigravityRow(raw as AntigravitySummaryRow, now, pid, dbPath);
      if (!sess) continue;
      const prev = byId.get(sess.id);
      if (!prev || sess.updatedAt > prev.updatedAt) {
        byId.set(sess.id, sess);
      }
    }
  }
  return [...byId.values()];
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
  for (const c of candidates.slice(0, 16)) {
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
      parentId: null,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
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
  for (const c of candidates.slice(0, 12)) {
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
      appLabel: 'DeepSeek',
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
      parentId: null,
      stepCount: null,
      summary: null,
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
      parentId: null,
      stepCount: null,
      summary: null,
    });
  }
  return extra;
}

const STATE_RANK: Record<SessionState, number> = { waiting: 0, stalled: 1, running: 2, done: 3, idle: 4 };

export async function collectSessions(opts: SessionScanOptions): Promise<AgentSession[]> {
  const now = opts.now ?? Date.now();
  const [claude, antigravity, codex, dsh] = await Promise.all([
    scanClaudeSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    scanAntigravitySessions(opts.home, now, opts.processGroups),
    scanCodexSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    scanDeepSeekSessions(opts.home, now, opts.processGroups),
  ]);
  const combined = [...claude, ...antigravity, ...codex, ...dsh];
  const synthesized = synthesizeFromProcesses(combined, opts.processGroups, now);
  return [...combined, ...synthesized]
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || b.updatedAt - a.updatedAt)
    .slice(0, 80);
}
