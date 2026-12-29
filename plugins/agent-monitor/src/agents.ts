// Multi-AAA live session scanner:
// - Claude Code (multi-account ~/.claude* + subagents + .meta.json + Claude Desktop Code-tab metadata/lineage)
// - Claude Cowork (Claude & Claude-3p local-agent-mode-sessions + dispatch_child Threads + audit.jsonl + subagents + tasks)
// - Antigravity (agy CLI, Desktop, T3 Code, Orca + subagents)
// - Codex (sessions + state_<n>.sqlite titles & thread_spawn_edges subagent lineage)
// - DeepSeek Harness (projcache rows.*.val + legacy flat schema)
// - Cursor (agent-transcripts + subagents + workspaceStorage / ai-tracking / acp-sessions metadata)
// - Gemini CLI (~/.gemini/tmp/*/chats/session-*.{jsonl,json}, isolated from Antigravity)
// - OpenCode (opencode.db + parent_id subagents + legacy storage/)
// Strictly read-only: NEVER opens credential files or auth tables.
import { execFile } from 'node:child_process';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  coworkRecordDirs,
  discoverClaudeConfigDirs,
  listClaudeDesktopAccountDirs,
  loadCoworkSpacesMap,
  resolveCoworkTranscripts,
} from './claude-paths.ts';
import {
  appLiveness,
  asksPerson,
  claudeCodeLiveness,
  loadClaudeLiveIndex,
  quietTurn,
  startsAgent,
  type OpenCall,
  type TurnProcess,
} from './liveness.ts';
import type { AgentFamily, AgentProcessGroup, AgentSession, SessionState } from './types.ts';
import { cwdFromWorkspaceUris, discoverAntigravityRoots, projectFromWorkspaceUris } from './usage.ts';

const RECENT_MS = 24 * 60 * 60_000;
const RUNNING_MS = 2 * 60_000;
const DONE_MS = 30 * 60_000;
const TAIL_BYTES = 48 * 1024;
const HEAD_BYTES = 8 * 1024;

export interface SessionScanOptions {
  home: string;
  now?: number;
  stallMinutes: number;
  processGroups: AgentProcessGroup[];
}

