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
  return Math.max(2 * 60 * 60_000, stallMinutes * 60_000 * 4);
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

function extractClaudeHeadTitle(head: string): { title: string | null; cwd: string | null } {
  let title: string | null = null;
  let cwd: string | null = null;
  for (const line of head.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    const rec = safeJson(line);
    if (!rec) continue;
    if (!cwd && typeof rec.cwd === 'string' && rec.cwd) cwd = rec.cwd;
    if (rec.type === 'custom-title' && typeof rec.customTitle === 'string' && rec.customTitle.trim()) {
      title = rec.customTitle.trim();
    }
    if (!title && rec.type === 'user') {
      const content = rec.message?.content;
      if (typeof content === 'string' && content.trim() && !content.trim().startsWith('<')) title = content.trim();
      else if (Array.isArray(content)) {
        const txt = content.find((c: any) => c?.type === 'text' && typeof c.text === 'string' && c.text.trim() && !c.text.trim().startsWith('<'));
        if (txt) title = txt.text.trim();
      }
    }
    if (title && cwd) break;
  }
  return { title, cwd };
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
  let customTitle: string | null = null;
  let cwd: string | null = null;
  let lastType = '';
  let lastStopReason = '';
  let hasToolUse = false;
  let pendingApproval = false;
  let pendingTool: string | null = null;
  let inFlight = false;
  let explicitStatusActive = false;
  let completedResult = false;
  let stepCount = 0;
  let latestSummary: string | null = null;

  for (const line of lines) {
    const rec = safeJson(line);
    if (!rec) continue;
    if (typeof rec.cwd === 'string' && rec.cwd) cwd = rec.cwd;
    if (rec.type === 'custom-title' && typeof rec.customTitle === 'string' && rec.customTitle.trim()) {
      customTitle = rec.customTitle.trim();
    }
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
      pendingTool = null;
      completedResult = false;
      inFlight = true;
      explicitStatusActive = false;
    } else if (rec.type === 'assistant') {
      stepCount++;
      lastType = 'assistant';
      lastStopReason = String(rec.message?.stop_reason ?? '');
      completedResult = false;
      const content = rec.message?.content;
      hasToolUse = Array.isArray(content) && content.some((c: any) => c?.type === 'tool_use');
      const approvalBlock = Array.isArray(content)
        ? content.find((c: any) => c?.type === 'tool_use' && /askuserquestion|request_approval|permission/i.test(String(c.name ?? '')))
        : null;
      pendingApproval = Boolean(approvalBlock);
      pendingTool = approvalBlock ? str(approvalBlock.name) : null;
      inFlight = !pendingApproval && (hasToolUse || lastStopReason === '' || lastStopReason === 'null');
      if (pendingApproval || lastStopReason === 'end_turn') explicitStatusActive = false;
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
    } else if (rec.type === 'result') {
      lastType = 'result';
      hasToolUse = false;
      pendingApproval = false;
      pendingTool = null;
      inFlight = false;
      explicitStatusActive = false;
      completedResult = true;
      if (!latestSummary && typeof rec.result === 'string' && rec.result.trim()) {
        latestSummary = cleanText(rec.result, 88);
      }
    } else if (rec.type === 'tool_progress') {
      inFlight = true;
      explicitStatusActive = true;
      completedResult = false;
      const tn = str(rec.tool_name) ?? str(rec.toolName);
      if (tn) latestSummary = cleanText(tn, 60);
    } else if (rec.type === 'command_lifecycle') {
      const st = String(rec.state ?? '').toLowerCase();
      if (/^(started|running|pending|queued|active)$/.test(st)) {
        inFlight = true;
        explicitStatusActive = true;
        completedResult = false;
      } else if (/^(completed|finished|failed|cancelled|done|idle|ended)$/.test(st)) {
        inFlight = false;
        explicitStatusActive = false;
      }
    } else if (rec.type === 'system') {
      const sub = String(rec.subtype ?? '');
      if (sub === 'permission_request') {
        pendingApproval = true;
        pendingTool = str(rec.tool_name) ?? str(rec.toolName);
        inFlight = false;
        explicitStatusActive = false;
        completedResult = false;
      } else if (sub === 'permission_response') {
        pendingApproval = false;
        pendingTool = null;
        inFlight = true;
        explicitStatusActive = true;
      } else if (sub === 'status') {
        const st = String(rec.status ?? '').toLowerCase();
        if (st && st !== 'idle' && st !== 'done' && st !== 'completed') {
          inFlight = true;
          explicitStatusActive = true;
          completedResult = false;
        }
      } else if (sub === 'turn_duration') {
        completedResult = true;
        inFlight = false;
        explicitStatusActive = false;
        hasToolUse = false;
        pendingApproval = false;
      } else if (sub === 'task_started' || sub === 'task_progress') {
        inFlight = true;
        explicitStatusActive = true;
        completedResult = false;
        const desc = cleanText(rec.description, 80);
        if (desc && !latestSummary) latestSummary = desc;
      }
    }
  }

  const finalTitle = customTitle ?? title;
  const ageMs = Math.max(0, now - mtimeMs);
  const maxStallAge = stallMaxAgeMs(stallMinutes);

  if (pendingApproval && ageMs < RECENT_MS) {
    return {
      title: finalTitle,
      cwd,
      state: 'waiting',
      reason: pendingTool ? `Waiting for ${pendingTool} confirmation` : 'Waiting for your confirmation / answer',
      unread: true,
      stepCount,
      summary: latestSummary,
    };
  }
  if (!completedResult && (inFlight || lastType === 'user' || hasToolUse)) {
    if (ageMs <= RUNNING_MS) {
      return {
        title: finalTitle,
        cwd,
        state: 'running',
        reason: hasToolUse ? 'Running tool call' : 'Generating response',
        unread: false,
        stepCount,
        summary: latestSummary,
      };
    }
    if (hasLiveProcess && ageMs >= stallMinutes * 60_000 && ageMs <= maxStallAge) {
      return {
        title: finalTitle,
        cwd,
        state: 'stalled',
        reason: `No log update for ${Math.round(ageMs / 60_000)}m while process active`,
        unread: true,
        stepCount,
        summary: latestSummary,
      };
    }
    if (hasLiveProcess && ageMs < stallMinutes * 60_000) {
      if (explicitStatusActive && !hasToolUse) {
        return {
          title: finalTitle,
          cwd,
          state: 'running',
          reason: 'Working on response',
          unread: false,
          stepCount,
          summary: latestSummary,
        };
      }
      return {
        title: finalTitle,
        cwd,
        state: 'waiting',
        reason: 'Tool or permission may be awaiting input',
        unread: true,
        stepCount,
        summary: latestSummary,
      };
    }
  }
  if ((completedResult || (lastType === 'assistant' && lastStopReason === 'end_turn')) && ageMs <= DONE_MS) {
    return { title: finalTitle, cwd, state: 'done', reason: 'Completed turn — ready for review', unread: true, stepCount, summary: latestSummary };
  }
  if (ageMs <= RUNNING_MS) {
    return { title: finalTitle, cwd, state: 'running', reason: 'Recently active', unread: false, stepCount, summary: latestSummary };
  }
  return {
    title: finalTitle,
    cwd,
    state: 'idle',
    reason: `Last active ${Math.max(1, Math.round(ageMs / 60_000))}m ago`,
    unread: false,
    stepCount,
    summary: latestSummary,
  };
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
  const maxStallAge = stallMaxAgeMs(stallMinutes);
  if (waitingUser && ageMs < RECENT_MS) {
    return { title, cwd, state: 'waiting', reason: 'Waiting for command / input approval', unread: true, stepCount, summary: latestSummary };
  }
  if (hasLiveProcess && ageMs <= RUNNING_MS && lastEvent !== 'task_complete') {
    return { title, cwd, state: 'running', reason: `Active (${lastEvent || 'working'})`, unread: false, stepCount, summary: latestSummary };
  }
  if (
    hasLiveProcess
    && lastEvent !== 'task_complete'
    && lastEvent !== 'agent_message'
    && ageMs >= stallMinutes * 60_000
    && ageMs <= maxStallAge
  ) {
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
  const maxStallAge = stallMaxAgeMs(stallMinutes);
  if (hasLiveProcess && (lastRole === 'user' || hasOpenTool)) {
    if (ageMs <= RUNNING_MS) {
      return { title, state: 'running', reason: hasOpenTool ? 'Running Cursor tool' : 'Generating response', unread: false, stepCount, summary: latestSummary };
    }
    if (ageMs >= stallMinutes * 60_000 && ageMs <= maxStallAge) {
      return { title, state: 'stalled', reason: `No progress for ${Math.round(ageMs / 60_000)}m`, unread: true, stepCount, summary: latestSummary };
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
  const maxStallAge = stallMaxAgeMs(stallMinutes);
  const title = cleanText(summaryTitle ?? firstPrompt, 96);

  if (awaitingApproval && ageMs < RECENT_MS) {
    return { sessionId, kind, title, updatedAt, state: 'waiting', reason: 'Waiting for tool approval', unread: true, stepCount, summary: latestSummary };
  }
  if (hasLiveProcess && (executingTool || lastType === 'user')) {
    if (ageMs <= RUNNING_MS) {
      return { sessionId, kind, title, updatedAt, state: 'running', reason: executingTool ? 'Running Gemini tool' : 'Generating response', unread: false, stepCount, summary: latestSummary };
    }
    if (ageMs >= stallMinutes * 60_000 && ageMs <= maxStallAge) {
      return { sessionId, kind, title, updatedAt, state: 'stalled', reason: `No progress for ${Math.round(ageMs / 60_000)}m`, unread: true, stepCount, summary: latestSummary };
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
): AgentSession | null {
  const id = str(row.id);
  if (!id) return null;
  const updatedAt = parseTimeMs(row.time_updated) ?? parseTimeMs(row.time_created) ?? 0;
  if (!updatedAt || now - updatedAt > RECENT_MS) return null;

  const ageMs = Math.max(0, now - updatedAt);
  const maxStallAge = stallMaxAgeMs(stallMinutes);
  const runningTool = row.has_running_tool === 1 || row.has_running_tool === true;
  const lastRole = str(row.last_role)?.toLowerCase() ?? '';
  const hasCompleted = parseTimeMs(row.last_completed) !== null;

  let state: SessionState;
  let reason: string;
  let unread = false;

  if (runningTool || (lastRole === 'user' && ageMs <= RUNNING_MS) || (lastRole === 'assistant' && !hasCompleted && ageMs <= RUNNING_MS)) {
    if (ageMs <= RUNNING_MS || (hasLiveProcess && ageMs < stallMinutes * 60_000)) {
      state = 'running';
      reason = runningTool ? 'Running OpenCode tool' : 'Generating response';
    } else if (hasLiveProcess && ageMs >= stallMinutes * 60_000 && ageMs <= maxStallAge) {
      state = 'stalled';
      reason = `No progress for ${Math.round(ageMs / 60_000)}m`;
      unread = true;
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

  const live = groups.some(g => g.family === 'claude');
  const sessions: AgentSession[] = [];
  const coworkIds = new Set<string>(candidates.map(c => c.sessionId));

  for (const c of candidates) {
    // Prefer audit.jsonl when present and not significantly older than cliFile, since audit.jsonl
    // carries explicit permission_request, status:requesting, tool_progress, result, and task_* events.
    const useAudit = Boolean(c.auditFile && (!c.cliFile || c.auditMtimeMs + 5000 >= c.cliMtimeMs));
    const primaryFile = useAudit ? c.auditFile : (c.cliFile ?? c.auditFile);
    const primaryMtime = primaryFile === c.auditFile ? Math.max(c.auditMtimeMs, c.updatedAt) : Math.max(c.cliMtimeMs, c.updatedAt);

    const [primaryTail, auditTail] = await Promise.all([
      primaryFile ? readTail(primaryFile) : Promise.resolve(''),
      c.auditFile && c.auditFile !== primaryFile ? readTail(c.auditFile) : Promise.resolve(''),
    ]);
    const effectiveAuditTail = primaryFile === c.auditFile ? primaryTail : auditTail;

    const info = primaryTail
      ? classifyClaudeTail(primaryTail, primaryMtime, now, live, stallMinutes)
      : {
          title: null,
          cwd: c.cwd,
          state: (now - c.updatedAt <= RUNNING_MS ? 'running' : now - c.updatedAt <= DONE_MS ? 'done' : 'idle') as SessionState,
          reason: now - c.updatedAt <= RUNNING_MS ? 'Recently active' : `Last active ${Math.max(1, Math.round((now - c.updatedAt) / 60_000))}m ago`,
          unread: now - c.updatedAt <= DONE_MS && now - c.updatedAt > RUNNING_MS,
          stepCount: 0,
          summary: null,
        };

    const resolvedCwd = c.cwd ?? info.cwd;
    const project = c.spaceName ?? (resolvedCwd ? path.basename(resolvedCwd) : null);
    const sessionKey = `cowork:${c.sessionId}`;
    const parentId = c.parentRef && coworkIds.has(c.parentRef) ? `cowork:${c.parentRef}` : null;
    const parentPid = matchPid('claude', resolvedCwd, groups);
    const title = cleanTitle(c.title ?? info.title ?? c.initialMessage, project || c.sessionId.slice(0, 14));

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
      updatedAt: Math.round(primaryMtime),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - primaryMtime) / 60_000)),
      sourcePath: primaryFile ?? c.file,
      pid: parentPid,
      unread: info.unread,
      parentId,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });

    // Discover Cowork subagents under `<sessionDir>/.claude/projects/<dir>/<cliSessionId>/subagents/`.
    const seenToolUseIds = new Set<string>();
    if (c.cliSubagentsDir) {
      const subFiles = await readdir(c.cliSubagentsDir, { withFileTypes: true }).catch(() => []);
      const subCandidates: { file: string; mtimeMs: number }[] = [];
      for (const sf of subFiles) {
        if (!sf.isFile() || !sf.name.endsWith('.jsonl')) continue;
        const full = path.join(c.cliSubagentsDir, sf.name);
        const st = await stat(full).catch(() => null);
        if (st && now - st.mtimeMs <= RECENT_MS) subCandidates.push({ file: full, mtimeMs: st.mtimeMs });
      }
      subCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const sc of subCandidates.slice(0, 8)) {
        const [subTail, meta] = await Promise.all([readTail(sc.file, 24 * 1024), readSubagentMeta(sc.file)]);
        if (meta?.toolUseId) seenToolUseIds.add(meta.toolUseId);
        const subAge = Math.max(0, now - sc.mtimeMs);
        const subLive = live && (info.state === 'running' || info.state === 'waiting' || subAge <= RUNNING_MS);
        const subInfo = classifyClaudeTail(subTail, sc.mtimeMs, now, subLive, stallMinutes);
        const subId = path.basename(sc.file, '.jsonl');
        const subTitle = cleanTitle(meta?.description || subInfo.title || meta?.agentType || subInfo.summary, subId);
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
          updatedAt: Math.round(sc.mtimeMs),
          idleMinutes: Math.max(0, Math.round(subAge / 60_000)),
          sourcePath: sc.file,
          pid: parentPid,
          unread: subInfo.unread,
          parentId: sessionKey,
          stepCount: subInfo.stepCount > 0 ? subInfo.stepCount : null,
          summary: subSummary,
        });
      }
    }

    // Surface in-flight / recent Cowork background tasks from `audit.jsonl` not already covered by a subagent JSONL.
    if (effectiveAuditTail) {
      const tasks = extractClaudeAuditTasks(effectiveAuditTail, primaryMtime);
      for (const task of tasks) {
        if (task.toolUseId && seenToolUseIds.has(task.toolUseId)) continue;
        const ageMs = Math.max(0, now - task.updatedAt);
        if (ageMs > RECENT_MS) continue;
        let tState: SessionState;
        let tReason: string;
        let tUnread = false;
        if (task.status === 'running') {
          if (ageMs <= RUNNING_MS || (live && ageMs < stallMinutes * 60_000)) {
            tState = 'running';
            tReason = task.lastToolName ? `Running (${task.lastToolName})` : 'Running Cowork thread';
          } else if (live && ageMs <= stallMaxAgeMs(stallMinutes)) {
            tState = 'stalled';
            tReason = `No task progress for ${Math.round(ageMs / 60_000)}m`;
            tUnread = true;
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
          pid: parentPid,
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
  const live = groups.some(g => g.family === 'claude');
  const picked = candidates.slice(0, 24);
  const scannedCliIds = new Set(picked.map(c => path.basename(c.file, '.jsonl')));
  const sessions: AgentSession[] = [];

  for (const c of picked) {
    const tail = await readTail(c.file);
    const info = classifyClaudeTail(tail, c.mtimeMs, now, live, stallMinutes);
    const id = path.basename(c.file, '.jsonl');
    const dm = codeMeta.byCli.get(id);

    // If tail didn't capture a title (common on long transcripts), peek the first 8KB for the opening prompt.
    let headTitle: string | null = null;
    let headCwd: string | null = null;
    if (!info.title && !dm?.title) {
      const head = await readHead(c.file);
      const parsed = extractClaudeHeadTitle(head);
      headTitle = parsed.title;
      headCwd = parsed.cwd;
    }

    const cwd = info.cwd ?? dm?.cwd ?? headCwd;
    const sessionId = `claude:${id}`;
    const project = cwd ? path.basename(cwd) : c.dirName.replace(/^-/, '').split('-').slice(-2).join('/');
    const parentPid = matchPid('claude', cwd, groups);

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
    if (dm?.interruptedAwaitingPerson && state !== 'running' && now - c.mtimeMs <= DONE_MS) {
      state = 'waiting';
      reason = 'Interrupted — awaiting your input';
      unread = true;
    }

    sessions.push({
      id: sessionId,
      family: 'claude',
      appLabel: 'Claude',
      appName: 'Claude',
      title: cleanTitle(dm?.title ?? info.title ?? headTitle, project || id.slice(0, 12)),
      project,
      cwd,
      state,
      stateReason: reason,
      updatedAt: Math.round(c.mtimeMs),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - c.mtimeMs) / 60_000)),
      sourcePath: c.file,
      pid: parentPid,
      unread,
      parentId,
      stepCount: info.stepCount > 0 ? info.stepCount : null,
      summary: info.summary,
    });

    // Discover child subagent transcripts under `<sessionId>/subagents/*.jsonl` (+ sibling `.meta.json`).
    const subagentsDir = path.join(c.subDir, id, 'subagents');
    const subFiles = await readdir(subagentsDir, { withFileTypes: true }).catch(() => []);
    const subCandidates: { file: string; mtimeMs: number }[] = [];
    for (const sf of subFiles) {
      if (!sf.isFile() || !sf.name.endsWith('.jsonl')) continue;
      const full = path.join(subagentsDir, sf.name);
      const st = await stat(full).catch(() => null);
      if (st && now - st.mtimeMs <= RECENT_MS) subCandidates.push({ file: full, mtimeMs: st.mtimeMs });
    }
    subCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const sc of subCandidates.slice(0, 8)) {
      const [subTail, meta] = await Promise.all([readTail(sc.file, 24 * 1024), readSubagentMeta(sc.file)]);
      const subAge = Math.max(0, now - sc.mtimeMs);
      const subLive = live && (state === 'running' || state === 'waiting' || subAge <= RUNNING_MS);
      const subInfo = classifyClaudeTail(subTail, sc.mtimeMs, now, subLive, stallMinutes);
      const subId = path.basename(sc.file, '.jsonl');
      const subTitle = cleanTitle(meta?.description || subInfo.title || meta?.agentType || subInfo.summary, subId);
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
        updatedAt: Math.round(sc.mtimeMs),
        idleMinutes: Math.max(0, Math.round(subAge / 60_000)),
        sourcePath: sc.file,
        pid: parentPid,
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
  title: string | null;
  cwd: string | null;
  rolloutPath: string | null;
  parentThreadId: string | null;
}

async function loadCodexStateMeta(home: string, cutoffMs: number): Promise<{
  byRollout: Map<string, CodexThreadMeta>;
  byThreadId: Map<string, CodexThreadMeta>;
}> {
  const byRollout = new Map<string, CodexThreadMeta>();
  const byThreadId = new Map<string, CodexThreadMeta>();
  const codexDir = path.join(home, '.codex');
  const entries = await readdir(codexDir).catch(() => []);
  let best: { n: number; file: string } | null = null;
  for (const name of entries) {
    const m = /^state_(\d+)\.sqlite$/.exec(name);
    if (m && (!best || Number(m[1]) > best.n)) best = { n: Number(m[1]), file: path.join(codexDir, name) };
  }
  if (!best) return { byRollout, byThreadId };

  const [threads, edges] = await Promise.all([
    runSqliteJson(
      best.file,
      `SELECT id, title, cwd, rollout_path FROM threads WHERE updated_at_ms >= ${Math.floor(cutoffMs)} ORDER BY updated_at_ms DESC LIMIT 80;`,
    ),
    runSqliteJson(best.file, 'SELECT parent_thread_id, child_thread_id FROM thread_spawn_edges;'),
  ]);

  const parentByChild = new Map<string, string>();
  for (const e of edges) {
    const p = str(e.parent_thread_id);
    const c = str(e.child_thread_id);
    if (p && c) parentByChild.set(c, p);
  }

  for (const r of threads) {
    const tid = str(r.id);
    if (!tid) continue;
    const rolloutPath = str(r.rollout_path);
    const meta: CodexThreadMeta = {
      threadId: tid,
      title: str(r.title),
      cwd: str(r.cwd),
      rolloutPath,
      parentThreadId: parentByChild.get(tid) ?? null,
    };
    byThreadId.set(tid, meta);
    if (rolloutPath) byRollout.set(rolloutPath, meta);
  }
  return { byRollout, byThreadId };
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
  const [, stateMeta] = await Promise.all([
    walk(root, 0),
    loadCodexStateMeta(home, now - RECENT_MS),
  ]);
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const live = groups.some(g => g.family === 'codex');
  const picked = candidates.slice(0, 20);

  // Map threadId -> session id so sub-agent threads can nest under their parent rollout session.
  const sessionIdByThreadId = new Map<string, string>();
  const resolvedMetas: (CodexThreadMeta | undefined)[] = picked.map(c => {
    const base = path.basename(c.file, '.jsonl');
    const byPath = stateMeta.byRollout.get(c.file);
    if (byPath) {
      sessionIdByThreadId.set(byPath.threadId, `codex:${base}`);
      return byPath;
    }
    const uuidMatch = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(base);
    if (uuidMatch) {
      const byId = stateMeta.byThreadId.get(uuidMatch[1]);
      if (byId) {
        sessionIdByThreadId.set(byId.threadId, `codex:${base}`);
        return byId;
      }
    }
    return undefined;
  });

  const sessions: AgentSession[] = [];
  for (let i = 0; i < picked.length; i++) {
    const c = picked[i];
    const meta = resolvedMetas[i];
    const tail = await readTail(c.file);
    const info = classifyCodexTail(tail, c.mtimeMs, now, live, stallMinutes);
    const id = path.basename(c.file, '.jsonl');
    const cwd = info.cwd ?? meta?.cwd ?? null;
    const project = cwd ? path.basename(cwd) : null;
    const parentId = meta?.parentThreadId ? (sessionIdByThreadId.get(meta.parentThreadId) ?? null) : null;
    sessions.push({
      id: `codex:${id}`,
      family: 'codex',
      appLabel: 'Codex',
      appName: 'Codex',
      title: cleanTitle(meta?.title ?? info.title, project || id.slice(0, 24)),
      project,
      cwd,
      state: info.state,
      stateReason: info.reason,
      updatedAt: Math.round(c.mtimeMs),
      idleMinutes: Math.max(0, Math.round(Math.max(0, now - c.mtimeMs) / 60_000)),
      sourcePath: c.file,
      pid: matchPid('codex', cwd, groups),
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
  const live = groups.some(g => g.family === 'cursor');
  const sessions: AgentSession[] = [];

  for (const c of candidates.slice(0, 16)) {
    const tail = await readTail(c.file);
    const info = classifyCursorTail(tail, c.mtimeMs, now, live, stallMinutes);
    const cwd = meta.cwdById.get(c.id) ?? meta.folderBySlug.get(c.slug.toLowerCase()) ?? null;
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
        const subLive = live && (info.state === 'running' || subAge <= RUNNING_MS);
        const subInfo = classifyCursorTail(subTail, st.mtimeMs, now, subLive, stallMinutes);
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
  const live = groups.some(g => g.family === 'gemini');
  const sessions: AgentSession[] = [];

  for (const c of candidates.slice(0, 14)) {
    const raw = await readFile(c.file, 'utf8').catch(() => '');
    if (!raw) continue;
    const info = classifyGeminiSession(raw, c.isJsonl, c.mtimeMs, now, live, stallMinutes);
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
  const live = groups.some(g => g.family === 'opencode');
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
      const sess = classifyOpenCodeRow(r as OpenCodeSessionRow, now, live, stallMinutes, matchPid('opencode', cwd, groups), dbPath);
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
    const sess = classifyOpenCodeRow({
      id,
      parent_id: str(j.parentID) ?? str(j.parent_id),
      title: str(j.title) ?? str(j.slug),
      directory: cwd,
      time_updated: parseTimeMs(j.time?.updated ?? j.updatedAt) ?? f.mtimeMs,
      time_created: parseTimeMs(j.time?.created ?? j.createdAt),
      msg_count: 1,
    }, now, live, stallMinutes, matchPid('opencode', cwd, groups), f.file);
    if (sess) sessions.push(sess);
  }
  return sessions;
}

// ------------------------------------------------------------------ Process Fallback & Aggregator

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