function stallMaxAgeMs(stallMinutes: number): number {
  return Math.max(2 * 60 * 60_000, Number.isFinite(stallMinutes) ? stallMinutes * 60_000 * 4 : 0);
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

async function readHead(file: string, bytes = HEAD_BYTES): Promise<string> {
  const fh = await open(file, 'r').catch(() => null);
  if (!fh) return '';
  try {
    const info = await fh.stat();
    const len = Math.min(info.size, bytes);
    if (len <= 0) return '';
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, 0);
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

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function parseTimeMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    if (v > 1e15) return Math.floor(v / 1e6);
    if (v > 1e12) return Math.floor(v);
    if (v > 1e9) return Math.floor(v * 1000);
    return null;
  }
  if (typeof v === 'string' && v.trim()) {
    const s = v.trim();
    const normalized = s.includes('T') || s.endsWith('Z') || /[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function cleanText(raw: string | null | undefined, maxLen = 96): string | null {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function cleanTitle(raw: string | null | undefined, fallback: string): string {
  return cleanText(raw, 96) ?? fallback;
}

const SQLITE3_BIN = process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3';

const runSqliteJson = (dbPath: string, sql: string, timeout = 2500) =>
  new Promise<Record<string, any>[]>((resolve) => {
    const parseOut = (stdout: string) => {
      if (!stdout.trim()) return [];
      try {
        const parsed = JSON.parse(stdout);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };
    execFile(SQLITE3_BIN, ['-readonly', '-json', dbPath, sql], { timeout, maxBuffer: 8 << 20 }, (err, stdout) => {
      if (!err) return resolve(parseOut(stdout));
      // Cold WAL-mode DBs without a -shm file (e.g. Cursor state.vscdb) reject -readonly with SQLITE_CANTOPEN (14);
      // retry strictly read-only via immutable URI so we never create -wal/-shm sidecars.
      const uri = `file:${encodeURI(dbPath).replace(/\?/g, '%3F').replace(/#/g, '%23')}?immutable=1`;
      execFile(SQLITE3_BIN, ['-json', uri, sql], { timeout, maxBuffer: 8 << 20 }, (err2, stdout2) => {
        if (err2) return resolve([]);
        resolve(parseOut(stdout2));
      });
    });
  });

const CLAUDE_INTERRUPTED_RE = /^\[Request interrupted by user/;
/** Output of a command Claude Code ran by itself (`/model`, `!ls`): no turn follows it. */
const CLAUDE_LOCAL_OUTPUT_RE = /^<(?:local-command-(?:stdout|stderr)|bash-(?:stdout|stderr))>/;
const CODEX_TURN_START = new Set(['task_started', 'turn_started', 'user_message']);
const CODEX_TURN_END = new Set(['task_complete', 'turn_complete']);
const CODEX_BOOKKEEPING = new Set(['token_count', 'thread_settings_applied', 'thread_name_updated', 'thread_goal_updated']);

/** What a prompt says, without the reminders Claude Code puts around it. */
function promptText(content: unknown): string {
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter((c: any) => /^text$/i.test(c?.type) && typeof c.text === 'string').map((c: any) => c.text).join('\n')
      : '';
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
}

/** Records that tell where a Claude turn stands. */
const CLAUDE_TURN_RECORDS = new Set([
  'user', 'assistant', 'result', 'api-request', 'tool_progress', 'command_lifecycle', 'turn_duration', 'api_error',
  'permission_request', 'permission_response', 'status', 'task_started', 'task_progress',
]);

const tellsClaudeTurn = (rec: any) => CLAUDE_TURN_RECORDS.has(rec.type === 'system' ? rec.subtype : rec.type);
const tellsCodexTurn = (rec: any) => /^(?:event_msg|response_item)$/.test(rec.type) && !CODEX_BOOKKEEPING.has(rec.payload?.type);

interface LogTail {
  tail: string;
  /** When the session was last at work. Its log is also written when it is merely opened, renamed or closed. */
  activeMs: number;
}

/** The end of a log, back to a record that `tells` where the turn stands: what comes after it can run to megabytes. */
async function readTurnTail(file: string, mtimeMs: number, tells: (rec: any) => boolean, bytes = TAIL_BYTES): Promise<LogTail> {
  let tail = '';
  for (const size of [bytes, 512 * 1024, 2 * 1024 * 1024]) {
    tail = await readTail(file, size);
    for (const line of tail.split('\n').reverse()) {
      const rec = line.startsWith('{') ? safeJson(line) : null;
      if (rec && tells(rec)) return { tail, activeMs: Math.min(mtimeMs, parseTimeMs(rec.timestamp ?? rec._audit_timestamp) ?? mtimeMs) };
    }
    if (Buffer.byteLength(tail) < size) break;
  }
  return { tail, activeMs: mtimeMs };
}

/** Reads these logs and drops the sessions that have not been at work in the last 24 hours, only opened. */
async function readActive<T extends { file: string; mtimeMs: number }>(logs: T[], tells: (rec: any) => boolean, now: number): Promise<(T & LogTail)[]> {
  const read = await Promise.all(logs.map(async log => ({ ...log, ...(await readTurnTail(log.file, log.mtimeMs, tells)) })));
  return read.filter(log => now - log.activeMs <= RECENT_MS);
}

interface Opening {
  title: string | null;
  cwd: string | null;
}

function claudeOpening(head: string): Opening {
  let title: string | null = null;
  let command: string | null = null;
  let cwd: string | null = null;
  for (const line of head.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    const rec = safeJson(line);
    if (!rec) continue;
    if (!cwd && typeof rec.cwd === 'string' && rec.cwd) cwd = rec.cwd;
    if (rec.type === 'custom-title' && typeof rec.customTitle === 'string' && rec.customTitle.trim()) {
      title = rec.customTitle.trim();
    }
    if (!title && rec.type === 'user' && rec.isMeta !== true) {
      const text = promptText(rec.message?.content);
      if (text && !text.startsWith('<') && !CLAUDE_INTERRUPTED_RE.test(text)) title = text;
      const name = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(text)?.[1];
      if (name) command ??= `${name} ${/<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? ''}`.trim();
    }
    if (title && cwd) break;
  }
  return { title: title ?? command, cwd };
}

function codexOpening(head: string): Opening {
  const found: Opening = { title: null, cwd: null };
  for (const line of head.split(/\r?\n/)) {
    const rec = line.startsWith('{') ? safeJson(line) : null;
    if (rec?.type === 'session_meta') found.cwd ??= str(rec.payload?.cwd);
    found.title ??= rec ? codexPrompt(rec.payload) : null;
    if (found.title && found.cwd) break;
  }
  return found;
}

/** The prompt a Codex record holds: an item in newer versions, an event in older ones. */
function codexPrompt(p: any): string | null {
  if (p?.type === 'user_message') return str(p.message);
  return p?.type === 'item_completed' && p.item?.type === 'UserMessage' ? promptText(p.item.content) || null : null;
}

/** The opening prompt can sit half a megabyte in, behind the context the agent records first. */
const OPENING_READS = [128 * 1024, 1024 * 1024];
const openings = new Map<string, Opening>();

/** Opening prompt and folder of a log. They never change once written, so each file is searched once. */
async function readOpening(file: string, parse: (head: string) => Opening): Promise<Opening> {
  const cached = openings.get(file);
  if (cached) return cached;
  let found: Opening = { title: null, cwd: null };
  for (const bytes of OPENING_READS) {
    const head = await readHead(file, bytes);
    found = parse(head);
    const wholeFile = Buffer.byteLength(head) < bytes;
    if (found.title || (!wholeFile && bytes === OPENING_READS[OPENING_READS.length - 1])) {
      if (openings.size >= 512) openings.clear();
      openings.set(file, found);
    }
    if (found.title || wholeFile) break;
  }
  return found;
}

/** Last folder a transcript names. */
function tailCwd(tail: string): string | null {
  const last = [...tail.matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)].pop()?.[1];
  try {
    return last ? str(JSON.parse(last)) : null;
  } catch {
    return null;
  }
}

/** Sub-agent transcripts in a folder that were written to in the last 24 hours, newest first. */
async function recentSubagents(dir: string | null, now: number): Promise<{ file: string; mtimeMs: number }[]> {
  const found: { file: string; mtimeMs: number }[] = [];
  if (!dir) return found;
  for (const f of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
    const file = path.join(dir, f.name);
    const st = await stat(file).catch(() => null);
    if (st && now - st.mtimeMs <= RECENT_MS) found.push({ file, mtimeMs: st.mtimeMs });
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

interface SubagentMeta {
  description: string | null;
  agentType: string | null;
  toolUseId: string | null;
}

async function readSubagentMeta(jsonlFile: string): Promise<SubagentMeta | null> {
  const metaPath = jsonlFile.replace(/\.jsonl$/, '.meta.json');
  const raw = await readFile(metaPath, 'utf8').catch(() => '');
  if (!raw) return null;
  const parsed = safeJson(raw);
  if (!parsed) return null;
  return {
    description: str(parsed.description) ?? str(parsed.title) ?? str(parsed.name),
    agentType: str(parsed.agentType) ?? str(parsed.subagentType),
    toolUseId: str(parsed.toolUseId) ?? str(parsed.tool_use_id),
  };
}

/** Its description, as Claude lists it, else the instructions it was given. */
async function subagentTitle(file: string, meta: SubagentMeta | null): Promise<string | null> {
  return meta?.description ?? (await readOpening(file, claudeOpening)).title ?? meta?.agentType ?? null;
}

/**
 * Whether a sub-agent with an unfinished log can still be at work inside its parent's process. One its parent is not
 * waiting for has been left behind once it goes quiet; that is no hang.
 */
function subagentMayRun(parent: { state: SessionState; awaitsAgent: boolean }, quietMs: number, stallMinutes: number): boolean {
  return parent.awaitsAgent || (parent.state !== 'idle' && quietMs < stallMinutes * 60_000);
}

export interface ClaudeAuditTask {
  taskId: string;
  toolUseId: string | null;
  description: string;
  subagentType: string | null;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  summary: string | null;
  lastToolName: string | null;
  updatedAt: number;
}

/** Extracts background subagent / thread task lifecycles from a Claude Cowork `audit.jsonl` tail. */
export function extractClaudeAuditTasks(tail: string, fallbackMs: number): ClaudeAuditTask[] {
  const byId = new Map<string, ClaudeAuditTask>();
  for (const line of tail.split(/\r?\n/)) {
    if (!line.trim().startsWith('{') || !line.includes('"task_')) continue;
    const rec = safeJson(line);
    if (!rec || rec.type !== 'system') continue;
    const sub = String(rec.subtype ?? '');
    if (sub !== 'task_started' && sub !== 'task_progress' && sub !== 'task_updated' && sub !== 'task_notification') continue;
    const taskId = str(rec.task_id) ?? str(rec.taskId);
    if (!taskId) continue;

    const ts = parseTimeMs(rec.timestamp ?? rec._audit_timestamp) ?? fallbackMs;
    const prev = byId.get(taskId);
    const toolUseId = str(rec.tool_use_id) ?? str(rec.toolUseId) ?? prev?.toolUseId ?? null;
    const description = cleanText(rec.description ?? rec.patch?.description ?? prev?.description, 96) ?? taskId;
    const subagentType = str(rec.subagent_type) ?? str(rec.subagentType) ?? prev?.subagentType ?? null;
    const lastToolName = str(rec.last_tool_name) ?? str(rec.lastToolName) ?? prev?.lastToolName ?? null;
    const summary = cleanText(rec.summary ?? rec.patch?.summary, 88) ?? prev?.summary ?? null;

    let status: ClaudeAuditTask['status'] = prev?.status ?? 'running';
    if (sub === 'task_started' || sub === 'task_progress') {
      status = 'running';
    } else if (sub === 'task_updated') {
      const patchStatus = String(rec.patch?.status ?? '').toLowerCase();
      if (patchStatus === 'completed' || patchStatus === 'done') status = 'completed';
      else if (patchStatus === 'failed' || patchStatus === 'error') status = 'failed';
      else if (patchStatus === 'stopped' || patchStatus === 'cancelled' || patchStatus === 'killed') status = 'stopped';
    } else if (sub === 'task_notification') {
      const notifStatus = String(rec.status ?? 'completed').toLowerCase();
      if (notifStatus === 'failed' || notifStatus === 'error') status = 'failed';
      else if (notifStatus === 'stopped' || notifStatus === 'cancelled' || notifStatus === 'killed') status = 'stopped';
      else status = 'completed';
    }

    byId.set(taskId, {
      taskId,
      toolUseId,
      description,
      subagentType,
      status,
      summary,
      lastToolName,
      updatedAt: Math.max(ts, prev?.updatedAt ?? 0),
    });
  }
  return [...byId.values()];
}

/** Pure classifier for a Claude Code JSONL or Claude Cowork `audit.jsonl` tail. */
export function classifyClaudeTail(
  tail: string,
  activeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
  proc: TurnProcess = {},
): {
  title: string | null;
  /** The name Claude itself shows; `title` may instead be a prompt from the middle of a long transcript. */
  storedTitle: string | null;
  cwd: string | null;
  state: SessionState;
  reason: string;
  unread: boolean;
  stepCount: number;
  summary: string | null;
  /** The turn is waiting for a sub-agent to hand back its result. */
  awaitsAgent: boolean;
} {
  const lines = tail.split(/\r?\n/).filter(l => l.trim().startsWith('{'));
  let title: string | null = null;
  let customTitle: string | null = null;
  let aiTitle: string | null = null;
  let interrupted = false;
  let cwd: string | null = null;
  let lastType = '';
  let lastStopReason = '';
  let messageId: string | null = null;
  // Tool calls without a result, oldest first: the one the turn is waiting for.
  const calls = new Map<string, OpenCall>();
  let pendingApproval = false;
  let pendingTool: string | null = null;
  let inFlight = false;
  let completedResult = false;
  let stepCount = 0;
  let latestSummary: string | null = null;

  const endTurn = (completed: boolean) => {
    calls.clear();
    pendingApproval = false;
    pendingTool = null;
    inFlight = false;
    completedResult = completed;
  };

  for (const line of lines) {
    const rec = safeJson(line);
    if (!rec) continue;
    if (typeof rec.cwd === 'string' && rec.cwd) cwd = rec.cwd;
    if (rec.type === 'custom-title' && typeof rec.customTitle === 'string' && rec.customTitle.trim()) {
      customTitle = rec.customTitle.trim();
    }
    if (rec.type === 'ai-title') aiTitle = str(rec.aiTitle) ?? aiTitle;
    if (rec.type === 'summary' && typeof rec.summary === 'string') title = rec.summary;
    // Cowork logs what its sub-agents say along with the session's own records; their turns are not this one's.
    if (str(rec.parent_tool_use_id)) continue;

    if (rec.type === 'user') {
      const content = rec.message?.content;
      const text = promptText(content);
      // Neither starts a turn: the person stopped this one, or ran a command Claude Code answered by itself.
      if (CLAUDE_INTERRUPTED_RE.test(text) || CLAUDE_LOCAL_OUTPUT_RE.test(text)) {
        interrupted = CLAUDE_INTERRUPTED_RE.test(text);
        lastType = 'ended';
        endTurn(false);
        continue;
      }
      if (!title && text && !text.startsWith('<')) title = text;
      const answered = Array.isArray(content) ? content.filter((c: any) => calls.has(c?.tool_use_id)) : [];
      if (answered.length) for (const c of answered) calls.delete(c.tool_use_id);
      else if (rec.isMeta !== true) calls.clear();
      interrupted = false;
      lastType = 'user';
      pendingApproval = false;
      pendingTool = null;
      completedResult = false;
      inFlight = true;
    } else if (rec.type === 'assistant') {
      stepCount++;
      lastType = 'assistant';
      lastStopReason = String(rec.message?.stop_reason ?? '');
      interrupted = false;
      completedResult = false;
      pendingApproval = false;
      pendingTool = null;
      const content: any[] = Array.isArray(rec.message?.content) ? rec.message.content : [];
      // One message spans several records, a block each. The next message comes once every call of this one is answered.
      const id = str(rec.message?.id);
      if (!id || id !== messageId) calls.clear();
      messageId = id;
      for (const c of content) {
        if (c?.type === 'text' && typeof c.text === 'string' && c.text.trim()) {
          latestSummary = cleanText(c.text, 88);
        } else if (c?.type === 'tool_use' && typeof c.name === 'string') {
          stepCount++;
          if (!latestSummary) latestSummary = cleanText(c.name, 60);
          calls.set(str(c.id) ?? c.name, { name: c.name, at: parseTimeMs(rec.timestamp ?? rec._audit_timestamp) ?? activeMs });
        }
      }
      inFlight = calls.size > 0 || ['', 'null', 'tool_use'].includes(lastStopReason);
      // A subagent's last act: it hands its result to its parent and no tool result follows.
      if (content.some(c => c?.type === 'tool_use' && c.name === 'SubagentHandback')) endTurn(true);
    } else if (rec.type === 'api-request' || (rec.type === 'system' && rec.subtype === 'api_error')) {
      // The model has been asked, or is about to be asked again after an error.
      lastType = 'request';
      interrupted = false;
      inFlight = true;
      completedResult = false;
    } else if (rec.type === 'result') {
      lastType = 'result';
      endTurn(true);
      if (!latestSummary && typeof rec.result === 'string' && rec.result.trim()) {
        latestSummary = cleanText(rec.result, 88);
      }
    } else if (rec.type === 'tool_progress') {
      inFlight = true;
      completedResult = false;
      const tn = str(rec.tool_name) ?? str(rec.toolName);
      if (tn) latestSummary = cleanText(tn, 60);
    } else if (rec.type === 'command_lifecycle') {
      const st = String(rec.state ?? '').toLowerCase();
      if (/^(started|running|pending|queued|active)$/.test(st)) {
        inFlight = true;
        completedResult = false;
      } else if (/^(completed|finished|failed|cancelled|done|idle|ended)$/.test(st)) {
        inFlight = false;
      }
    } else if (rec.type === 'system') {
      const sub = String(rec.subtype ?? '');
      if (sub === 'permission_request') {
        pendingApproval = true;
        pendingTool = str(rec.tool_name) ?? str(rec.toolName);
        inFlight = false;
        completedResult = false;
      } else if (sub === 'permission_response') {
        pendingApproval = false;
        pendingTool = null;
        inFlight = true;
      } else if (sub === 'status') {
        const st = String(rec.status ?? '').toLowerCase();
        if (st && st !== 'idle' && st !== 'done' && st !== 'completed') {
          inFlight = true;
          completedResult = false;
        }
      } else if (sub === 'turn_duration') {
        endTurn(true);
      } else if (sub === 'task_started' || sub === 'task_progress') {
        inFlight = true;
        completedResult = false;
        const desc = cleanText(rec.description, 80);
        if (desc && !latestSummary) latestSummary = desc;
      }
    }
  }

  const ageMs = Math.max(0, now - activeMs);
  const quietMs = Math.max(0, now - Math.max(activeMs, proc.helperWriteMs ?? 0));
  const call: OpenCall | null = calls.values().next().value ?? null;
  const status = hasLiveProcess ? proc.status ?? null : null;
  const storedTitle = customTitle ?? aiTitle;
  const awaitsAgent = [...calls.values()].some(c => startsAgent(c.name));
  const base = { title: storedTitle ?? title, storedTitle, cwd, stepCount, summary: latestSummary, awaitsAgent };

  if (status === 'waiting' || ((pendingApproval || (call && asksPerson(call.name))) && ageMs < RECENT_MS)) {
    const tool = pendingTool ?? call?.name;
    return { ...base, state: 'waiting', reason: tool ? `Waiting for ${tool} confirmation` : 'Waiting for your confirmation / answer', unread: true };
  }
  // Claude Code's own word on whether a turn is running wins over what the last record looks like.
  const unfinished = !completedResult && (inFlight || lastType === 'user' || calls.size > 0);
  if (status === 'busy' || (unfinished && status !== 'idle')) {
    if (ageMs <= RUNNING_MS) {
      return { ...base, state: 'running', reason: call ? 'Running tool call' : 'Generating response', unread: false };
    }
    if (hasLiveProcess && quietMs <= (status === 'busy' ? RECENT_MS : stallMaxAgeMs(stallMinutes))) {
      return unfinished
        ? { ...base, ...quietTurn(call, quietMs, stallMinutes * 60_000, now, proc.commands) }
        : { ...base, state: 'running', reason: 'Working on response', unread: false };
    }
  }
  if (interrupted) return { ...base, state: 'idle', reason: 'Interrupted by you', unread: false };
  if ((completedResult || (lastType === 'assistant' && lastStopReason === 'end_turn')) && ageMs <= DONE_MS) {
    return { ...base, state: 'done', reason: 'Completed turn — ready for review', unread: true };
  }
  if (ageMs <= RUNNING_MS) return { ...base, state: 'running', reason: 'Recently active', unread: false };
  return { ...base, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false };
}

/** Pure classifier for a Codex rollout JSONL tail. */
export function classifyCodexTail(
  tail: string,
  activeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
  proc: TurnProcess = {},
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
  // A turn is over once Codex says so. It goes on writing bookkeeping (settings, token counts) after that, so the
  // last record in the log says nothing about it. Null: neither start nor end is in the tail (a long turn).
  let turn: 'open' | 'complete' | 'aborted' | null = null;
  // Versions that mark where a turn starts also mark where it ends; before that, a reply was the end of it.
  let marksTurns = false;
  let lastEvent = '';
  const calls = new Map<string, OpenCall>();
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
      if (CODEX_TURN_START.has(kind) || CODEX_TURN_END.has(kind) || kind === 'turn_aborted') {
        turn = CODEX_TURN_START.has(kind) ? 'open' : kind === 'turn_aborted' ? 'aborted' : 'complete';
        waitingUser = false;
        if (kind !== 'user_message') {
          marksTurns = true;
          calls.clear();
        }
      }
      if (typeof p.call_id === 'string' && /_call$/.test(kind)) {
        calls.set(p.call_id, { name: str(p.name) ?? kind, at: parseTimeMs(rec.timestamp) ?? activeMs });
      } else if (typeof p.call_id === 'string' && /_call_output$/.test(kind)) {
        calls.delete(p.call_id);
      }
      if (!CODEX_BOOKKEEPING.has(kind)) lastEvent = kind;
      if (kind !== 'token_count') stepCount++;
      title ??= codexPrompt(p);
      const reply = kind === 'agent_message' ? p.message : p.item?.type === 'AgentMessage' ? promptText(p.item.content) : null;
      if (typeof reply === 'string' && reply.trim()) latestSummary = cleanText(reply, 88);
      if (kind === 'request_user_input' || kind === 'exec_approval_request' || kind === 'apply_patch_approval_request') {
        waitingUser = true;
      } else if (kind === 'agent_message') {
        waitingUser = false;
      }
    }
  }

  const ageMs = Math.max(0, now - activeMs);
  const quietMs = Math.max(0, now - Math.max(activeMs, proc.helperWriteMs ?? 0));
  const call: OpenCall | null = calls.values().next().value ?? null;
  const base = { title, cwd, stepCount, summary: latestSummary };
  if ((waitingUser || (call && asksPerson(call.name))) && ageMs < RECENT_MS) {
    return { ...base, state: 'waiting', reason: 'Waiting for command / input approval', unread: true };
  }
  if (turn === 'aborted') return { ...base, state: 'idle', reason: 'Interrupted by you', unread: false };
  const finished = turn === 'complete' || (!marksTurns && lastEvent === 'agent_message');
  if (hasLiveProcess && !finished && lastEvent) {
    if (ageMs <= RUNNING_MS) return { ...base, state: 'running', reason: `Active (${lastEvent})`, unread: false };
    if (quietMs <= stallMaxAgeMs(stallMinutes)) {
      return { ...base, ...quietTurn(call, quietMs, stallMinutes * 60_000, now, proc.commands) };
    }
  }
  if (finished && ageMs <= DONE_MS) {
    return { ...base, state: 'done', reason: 'Task finished — ready to check', unread: true };
  }
  if (ageMs <= RUNNING_MS) return { ...base, state: 'running', reason: 'Recently active', unread: false };
  return { ...base, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false };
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
  const updatedAt = parseTimeMs(row.last_modified_time) ?? 0;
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
  const appName = sourcePath.includes(`${path.sep}.t3${path.sep}`)
    ? 'T3 Code'
    : sourcePath.includes(`${path.sep}orca${path.sep}`)
      ? 'Orca'
      : 'Antigravity';

  return {
    id: `antigravity:${cid}`,
    family: 'antigravity',
    appLabel: 'Anti-gravity',
    appName,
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

function cleanCursorUserPrompt(raw: string): string | null {
  const qMatch = raw.match(/<user_query>([\s\S]*?)<\/user_query>/i);
  const cleaned = (qMatch ? qMatch[1] : raw)
    .replace(/<(?:timestamp|attached_files|open_and_recently_viewed_files|system_reminder|user_info|git_status)>[\s\S]*?<\/(?:timestamp|attached_files|open_and_recently_viewed_files|system_reminder|user_info|git_status)>/gi, '')
    .trim();
  return cleanText(cleaned, 96);
}

/** Pure classifier for a Cursor `agent-transcripts/<uuid>/<uuid>.jsonl` tail. */
export function classifyCursorTail(
  tail: string,
  mtimeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
  proc: TurnProcess = {},
): {
  title: string | null;
  state: SessionState;
  reason: string;
  unread: boolean;
  stepCount: number;
  summary: string | null;
} {
  const lines = tail.split(/\r?\n/).filter(l => l.trim().startsWith('{'));
  let title: string | null = null;
  let lastRole = '';
  let hasOpenTool = false;
  let stepCount = 0;
  let latestSummary: string | null = null;

  for (const line of lines) {
    const rec = safeJson(line);
    if (!rec) continue;
    const role = str(rec.role) ?? str(rec.type) ?? str(rec.message?.role) ?? '';
    const content = rec.message?.content ?? rec.content;
    if (role === 'user') {
      lastRole = 'user';
      if (typeof content === 'string') {
        if (!title) title = cleanCursorUserPrompt(content);
        hasOpenTool = false;
      } else if (Array.isArray(content)) {
        const hasResult = content.some((b: any) => b?.type === 'tool_result');
        if (hasResult) hasOpenTool = false;
        const txt = content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n');
        if (!title && txt.trim()) title = cleanCursorUserPrompt(txt);
      }
    } else if (role === 'assistant') {
      stepCount++;
      lastRole = 'assistant';
      if (typeof content === 'string' && content.trim()) {
        latestSummary = cleanText(content, 88);
        hasOpenTool = false;
      } else if (Array.isArray(content)) {
        let sawText = false;
        let sawTool = false;
        for (const b of content) {
          if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
            latestSummary = cleanText(b.text, 88);
            sawText = true;
          } else if (b?.type === 'tool_use' || b?.type === 'tool-call') {
            stepCount++;
            sawTool = true;
            const tn = str(b.name) ?? str(b.toolName);
            if (tn && !latestSummary) latestSummary = cleanText(tn, 60);
          }
        }
        hasOpenTool = sawTool && !sawText;
      }
    }
  }

  const ageMs = Math.max(0, now - mtimeMs);
  if (hasLiveProcess && (lastRole === 'user' || hasOpenTool)) {
    if (ageMs <= RUNNING_MS) {
      return { title, state: 'running', reason: hasOpenTool ? 'Running Cursor tool' : 'Generating response', unread: false, stepCount, summary: latestSummary };
    }
    if (ageMs <= stallMaxAgeMs(stallMinutes)) {
      const call = hasOpenTool ? { name: 'tool', at: mtimeMs } : null;
      return { title, ...quietTurn(call, ageMs, stallMinutes * 60_000, now, proc.commands), stepCount, summary: latestSummary };
    }
  }
  if (ageMs <= RUNNING_MS) {
    return { title, state: 'running', reason: 'Recently active', unread: false, stepCount, summary: latestSummary };
  }
  if (lastRole === 'assistant' && ageMs <= DONE_MS) {
    return { title, state: 'done', reason: 'Completed turn — ready to review', unread: true, stepCount, summary: latestSummary };
  }
  return { title, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false, stepCount, summary: latestSummary };
}

function extractGeminiText(content: unknown): string | null {
  if (typeof content === 'string') return content.trim() || null;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const p of content) {
    if (typeof p === 'string' && p.trim()) parts.push(p.trim());
    else if (p && typeof p === 'object' && typeof (p as any).text === 'string' && (p as any).text.trim()) parts.push((p as any).text.trim());
  }
  return parts.join(' ').trim() || null;
}

/** Pure classifier for a Gemini CLI session file (`.jsonl` delta-log or legacy `.json`). */
export function classifyGeminiSession(
  text: string,
  isJsonl: boolean,
  mtimeMs: number,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
  proc: TurnProcess = {},
): {
  sessionId: string | null;
  kind: string | null;
  title: string | null;
  updatedAt: number;
  state: SessionState;
  reason: string;
  unread: boolean;
  stepCount: number;
  summary: string | null;
} | null {
  let sessionId: string | null = null;
  let kind: string | null = null;
  let summaryTitle: string | null = null;
  let lastUpdated: number | null = null;
  let messages: any[] = [];

  if (!isJsonl) {
    const j = safeJson(text);
    if (!j || (!str(j.sessionId) && !Array.isArray(j.messages))) return null;
    sessionId = str(j.sessionId);
    kind = str(j.kind);
    summaryTitle = str(j.summary);
    lastUpdated = parseTimeMs(j.lastUpdated);
    if (Array.isArray(j.messages)) messages = j.messages;
  } else {
    let valid = false;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim().startsWith('{')) continue;
      const rec = safeJson(line);
      if (!rec) continue;
      if (typeof rec.sessionId === 'string' || typeof rec.projectHash === 'string' || typeof rec.startTime === 'string') {
        valid = true;
        sessionId = str(rec.sessionId) ?? sessionId;
        kind = str(rec.kind) ?? kind;
        summaryTitle = str(rec.summary) ?? summaryTitle;
        lastUpdated = parseTimeMs(rec.lastUpdated) ?? lastUpdated;
        if (Array.isArray(rec.messages)) messages = [...rec.messages];
      } else if (rec.$set && typeof rec.$set === 'object') {
        valid = true;
        if (Array.isArray(rec.$set.messages)) messages = [...rec.$set.messages];
        if (rec.$set.lastUpdated !== undefined) lastUpdated = parseTimeMs(rec.$set.lastUpdated) ?? lastUpdated;
        if (rec.$set.summary !== undefined) summaryTitle = str(rec.$set.summary) ?? summaryTitle;
        if (rec.$set.kind !== undefined) kind = str(rec.$set.kind) ?? kind;
      } else if (typeof rec.$rewindTo === 'string') {
        valid = true;
        const idx = messages.findIndex(m => str(m?.id) === rec.$rewindTo);
        if (idx >= 0) messages = messages.slice(0, idx);
      } else if (typeof rec.type === 'string' && ('content' in rec || 'toolCalls' in rec || 'timestamp' in rec)) {
        valid = true;
        const id = str(rec.id);
        const idx = id ? messages.findIndex(m => str(m?.id) === id) : -1;
        if (idx >= 0) messages[idx] = rec;
        else messages.push(rec);
        const mt = parseTimeMs(rec.timestamp);
        if (mt && (!lastUpdated || mt > lastUpdated)) lastUpdated = mt;
      }
    }
    if (!valid) return null;
  }

  let firstPrompt: string | null = null;
  let lastType = '';
  let latestSummary: string | null = null;
  let awaitingApproval = false;
  let executingTool = false;
  let stepCount = 0;

  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const t = str(m.type) ?? '';
    if (t === 'user') {
      lastType = 'user';
      awaitingApproval = false;
      executingTool = false;
      const prompt = extractGeminiText(m.displayContent ?? m.content);
      if (!firstPrompt && prompt) firstPrompt = prompt;
    } else if (t === 'gemini') {
      stepCount++;
      lastType = 'gemini';
      awaitingApproval = false;
      executingTool = false;
      if (Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          stepCount++;
          const st = String(tc?.status ?? '').toLowerCase();
          if (st === 'awaiting_approval') awaitingApproval = true;
          else if (st === 'executing' || st === 'validating' || st === 'scheduled') executingTool = true;
          const tn = str(tc?.displayName) ?? str(tc?.name);
          if (tn) latestSummary = cleanText(tn, 60);
        }
      }
      const reply = extractGeminiText(m.content);
      if (reply) latestSummary = cleanText(reply, 88);
    }
  }

  if (!lastType) return null;
  const updatedAt = Math.max(mtimeMs, lastUpdated ?? 0);
  const ageMs = Math.max(0, now - updatedAt);
  const title = cleanText(summaryTitle ?? firstPrompt, 96);

  if (awaitingApproval && ageMs < RECENT_MS) {
    return { sessionId, kind, title, updatedAt, state: 'waiting', reason: 'Waiting for tool approval', unread: true, stepCount, summary: latestSummary };
  }
  if (hasLiveProcess && (executingTool || lastType === 'user')) {
    if (ageMs <= RUNNING_MS) {
      return { sessionId, kind, title, updatedAt, state: 'running', reason: executingTool ? 'Running Gemini tool' : 'Generating response', unread: false, stepCount, summary: latestSummary };
    }
    if (ageMs <= stallMaxAgeMs(stallMinutes)) {
      const call = executingTool ? { name: 'tool', at: updatedAt } : null;
      return { sessionId, kind, title, updatedAt, ...quietTurn(call, ageMs, stallMinutes * 60_000, now, proc.commands), stepCount, summary: latestSummary };
    }
  }
  if (ageMs <= RUNNING_MS) {
    return { sessionId, kind, title, updatedAt, state: 'running', reason: 'Recently active', unread: false, stepCount, summary: latestSummary };
  }
  if (lastType === 'gemini' && ageMs <= DONE_MS) {
    return { sessionId, kind, title, updatedAt, state: 'done', reason: 'Completed turn — ready to review', unread: true, stepCount, summary: latestSummary };
  }
  return { sessionId, kind, title, updatedAt, state: 'idle', reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`, unread: false, stepCount, summary: latestSummary };
}

export interface OpenCodeSessionRow {
  id: string;
  parent_id?: string | null;
  title?: string | null;
  slug?: string | null;
  directory?: string | null;
  worktree?: string | null;
  project_name?: string | null;
  time_updated?: number | string | null;
  time_created?: number | string | null;
  msg_count?: number | null;
  last_role?: string | null;
  last_completed?: number | string | null;
  has_running_tool?: number | boolean | null;
}

/** Pure classifier turning one OpenCode SQLite session row into an AgentSession. */
export function classifyOpenCodeRow(
  row: OpenCodeSessionRow,
  now: number,
  hasLiveProcess: boolean,
  stallMinutes: number,
  pid: number | null,
  sourcePath: string,
  proc: TurnProcess = {},
): AgentSession | null {
  const id = str(row.id);
  if (!id) return null;
  const updatedAt = parseTimeMs(row.time_updated) ?? parseTimeMs(row.time_created) ?? 0;
  if (!updatedAt || now - updatedAt > RECENT_MS) return null;

  const ageMs = Math.max(0, now - updatedAt);
  const runningTool = row.has_running_tool === 1 || row.has_running_tool === true;
  const lastRole = str(row.last_role)?.toLowerCase() ?? '';
  const hasCompleted = parseTimeMs(row.last_completed) !== null;

  let state: SessionState;
  let reason: string;
  let unread = false;

  if (runningTool || (lastRole === 'user' && ageMs <= RUNNING_MS) || (lastRole === 'assistant' && !hasCompleted && ageMs <= RUNNING_MS)) {
    if (ageMs <= RUNNING_MS) {
      state = 'running';
      reason = runningTool ? 'Running OpenCode tool' : 'Generating response';
    } else if (hasLiveProcess && ageMs <= stallMaxAgeMs(stallMinutes)) {
      ({ state, reason, unread } = quietTurn({ name: 'tool', at: updatedAt }, ageMs, stallMinutes * 60_000, now, proc.commands));
    } else {
      state = 'idle';
      reason = `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`;
    }
  } else if (ageMs <= RUNNING_MS) {
    state = 'running';
    reason = 'Recently active';
  } else if (ageMs <= DONE_MS) {
    state = 'done';
    reason = 'Completed turn — ready to review';
    unread = true;
  } else {
    state = 'idle';
    reason = `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`;
  }

  const cwd = (str(row.directory) && row.directory !== '/' ? str(row.directory) : null)
    ?? (str(row.worktree) && row.worktree !== '/' ? str(row.worktree) : null);
  const project = str(row.project_name) ?? (cwd ? path.basename(cwd) : null);
  const parentRaw = str(row.parent_id);
  const stepCount = typeof row.msg_count === 'number' && row.msg_count > 0 ? Math.round(row.msg_count) : null;

  return {
    id: `opencode:${id}`,
    family: 'opencode',
    appLabel: 'OpenCode',
    appName: 'Terminal',
    title: cleanTitle(row.title || row.slug, project || id.slice(0, 14)),
    project,
    cwd,
    state,
    stateReason: reason,
    updatedAt: Math.round(updatedAt),
    idleMinutes: Math.max(0, Math.round(ageMs / 60_000)),
    sourcePath,
    pid,
    unread,
    parentId: parentRaw ? `opencode:${parentRaw}` : null,
    stepCount,
    summary: null,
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

// ------------------------------------------------------------------ Claude Desktop Code-tab Metadata

interface ClaudeDesktopCodeRecord {
  appId: string | null;
  cliId: string | null;
  file: string;
  title: string | null;
  cwd: string | null;
  parentRef: string | null;
  interruptedAwaitingPerson: boolean;
  isArchived: boolean;
  summary: string | null;
  lastActivityAt: number | null;
}

interface ClaudeDesktopCodeIndex {
  byCli: Map<string, ClaudeDesktopCodeRecord>;
  byApp: Map<string, ClaudeDesktopCodeRecord>;
  all: ClaudeDesktopCodeRecord[];
}

async function loadClaudeDesktopCodeIndex(home: string): Promise<ClaudeDesktopCodeIndex> {
  const byCli = new Map<string, ClaudeDesktopCodeRecord>();
  const byApp = new Map<string, ClaudeDesktopCodeRecord>();
  const all: ClaudeDesktopCodeRecord[] = [];
  const acctDirs = await listClaudeDesktopAccountDirs(home, 'claude-code-sessions');

  for (const acct of acctDirs) {
    const entries = await readdir(acct.dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.json') || e.name === 'scheduled-tasks.json') continue;
      const full = path.join(acct.dir, e.name);
      const st = await stat(full).catch(() => null);
      if (!st || st.size === 0 || st.size > 1024 * 1024) continue;
      const raw = await readFile(full, 'utf8').catch(() => '');
      const rec = raw ? safeJson(raw) : null;
      if (!rec) continue;

      const sid = str(rec.sessionId);
      const cli = str(rec.cliSessionId);
      const appId = sid && (cli || sid.startsWith('local_')) ? sid : null;
      const cliId = cli ?? (sid && !sid.startsWith('local_') ? sid : null);
      if (!appId && !cliId) continue;

      const detached = rec.lineageDetached === true;
      const sf = rec.spawnedFrom && typeof rec.spawnedFrom === 'object' ? rec.spawnedFrom : null;
      const parentRef = detached
        ? null
        : (str(rec.dispatchParentId) ?? str(rec.parentSessionId) ?? str(sf?.sessionId) ?? str(rec.forkedFromSessionId));

      const item: ClaudeDesktopCodeRecord = {
        appId,
        cliId,
        file: full,
        title: str(rec.title),
        cwd: str(rec.cwd),
        parentRef,
        interruptedAwaitingPerson: rec.interruptedAwaitingPerson === true,
        isArchived: rec.isArchived === true,
        summary: cleanText(typeof rec.postTurnSummary === 'string' ? rec.postTurnSummary : rec.postTurnSummary?.summary, 88),
        lastActivityAt: parseTimeMs(rec.lastActivityAt ?? rec.updatedAt),
      };
      all.push(item);
      if (cliId && !byCli.has(cliId)) byCli.set(cliId, item);
      if (appId && !byApp.has(appId)) byApp.set(appId, item);
    }
  }
  return { byCli, byApp, all };
}

// ------------------------------------------------------------------ Claude Cowork + Threads Scanner

interface RawCoworkMeta {
  sessionId: string;
  stem: string;
  file: string;
  acctDir: string;
  title: string | null;
  initialMessage: string | null;
  cwd: string | null;
  spaceId: string | null;
  spaceName: string | null;
  cliSessionId: string | null;
  explicitTranscript: string | null;
  parentRef: string | null;
  sessionType: string | null;
  isArchived: boolean;
  metaActiveAt: number;
  auditFile: string | null;
  auditMtimeMs: number;
  cliFile: string | null;
  cliMtimeMs: number;
  cliSubagentsDir: string | null;
  updatedAt: number;
}

async function scanClaudeCoworkSessions(
  home: string,
  now: number,
  stallMinutes: number,
  groups: AgentProcessGroup[],
): Promise<{ sessions: AgentSession[]; coworkIds: Set<string> }> {
  const acctDirs = await listClaudeDesktopAccountDirs(home, 'local-agent-mode-sessions');
  if (!acctDirs.length) return { sessions: [], coworkIds: new Set() };

  const allMetas = new Map<string, RawCoworkMeta>();

  for (const acct of acctDirs) {
    const spaces = await loadCoworkSpacesMap(acct.dir);

    // Claude Desktop 19.x stores local Cowork records in both `<acct>/` and `<acct>/agent/`.
    for (const recDir of coworkRecordDirs(acct.dir)) {
      const entries = await readdir(recDir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isFile() || !e.name.startsWith('local_') || !e.name.endsWith('.json')) continue;
        const full = path.join(recDir, e.name);
        const st = await stat(full).catch(() => null);
        if (!st || st.size === 0 || st.size > 16 * 1024 * 1024) continue;
        const raw = await readFile(full, 'utf8').catch(() => '');
        const rec = raw ? safeJson(raw) : null;
        if (!rec) continue;

        const stem = e.name.slice(0, -'.json'.length);
        const sessionId = str(rec.sessionId) ?? str(rec.session_id) ?? str(rec.id) ?? stem;
        const sessionType = str(rec.sessionType)?.toLowerCase() ?? str(rec.session_type)?.toLowerCase() ?? null;
        const cliSessionId = str(rec.cliSessionId) ?? str(rec.cli_session_id);
        const explicitTranscript = str(rec.transcriptPath) ?? str(rec.transcript_path);
        const transcripts = await resolveCoworkTranscripts(recDir, stem, cliSessionId, explicitTranscript, acct.dir);

        // Skip plain Claude Chat / main_chat sessions that have no local Cowork transcript or parent thread link.
        const detached = rec.lineageDetached === true;
        const sf = rec.spawnedFrom && typeof rec.spawnedFrom === 'object' ? rec.spawnedFrom : null;
        const parentRef = detached
          ? null
          : (str(rec.parentSessionId) ?? str(rec.parent_session_id) ?? str(rec.dispatchParentId) ?? str(sf?.sessionId) ?? str(rec.forkedFromSessionId));

        if ((sessionType === 'chat' || sessionType === 'main_chat') && !transcripts.auditFile && !transcripts.cliFile && !parentRef) continue;

        const [auditStat, cliStat] = await Promise.all([
          transcripts.auditFile ? stat(transcripts.auditFile).catch(() => null) : Promise.resolve(null),
          transcripts.cliFile ? stat(transcripts.cliFile).catch(() => null) : Promise.resolve(null),
        ]);

        const metaActiveAt = parseTimeMs(rec.lastActivityAt ?? rec.updatedAt ?? rec.updated_at ?? rec.createdAt) ?? st.mtimeMs;
        const auditMtimeMs = auditStat?.mtimeMs ?? 0;
        const cliMtimeMs = cliStat?.mtimeMs ?? 0;
        const updatedAt = Math.max(metaActiveAt, auditMtimeMs, cliMtimeMs);

        const isArchived = rec.isArchived === true;
        if (isArchived && now - Math.max(auditMtimeMs, cliMtimeMs) > RUNNING_MS) continue;

        const spaceId = str(rec.spaceId) ?? str(rec.space_id) ?? str(rec.projectId) ?? str(rec.project_id);
        const space = spaceId ? spaces.get(spaceId) : undefined;
        const folders = Array.isArray(rec.userSelectedFolders)
          ? rec.userSelectedFolders.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
          : [];
        const cwd = str(rec.workspacePath) ?? str(rec.cwd) ?? folders[0] ?? space?.folder ?? null;

        const meta: RawCoworkMeta = {
          sessionId,
          stem,
          file: full,
          acctDir: recDir,
          title: str(rec.title) ?? str(rec.name),
          initialMessage: str(rec.initialMessage) ?? str(rec.initial_message) ?? str(rec.firstPrompt),
          cwd,
          spaceId,
          spaceName: space?.name ?? null,
          cliSessionId,
          explicitTranscript,
          parentRef,
          sessionType,
          isArchived,
          metaActiveAt,
          auditFile: transcripts.auditFile,
          auditMtimeMs,
          cliFile: transcripts.cliFile,
          cliMtimeMs,
          cliSubagentsDir: transcripts.cliSubagentsDir,
          updatedAt,
        };

        const prev = allMetas.get(sessionId);
        if (!prev || meta.updatedAt > prev.updatedAt) {
          allMetas.set(sessionId, meta);
        }
      }
    }
  }

  // Keep all sessions active within 24h PLUS any parent Cowork session referenced by an active child thread
  // (e.g. a Pinned Cowork task whose child Thread started running today).
  const activeIds = new Set<string>();
  for (const m of allMetas.values()) {
    if (now - m.updatedAt <= RECENT_MS) activeIds.add(m.sessionId);
  }
  for (const id of [...activeIds]) {
    let cur = allMetas.get(id)?.parentRef ?? null;
    let hops = 0;
    while (cur && hops < 8) {
      if (allMetas.has(cur)) activeIds.add(cur);
      cur = allMetas.get(cur)?.parentRef ?? null;
      hops++;
    }
  }

  const candidates = [...activeIds]
    .map(id => allMetas.get(id)!)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 32);

  const sessions: AgentSession[] = [];
  const coworkIds = new Set<string>(candidates.map(c => c.sessionId));

  for (const c of candidates) {
    // Prefer audit.jsonl when present and not significantly older than cliFile, since audit.jsonl
    // carries explicit permission_request, status:requesting, tool_progress, result, and task_* events.
    const useAudit = Boolean(c.auditFile && (!c.cliFile || c.auditMtimeMs + 5000 >= c.cliMtimeMs));
    const primaryFile = useAudit ? c.auditFile : (c.cliFile ?? c.auditFile);

    const [{ tail: primaryTail, activeMs: lastTurnMs }, auditTail] = await Promise.all([
      primaryFile ? readTurnTail(primaryFile, useAudit ? c.auditMtimeMs : c.cliMtimeMs, tellsClaudeTurn) : { tail: '', activeMs: 0 },
      c.auditFile && c.auditFile !== primaryFile ? readTail(c.auditFile) : Promise.resolve(''),
    ]);
    const activeMs = Math.max(lastTurnMs, c.metaActiveAt);
    const effectiveAuditTail = primaryFile === c.auditFile ? primaryTail : auditTail;

    const subagents = await recentSubagents(c.cliSubagentsDir, now);
    // Cowork runs inside the desktop app, never in a command-line Claude of the same folder, and its commands in a VM.
    const proc = { ...appLiveness(groups, 'claude', null, activeMs, now), commands: null, helperWriteMs: subagents[0]?.mtimeMs };
    const info = primaryTail
      ? classifyClaudeTail(primaryTail, activeMs, now, proc.live, stallMinutes, proc)
      : {
          title: null,
          storedTitle: null,
          cwd: c.cwd,
          state: (now - c.updatedAt <= RUNNING_MS ? 'running' : now - c.updatedAt <= DONE_MS ? 'done' : 'idle') as SessionState,
          reason: now - c.updatedAt <= RUNNING_MS ? 'Recently active' : `Last active ${Math.max(1, Math.round((now - c.updatedAt) / 60_000))}m ago`,
          unread: now - c.updatedAt <= DONE_MS && now - c.updatedAt > RUNNING_MS,
          stepCount: 0,
          summary: null,
          awaitsAgent: false,
        };

    const resolvedCwd = c.cwd ?? info.cwd;
    const project = c.spaceName ?? (resolvedCwd ? path.basename(resolvedCwd) : null);
    const sessionKey = `cowork:${c.sessionId}`;
    const parentId = c.parentRef && coworkIds.has(c.parentRef) ? `cowork:${c.parentRef}` : null;
    const title = cleanTitle(c.title ?? info.storedTitle ?? c.initialMessage ?? info.title, project || c.sessionId.slice(0, 14));

    sessions.push({
      id: sessionKey,
      family: 'claude',
      appLabel: 'Claude Cowork',
      appName: 'Claude',
      title,
      project,
      cwd: resolvedCwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(activeMs),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - activeMs) / 60_000)),
      sourcePath: primaryFile ?? c.file,
      pid: proc.pid,
      unread: info.unread,
      parentId,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });

    // Discover Cowork subagents under `<sessionDir>/.claude/projects/<dir>/<cliSessionId>/subagents/`.
    const seenToolUseIds = new Set<string>();
    for (const sc of subagents.slice(0, 8)) {
      const [{ tail: subTail, activeMs: subMs }, meta] = await Promise.all([
        readTurnTail(sc.file, sc.mtimeMs, tellsClaudeTurn, 24 * 1024),
        readSubagentMeta(sc.file),
      ]);
      if (meta?.toolUseId) seenToolUseIds.add(meta.toolUseId);
      const subAge = Math.max(0, now - subMs);
      const subLive = proc.live && subagentMayRun(info, subAge, stallMinutes);
      const subInfo = classifyClaudeTail(subTail, subMs, now, subLive, stallMinutes, { commands: null });
      const subId = path.basename(sc.file, '.jsonl');
      const subTitle = cleanTitle(await subagentTitle(sc.file, meta) ?? subInfo.summary, subId);
      const subSummary = subInfo.summary && cleanTitle(subInfo.summary, '') !== subTitle ? subInfo.summary : null;
      sessions.push({
        id: `${sessionKey}:sub:${subId}`,
        family: 'claude',
        appLabel: 'Claude Cowork',
        appName: 'Claude',
        title: subTitle,
        project,
        cwd: subInfo.cwd ?? resolvedCwd,
        state: subInfo.state,
        stateReason: subInfo.reason,
        updatedAt: Math.round(subMs),
        idleMinutes: Math.max(0, Math.round(subAge / 60_000)),
        sourcePath: sc.file,
        pid: proc.pid,
        unread: subInfo.unread,
        parentId: sessionKey,
        stepCount: subInfo.stepCount > 0 ? subInfo.stepCount : null,
        summary: subSummary,
      });
    }

    // Surface in-flight / recent Cowork background tasks from `audit.jsonl` not already covered by a subagent JSONL.
    if (effectiveAuditTail) {
      const tasks = extractClaudeAuditTasks(effectiveAuditTail, activeMs);
      for (const task of tasks) {
        if (task.toolUseId && seenToolUseIds.has(task.toolUseId)) continue;
        const ageMs = Math.max(0, now - task.updatedAt);
        if (ageMs > RECENT_MS) continue;
        let tState: SessionState;
        let tReason: string;
        let tUnread = false;
        if (task.status === 'running') {
          // A thread reports only now and then: while its session's log still moves, silence is not a hang.
          const quietMs = Math.min(ageMs, Math.max(0, now - activeMs));
          if (ageMs <= RUNNING_MS || (proc.live && quietMs < Math.min(stallMinutes * 60_000, stallMaxAgeMs(stallMinutes)))) {
            tState = 'running';
            tReason = task.lastToolName ? `Running (${task.lastToolName})` : 'Running Cowork thread';
          } else {
            tState = 'idle';
            tReason = `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`;
          }
        } else if (ageMs <= DONE_MS) {
          tState = 'done';
          tReason = task.status === 'failed' ? 'Thread failed' : 'Thread completed';
          tUnread = true;
        } else {
          tState = 'idle';
          tReason = `Finished ${Math.max(1, Math.round(ageMs / 60_000))}m ago`;
        }
        sessions.push({
          id: `${sessionKey}:task:${task.taskId}`,
          family: 'claude',
          appLabel: 'Claude Cowork',
          appName: 'Claude',
          title: cleanTitle(task.description, task.taskId),
          project,
          cwd: resolvedCwd,
          state: tState,
          stateReason: tReason,
          updatedAt: Math.round(task.updatedAt),
          idleMinutes: Math.max(0, Math.round(ageMs / 60_000)),
          sourcePath: c.auditFile ?? c.file,
          pid: proc.pid,
          unread: tUnread,
          parentId: sessionKey,
          stepCount: null,
          summary: task.summary ?? task.lastToolName,
        });
      }
    }
  }

  return { sessions, coworkIds };
}

// ------------------------------------------------------------------ Claude Code Scanner

async function scanClaudeCodeSessions(
  home: string,
  now: number,
  stallMinutes: number,
  groups: AgentProcessGroup[],
  codeMeta: ClaudeDesktopCodeIndex,
  coworkIds: Set<string>,
): Promise<AgentSession[]> {
  const configDirs = await discoverClaudeConfigDirs(home);
  const candidates: { file: string; mtimeMs: number; dirName: string; subDir: string }[] = [];

  for (const cfgDir of configDirs) {
    const root = path.join(cfgDir, 'projects');
    const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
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
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const liveIndex = await loadClaudeLiveIndex(configDirs, groups, now);
  const picked = await readActive(candidates.slice(0, 24), tellsClaudeTurn, now);
  const scannedCliIds = new Set(picked.map(c => path.basename(c.file, '.jsonl')));
  const sessions: AgentSession[] = [];

  for (const c of picked) {
    const { tail, activeMs } = c;
    const id = path.basename(c.file, '.jsonl');
    const dm = codeMeta.byCli.get(id);
    const subagents = await recentSubagents(path.join(c.subDir, id, 'subagents'), now);
    const proc = claudeCodeLiveness(liveIndex, groups, id, tailCwd(tail) ?? dm?.cwd ?? null, activeMs, now);
    const info = classifyClaudeTail(tail, activeMs, now, proc.live, stallMinutes, { ...proc, helperWriteMs: subagents[0]?.mtimeMs });

    // A session without a name of its own is listed by its opening prompt, not by whatever was said last.
    const opening = dm?.title || info.storedTitle ? null : await readOpening(c.file, claudeOpening);
    const cwd = info.cwd ?? dm?.cwd ?? opening?.cwd ?? null;
    const sessionId = `claude:${id}`;
    const project = cwd ? path.basename(cwd) : c.dirName.replace(/^-/, '').split('-').slice(-2).join('/');

    // Resolve Claude Desktop lineage (dispatched from Cowork, or forked / side-session from another Code session).
    let parentId: string | null = null;
    if (dm?.parentRef) {
      if (coworkIds.has(dm.parentRef)) {
        parentId = `cowork:${dm.parentRef}`;
      } else {
        const parentRec = codeMeta.byApp.get(dm.parentRef) ?? codeMeta.byCli.get(dm.parentRef);
        const parentCli = parentRec?.cliId ?? dm.parentRef;
        if (parentCli && parentCli !== id && scannedCliIds.has(parentCli)) {
          parentId = `claude:${parentCli}`;
        }
      }
    }

    let state = info.state;
    let reason = info.reason;
    let unread = info.unread;
    if (dm?.interruptedAwaitingPerson && state !== 'running' && now - activeMs <= DONE_MS) {
      state = 'waiting';
      reason = 'Interrupted — awaiting your input';
      unread = true;
    }

    sessions.push({
      id: sessionId,
      family: 'claude',
      appLabel: 'Claude',
      appName: 'Claude',
      title: cleanTitle(dm?.title ?? info.storedTitle ?? opening?.title ?? info.title, project || id.slice(0, 12)),
      project,
      cwd,
      state,
      stateReason: reason,
      updatedAt: Math.round(activeMs),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - activeMs) / 60_000)),
      sourcePath: c.file,
      pid: proc.pid,
      unread,
      parentId,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });

    // Child subagent transcripts under `<sessionId>/subagents/*.jsonl` (+ sibling `.meta.json`).
    for (const sc of subagents.slice(0, 8)) {
      const [{ tail: subTail, activeMs: subMs }, meta] = await Promise.all([
        readTurnTail(sc.file, sc.mtimeMs, tellsClaudeTurn, 24 * 1024),
        readSubagentMeta(sc.file),
      ]);
      const subAge = Math.max(0, now - subMs);
      const subLive = proc.live && subagentMayRun(info, subAge, stallMinutes);
      const subInfo = classifyClaudeTail(subTail, subMs, now, subLive, stallMinutes, { commands: proc.commands });
      const subId = path.basename(sc.file, '.jsonl');
      const subTitle = cleanTitle(await subagentTitle(sc.file, meta) ?? subInfo.summary, subId);
      const subSummary = subInfo.summary && cleanTitle(subInfo.summary, '') !== subTitle ? subInfo.summary : null;
      sessions.push({
        id: `claude:${id}:${subId}`,
        family: 'claude',
        appLabel: 'Claude',
        appName: 'Claude',
        title: subTitle,
        project,
        cwd: subInfo.cwd ?? cwd,
        state: subInfo.state,
        stateReason: subInfo.reason,
        updatedAt: Math.round(subMs),
        idleMinutes: Math.max(0, Math.round(subAge / 60_000)),
        sourcePath: sc.file,
        pid: proc.pid,
        unread: subInfo.unread,
        parentId: sessionId,
        stepCount: subInfo.stepCount > 0 ? subInfo.stepCount : null,
        summary: subSummary,
      });
    }
  }

  // Also surface recent Claude Desktop Code-tab records that have no local ~/.claude/projects/*.jsonl
  // (e.g. remote / cloud-environment / bridge sessions tracked in claude-code-sessions/).
  const seenRemoteIds = new Set<string>();
  for (const dm of codeMeta.all) {
    if (dm.isArchived || !dm.lastActivityAt || now - dm.lastActivityAt > RECENT_MS) continue;
    if (dm.cliId && scannedCliIds.has(dm.cliId)) continue;
    const keyId = dm.cliId ?? dm.appId;
    if (!keyId || seenRemoteIds.has(keyId)) continue;
    seenRemoteIds.add(keyId);

    const ageMs = Math.max(0, now - dm.lastActivityAt);
    let state: SessionState = ageMs <= RUNNING_MS ? 'running' : ageMs <= DONE_MS ? 'done' : 'idle';
    let reason = state === 'running' ? 'Recently active' : state === 'done' ? 'Recently updated' : `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`;
    let unread = state === 'done';
    if (dm.interruptedAwaitingPerson && state !== 'running' && ageMs <= DONE_MS) {
      state = 'waiting';
      reason = 'Interrupted — awaiting your input';
      unread = true;
    }

    let parentId: string | null = null;
    if (dm.parentRef) {
      if (coworkIds.has(dm.parentRef)) {
        parentId = `cowork:${dm.parentRef}`;
      } else {
        const parentRec = codeMeta.byApp.get(dm.parentRef) ?? codeMeta.byCli.get(dm.parentRef);
        const parentCli = parentRec?.cliId ?? dm.parentRef;
        if (parentCli && parentCli !== keyId && scannedCliIds.has(parentCli)) parentId = `claude:${parentCli}`;
      }
    }

    const project = dm.cwd ? path.basename(dm.cwd) : null;
    sessions.push({
      id: `claude:${keyId}`,
      family: 'claude',
      appLabel: 'Claude',
      appName: 'Claude',
      title: cleanTitle(dm.title, project || keyId.slice(0, 14)),
      project,
      cwd: dm.cwd,
      state,
      stateReason: reason,
      updatedAt: Math.round(dm.lastActivityAt),
      idleMinutes: Math.max(0, Math.round(ageMs / 60_000)),
      sourcePath: dm.file,
      pid: matchPid('claude', dm.cwd, groups),
      unread,
      parentId,
      stepCount: null,
      summary: dm.summary,
    });
  }
  return sessions;
}

// ------------------------------------------------------------------ Antigravity Scanner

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

// ------------------------------------------------------------------ Codex Scanner (+ state_<n>.sqlite titles & spawn tree)

interface CodexThreadMeta {
  threadId: string;
  name: string | null;
  title: string | null;
  cwd: string | null;
  parentThreadId: string | null;
}

/** The names Codex shows, as versions without a `threads.name` column kept them. */
async function loadCodexIndexNames(codexDir: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const raw = await readFile(path.join(codexDir, 'session_index.jsonl'), 'utf8').catch(() => '');
  for (const line of raw.split(/\r?\n/)) {
    const rec = line ? safeJson(line) : null;
    const id = str(rec?.id);
    const name = str(rec?.thread_name);
    if (id && name) names.set(id, name);
  }
  return names;
}

/** What Codex's own records say about the threads of these rollout logs, by log file. */
async function loadCodexThreads(home: string, files: string[]): Promise<Map<string, CodexThreadMeta>> {
  const found = new Map<string, CodexThreadMeta>();
  const codexDir = path.join(home, '.codex');
  const db = (await readdir(codexDir).catch(() => []))
    .map(name => ({ name, n: Number(/^state_(\d+)\.sqlite$/.exec(name)?.[1] ?? NaN) }))
    .filter(d => d.n >= 0)
    .sort((a, b) => b.n - a.n)[0]?.name;

  const threadOf = (file: string) => /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(path.basename(file, '.jsonl'))?.[1] ?? null;
  const list = (values: (string | null)[]) => values.filter(v => v !== null).map(v => `'${v.replaceAll("'", "''")}'`).join(', ');
  const read = async (columns: string) => (db
    ? runSqliteJson(path.join(codexDir, db), `SELECT id, substr(title, 1, 400) AS title, cwd, rollout_path${columns} FROM threads
        WHERE id IN (${list(files.map(threadOf))}) OR rollout_path IN (${list(files)});`)
    : []);
  let rows = await read(', name, agent_nickname');
  const named = rows.length > 0;
  if (!named) rows = await read(''); // older versions have neither column
  const [names, edges] = await Promise.all([
    named ? new Map<string, string>() : loadCodexIndexNames(codexDir),
    rows.length ? runSqliteJson(path.join(codexDir, db!), 'SELECT parent_thread_id, child_thread_id FROM thread_spawn_edges;') : [],
  ]);
  const parentByChild = new Map(edges.map(e => [str(e.child_thread_id), str(e.parent_thread_id)]));

  for (const file of files) {
    const row = rows.find(r => r.id === threadOf(file) || r.rollout_path === file);
    const threadId = str(row?.id) ?? threadOf(file);
    if (!threadId || (!row && !names.has(threadId))) continue;
    found.set(file, {
      threadId,
      name: str(row?.name) ?? names.get(threadId) ?? null,
      title: str(row?.title) ?? str(row?.agent_nickname),
      cwd: str(row?.cwd),
      parentThreadId: parentByChild.get(threadId) ?? null,
    });
  }
  return found;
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
  const picked = await readActive(candidates.slice(0, 20), tellsCodexTurn, now);
  if (!picked.length) return [];
  const threads = await loadCodexThreads(home, picked.map(c => c.file));

  // Threads by id, so sub-agent threads can nest under their parent, which itself stays silent while they work.
  const sessionIdByThreadId = new Map<string, string>();
  const childWriteMs = new Map<string, number>();
  for (const c of picked) {
    const meta = threads.get(c.file);
    if (!meta) continue;
    sessionIdByThreadId.set(meta.threadId, `codex:${path.basename(c.file, '.jsonl')}`);
    const parent = meta.parentThreadId;
    if (parent) childWriteMs.set(parent, Math.max(childWriteMs.get(parent) ?? 0, c.activeMs));
  }

  const sessions: AgentSession[] = [];
  for (const c of picked) {
    const meta = threads.get(c.file);
    const known = meta?.name ?? meta?.title;
    const { tail, activeMs } = c;
    const opening = known ? null : await readOpening(c.file, codexOpening);
    const cwd = meta?.cwd ?? opening?.cwd ?? tailCwd(tail);
    const proc = appLiveness(groups, 'codex', cwd, activeMs, now);
    const info = classifyCodexTail(tail, activeMs, now, proc.live, stallMinutes, {
      ...proc,
      helperWriteMs: meta ? childWriteMs.get(meta.threadId) : undefined,
    });
    const id = path.basename(c.file, '.jsonl');
    const project = cwd ? path.basename(cwd) : null;
    const parentId = meta?.parentThreadId ? (sessionIdByThreadId.get(meta.parentThreadId) ?? null) : null;
    sessions.push({
      id: `codex:${id}`,
      family: 'codex',
      appLabel: 'Codex',
      appName: 'Codex',
      title: cleanTitle(known ?? opening?.title ?? info.title, project || id.slice(0, 24)),
      project,
      cwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(activeMs),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - activeMs) / 60_000)),
      sourcePath: c.file,
      pid: proc.pid,
      unread: info.unread,
      parentId: parentId && parentId !== `codex:${id}` ? parentId : null,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });
  }
  return sessions;
}

// ------------------------------------------------------------------ DeepSeek Harness Scanner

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
  for (const c of candidates.slice(0, 14)) {
    const raw = safeJson(await readFile(c.file, 'utf8').catch(() => ''));
    if (!raw) continue;
    const rows = raw.rows && typeof raw.rows === 'object' ? raw.rows : {};
    const idt = raw.identity && typeof raw.identity === 'object' ? raw.identity : {};
    if (rows.sessionListMetadata?.val?.blank === true) continue;

    const id = str(raw.sessionId) ?? str(idt.id) ?? path.basename(c.file, '.json');
    const ts = parseTimeMs(
      rows.timeContext?.val?.lastMessageTime
      ?? rows.sessionListMetadata?.val?.lastPromptAt
      ?? raw.timeContext?.lastMessageTime
      ?? raw.sessionListMetadata?.lastPromptAt,
    ) ?? c.mtimeMs;
    if (now - ts > RECENT_MS) continue;

    const cwd = str(rows.workingDirectory?.val) ?? str(idt.cwd) ?? str(raw.cwd);
    const title = str(rows.title?.val)
      ?? str(rows.titleInput?.val?.first?.text)
      ?? str(raw.sessionListMetadata?.title)
      ?? str(raw.title)
      ?? str(raw.sessionListMetadata?.firstPrompt);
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
      stepCount: typeof rows.sessionStats?.val?.turns === 'number' ? rows.sessionStats.val.turns : null,
      summary: null,
    });
  }
  return sessions;
}

// ------------------------------------------------------------------ Cursor Scanner

function uriToPath(uri: string): string | null {
  const trimmed = uri.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('file://')) return path.isAbsolute(trimmed) ? trimmed : null;
  try { return fileURLToPath(trimmed); } catch {
    try { return decodeURIComponent(trimmed.slice('file://'.length)); } catch { return null; }
  }
}

function cursorSlugOf(folder: string): string {
  return folder.replace(/[\\/]+$/, '').replace(/^[\\/]+/, '').replace(/[^A-Za-z0-9_-]/g, '-').toLowerCase();
}

async function loadCursorMetadata(home: string): Promise<{
  folderBySlug: Map<string, string>;
  titleById: Map<string, string>;
  cwdById: Map<string, string>;
}> {
  const folderBySlug = new Map<string, string>();
  const titleById = new Map<string, string>();
  const cwdById = new Map<string, string>();

  // 1) workspaceStorage/*/workspace.json (+ optional composer.composerData titles)
  const wsBase = path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'workspaceStorage');
  const wsDirs = await readdir(wsBase, { withFileTypes: true }).catch(() => []);
  for (const d of wsDirs.slice(0, 80)) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    const wsJson = path.join(wsBase, d.name, 'workspace.json');
    const raw = await readFile(wsJson, 'utf8').catch(() => '');
    const j = raw ? safeJson(raw) : null;
    const folderUri = str(j?.folder) ?? str(j?.workspace);
    const folder = folderUri ? uriToPath(folderUri) : null;
    if (folder) {
      const cleanFolder = folderUri!.endsWith('.code-workspace') ? path.dirname(folder) : folder;
      folderBySlug.set(cursorSlugOf(cleanFolder), cleanFolder);
    }
  }

  // 2) ~/.cursor/acp-sessions/<uuid>/meta.json
  const acpBase = path.join(home, '.cursor', 'acp-sessions');
  for (const e of await readdir(acpBase, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const raw = await readFile(path.join(acpBase, e.name, 'meta.json'), 'utf8').catch(() => '');
    const j = raw ? safeJson(raw) : null;
    const cwd = str(j?.cwd);
    if (cwd) {
      cwdById.set(e.name, cwd);
      folderBySlug.set(cursorSlugOf(cwd), cwd);
    }
  }

  // 3) ~/.cursor/ai-tracking/ai-code-tracking.db -> conversation_summaries (titles only)
  const aiDb = path.join(home, '.cursor', 'ai-tracking', 'ai-code-tracking.db');
  if ((await stat(aiDb).catch(() => null))?.isFile()) {
    const rows = await runSqliteJson(
      aiDb,
      'SELECT conversationId, title FROM conversation_summaries ORDER BY updatedAt DESC LIMIT 120;',
    );
    for (const r of rows) {
      const cid = str(r.conversationId);
      const t = str(r.title);
      if (cid && t) titleById.set(cid, t);
    }
  }

  return { folderBySlug, titleById, cwdById };
}

async function scanCursorSessions(home: string, now: number, stallMinutes: number, groups: AgentProcessGroup[]): Promise<AgentSession[]> {
  const projectsRoot = path.join(home, '.cursor', 'projects');
  const projDirs = await readdir(projectsRoot, { withFileTypes: true }).catch(() => []);
  if (!projDirs.length) return [];

  const candidates: { id: string; file: string; mtimeMs: number; slug: string; subagentsDir: string | null }[] = [];
  for (const pd of projDirs) {
    if (!pd.isDirectory() || pd.name.startsWith('.')) continue;
    const transRoot = path.join(projectsRoot, pd.name, 'agent-transcripts');
    const entries = await readdir(transRoot, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) {
        const nested = path.join(transRoot, e.name, `${e.name}.jsonl`);
        const st = await stat(nested).catch(() => null);
        if (st?.isFile() && now - st.mtimeMs <= RECENT_MS) {
          candidates.push({
            id: e.name,
            file: nested,
            mtimeMs: st.mtimeMs,
            slug: pd.name,
            subagentsDir: path.join(transRoot, e.name, 'subagents'),
          });
        }
      } else if (e.isFile() && e.name.endsWith('.jsonl')) {
        const full = path.join(transRoot, e.name);
        const st = await stat(full).catch(() => null);
        if (st && now - st.mtimeMs <= RECENT_MS) {
          candidates.push({
            id: path.basename(e.name, '.jsonl'),
            file: full,
            mtimeMs: st.mtimeMs,
            slug: pd.name,
            subagentsDir: null,
          });
        }
      }
    }
  }

  if (!candidates.length) return [];
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const meta = await loadCursorMetadata(home);
  const sessions: AgentSession[] = [];

  for (const c of candidates.slice(0, 16)) {
    const tail = await readTail(c.file);
    const cwd = meta.cwdById.get(c.id) ?? meta.folderBySlug.get(c.slug.toLowerCase()) ?? null;
    const proc = appLiveness(groups, 'cursor', cwd, c.mtimeMs, now);
    const info = classifyCursorTail(tail, c.mtimeMs, now, proc.live, stallMinutes, proc);
    const project = cwd ? path.basename(cwd) : c.slug.split('-').slice(-2).join('-');
    const pid = matchPid('cursor', cwd, groups);
    const sessionId = `cursor:${c.id}`;
    let title = meta.titleById.get(c.id) ?? info.title;
    if (!title) {
      const head = await readHead(c.file);
      title = classifyCursorTail(head, c.mtimeMs, now, false, stallMinutes).title;
    }

    sessions.push({
      id: sessionId,
      family: 'cursor',
      appLabel: 'Cursor',
      appName: 'Cursor',
      title: cleanTitle(title, project || c.id.slice(0, 14)),
      project,
      cwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(c.mtimeMs),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - c.mtimeMs) / 60_000)),
      sourcePath: c.file,
      pid,
      unread: info.unread,
      parentId: null,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });

    if (c.subagentsDir) {
      const subFiles = await readdir(c.subagentsDir, { withFileTypes: true }).catch(() => []);
      for (const sf of subFiles) {
        if (!sf.isFile() || !sf.name.endsWith('.jsonl')) continue;
        const full = path.join(c.subagentsDir, sf.name);
        const st = await stat(full).catch(() => null);
        if (!st || now - st.mtimeMs > RECENT_MS) continue;
        const subTail = await readTail(full, 24 * 1024);
        const subAge = Math.max(0, now - st.mtimeMs);
        const subLive = proc.live && (info.state === 'running' || subAge <= RUNNING_MS);
        const subInfo = classifyCursorTail(subTail, st.mtimeMs, now, subLive, stallMinutes, proc);
        const subId = path.basename(sf.name, '.jsonl');
        sessions.push({
          id: `${sessionId}:${subId}`,
          family: 'cursor',
          appLabel: 'Cursor',
          appName: 'Cursor',
          title: cleanTitle(subInfo.title ?? subInfo.summary, subId.slice(0, 16)),
          project,
          cwd,
          state: subInfo.state,
          stateReason: subInfo.reason,
          updatedAt: Math.round(st.mtimeMs),
          idleMinutes: Math.max(0, Math.round(subAge / 60_000)),
          sourcePath: full,
          pid,
          unread: subInfo.unread,
          parentId: sessionId,
          stepCount: subInfo.stepCount > 0 ? subInfo.stepCount : null,
          summary: subInfo.summary,
        });
      }
    }
  }
  return sessions;
}

// ------------------------------------------------------------------ Gemini CLI Scanner

async function loadGeminiProjectMap(home: string): Promise<Map<string, string>> {
  const bySlug = new Map<string, string>();
  const projJson = path.join(home, '.gemini', 'projects.json');
  const raw = await readFile(projJson, 'utf8').catch(() => '');
  const j = raw ? safeJson(raw) : null;
  if (j?.projects && typeof j.projects === 'object') {
    for (const [absPath, slug] of Object.entries(j.projects)) {
      if (typeof slug === 'string' && slug.trim() && absPath.trim()) bySlug.set(slug.trim(), absPath.trim());
    }
  }
  return bySlug;
}

async function scanGeminiSessions(home: string, now: number, stallMinutes: number, groups: AgentProcessGroup[]): Promise<AgentSession[]> {
  // Strictly isolated to ~/.gemini/tmp/*/chats — never reads ~/.gemini/antigravity* or oauth_creds.json.
  const tmpRoot = path.join(home, '.gemini', 'tmp');
  const slugs = await readdir(tmpRoot, { withFileTypes: true }).catch(() => []);
  if (!slugs.length) return [];

  const projMap = await loadGeminiProjectMap(home);
  const candidates: { file: string; isJsonl: boolean; mtimeMs: number; slug: string; folder: string | null }[] = [];

  for (const s of slugs) {
    if (!s.isDirectory() || s.name.startsWith('.')) continue;
    const projDir = path.join(tmpRoot, s.name);
    const chatsDir = path.join(projDir, 'chats');
    const files = await readdir(chatsDir, { withFileTypes: true }).catch(() => []);
    if (!files.length) continue;

    let folder = projMap.get(s.name) ?? null;
    if (!folder) {
      const rootTxt = await readFile(path.join(projDir, '.project_root'), 'utf8').catch(() => '');
      if (rootTxt.trim()) folder = rootTxt.trim();
    }

    const byStem = new Map<string, { file: string; isJsonl: boolean; mtimeMs: number }>();
    for (const f of files) {
      if (!f.isFile() || f.name.startsWith('.') || (!f.name.endsWith('.jsonl') && !f.name.endsWith('.json'))) continue;
      const full = path.join(chatsDir, f.name);
      const st = await stat(full).catch(() => null);
      if (!st || st.size === 0 || st.size > 16 * 1024 * 1024 || now - st.mtimeMs > RECENT_MS) continue;
      const stem = f.name.replace(/\.(jsonl|json)$/, '');
      const isJsonl = f.name.endsWith('.jsonl');
      const prev = byStem.get(stem);
      if (!prev || (isJsonl && !prev.isJsonl)) byStem.set(stem, { file: full, isJsonl, mtimeMs: st.mtimeMs });
    }
    for (const item of byStem.values()) {
      candidates.push({ ...item, slug: s.name, folder });
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const sessions: AgentSession[] = [];

  for (const c of candidates.slice(0, 14)) {
    const raw = await readFile(c.file, 'utf8').catch(() => '');
    if (!raw) continue;
    const proc = appLiveness(groups, 'gemini', c.folder, c.mtimeMs, now);
    const info = classifyGeminiSession(raw, c.isJsonl, c.mtimeMs, now, proc.live, stallMinutes, proc);
    if (!info || info.kind === 'subagent') continue;
    const cwd = c.folder && c.folder !== '/' && c.folder !== home ? c.folder : null;
    const project = cwd ? path.basename(cwd) : c.slug;
    const sid = info.sessionId ?? path.basename(c.file).replace(/\.(jsonl|json)$/, '');
    sessions.push({
      id: `gemini:${sid}`,
      family: 'gemini',
      appLabel: 'Gemini CLI',
      appName: 'Terminal',
      title: cleanTitle(info.title, project || sid.slice(0, 16)),
      project,
      cwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(info.updatedAt),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - info.updatedAt) / 60_000)),
      sourcePath: c.file,
      pid: matchPid('gemini', cwd, groups),
      unread: info.unread,
      parentId: null,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });
  }
  return sessions;
}

// ------------------------------------------------------------------ OpenCode Scanner

async function scanOpenCodeSessions(home: string, now: number, stallMinutes: number, groups: AgentProcessGroup[]): Promise<AgentSession[]> {
  const dataDir = path.join(home, '.local', 'share', 'opencode');
  const dbPath = path.join(dataDir, 'opencode.db');
  const sessions: AgentSession[] = [];

  if ((await stat(dbPath).catch(() => null))?.isFile()) {
    const cutoffMs = Math.floor(now - RECENT_MS);
    const cutoffSec = Math.floor(cutoffMs / 1000);
    // Read-only query strictly over session/project/message/part (NEVER reads account / control_account).
    const rows = await runSqliteJson(
      dbPath,
      `SELECT s.id, s.parent_id, s.title, s.slug, s.directory, s.time_created, s.time_updated,
              p.worktree, p.name AS project_name,
              (SELECT COUNT(*) FROM message m WHERE m.session_id = s.id) AS msg_count,
              (SELECT json_extract(m.data, '$.role') FROM message m WHERE m.session_id = s.id ORDER BY m.time_created DESC, m.id DESC LIMIT 1) AS last_role,
              (SELECT json_extract(m.data, '$.time.completed') FROM message m WHERE m.session_id = s.id ORDER BY m.time_created DESC, m.id DESC LIMIT 1) AS last_completed,
              EXISTS(SELECT 1 FROM part pt WHERE pt.session_id = s.id AND json_extract(pt.data, '$.type') = 'tool' AND json_extract(pt.data, '$.state.status') IN ('pending','running')) AS has_running_tool
       FROM session s
       LEFT JOIN project p ON p.id = s.project_id
       WHERE (s.time_updated >= ${cutoffMs} OR (s.time_updated < 10000000000 AND s.time_updated >= ${cutoffSec}))
       ORDER BY s.time_updated DESC
       LIMIT 32;`,
    );
    for (const r of rows) {
      if (Number(r.msg_count ?? 0) <= 0) continue;
      const cwd = str(r.directory) ?? str(r.worktree);
      const proc = appLiveness(groups, 'opencode', cwd, parseTimeMs(r.time_updated) ?? 0, now);
      const sess = classifyOpenCodeRow(r as OpenCodeSessionRow, now, proc.live, stallMinutes, matchPid('opencode', cwd, groups), dbPath, proc);
      if (sess) sessions.push(sess);
    }
    if (sessions.length > 0) return sessions;
  }

  // Fallback for legacy OpenCode file-based storage (`~/.local/share/opencode/storage/session/`).
  const legacyDir = path.join(dataDir, 'storage', 'session');
  const entries = await readdir(legacyDir, { withFileTypes: true }).catch(() => []);
  const files: { file: string; mtimeMs: number }[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(legacyDir, e.name);
    if (e.isDirectory()) {
      for (const f of await readdir(full, { withFileTypes: true }).catch(() => [])) {
        if (!f.isFile() || !f.name.endsWith('.json')) continue;
        const fp = path.join(full, f.name);
        const st = await stat(fp).catch(() => null);
        if (st && now - st.mtimeMs <= RECENT_MS) files.push({ file: fp, mtimeMs: st.mtimeMs });
      }
    } else if (e.isFile() && e.name.endsWith('.json')) {
      const st = await stat(full).catch(() => null);
      if (st && now - st.mtimeMs <= RECENT_MS) files.push({ file: full, mtimeMs: st.mtimeMs });
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const f of files.slice(0, 16)) {
    const raw = await readFile(f.file, 'utf8').catch(() => '');
    const j = raw ? safeJson(raw) : null;
    if (!j) continue;
    const id = str(j.id) ?? path.basename(f.file, '.json');
    const cwd = str(j.directory) ?? str(j.project);
    const proc = appLiveness(groups, 'opencode', cwd, f.mtimeMs, now);
    const sess = classifyOpenCodeRow({
      id,
      parent_id: str(j.parentID) ?? str(j.parent_id),
      title: str(j.title) ?? str(j.slug),
      directory: cwd,
      time_updated: parseTimeMs(j.time?.updated ?? j.updatedAt) ?? f.mtimeMs,
      time_created: parseTimeMs(j.time?.created ?? j.createdAt),
      msg_count: 1,
    }, now, proc.live, stallMinutes, matchPid('opencode', cwd, groups), f.file, proc);
    if (sess) sessions.push(sess);
  }
  return sessions;
}

// ------------------------------------------------------------------ Process Fallback & Aggregator

/**
 * Synthesizes live entries only for genuinely active Agent process groups (CPU >= 2%) whose sessions we cannot read. Where
 * we can, the sessions are listed under their own names, and an app that is merely open uses this much CPU too.
 */
function synthesizeFromProcesses(existing: AgentSession[], groups: AgentProcessGroup[], now: number): AgentSession[] {
  const familiesPresent = new Set(existing.map(s => s.family));
  const extra: AgentSession[] = [];
  for (const g of groups) {
    if (familiesPresent.has(g.family)) continue;
    const primary = g.roots[0];
    if (!primary) continue;
    // Skip idle background apps/daemons so Overview only highlights real active work.
    if (g.totalCpu < 2.0) continue;
    const cwdName = primary.cwd && primary.cwd !== '/' ? path.basename(primary.cwd) : null;
    extra.push({
      id: `proc-session:${g.family}:${primary.pid}`,
      family: g.family,
      appLabel: g.label,
      appName: g.appName,
      title: cwdName ? `${g.label} · ${cwdName}` : `${g.label} (PID ${primary.pid})`,
      project: cwdName,
      cwd: primary.cwd,
      state: 'running',
      stateReason: `CPU ${g.totalCpu}% · ${g.processCount} proc(s)`,
      updatedAt: now,
      idleMinutes: 0,
      sourcePath: primary.cwd ?? '',
      pid: primary.pid,
      unread: false,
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
  const [coworkResult, codeMeta, antigravity, codex, dsh, cursor, gemini, opencode] = await Promise.all([
    scanClaudeCoworkSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    loadClaudeDesktopCodeIndex(opts.home),
    scanAntigravitySessions(opts.home, now, opts.processGroups),
    scanCodexSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    scanDeepSeekSessions(opts.home, now, opts.processGroups),
    scanCursorSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    scanGeminiSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
    scanOpenCodeSessions(opts.home, now, opts.stallMinutes, opts.processGroups),
  ]);
  const claudeCode = await scanClaudeCodeSessions(
    opts.home,
    now,
    opts.stallMinutes,
    opts.processGroups,
    codeMeta,
    coworkResult.coworkIds,
  );
  const combined = [
    ...coworkResult.sessions,
    ...claudeCode,
    ...antigravity,
    ...codex,
    ...dsh,
    ...cursor,
    ...gemini,
    ...opencode,
  ];
  const synthesized = synthesizeFromProcesses(combined, opts.processGroups, now);
  return [...combined, ...synthesized]
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || b.updatedAt - a.updatedAt)
    .slice(0, 120);
}
