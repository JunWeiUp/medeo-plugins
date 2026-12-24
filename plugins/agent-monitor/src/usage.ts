// Multi-AAA Token Usage, USD Cost Calculator, 7d/30d Breakdown & Quota Extractor (ccusage + CodexBar style).
// Strictly read-only: parses local Claude Code, Codex (sessions + archived), DeepSeek Harness (.jsonl/.zstd),
// and Antigravity (agy CLI, Desktop, T3 Code antigravity-acp, Orca) with mtime+size caching.
import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as zlib from 'node:zlib';
import { formatTokens, formatUsd } from './format.ts';
export { formatTokens, formatUsd } from './format.ts';
import type {
  AgentFamily,
  DailyUsagePoint,
  FamilyUsageBreakdown,
  ModelUsageBreakdown,
  ProjectUsageBreakdown,
  QuotaWindowInfo,
  UsageSummary,
  UsageTotals,
} from './types.ts';

export interface UsageRecord {
  at: number;
  family: AgentFamily;
  model: string;
  project: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

interface ModelPrice {
  /** USD per 1M tokens. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const PRICING_RULES: [RegExp, ModelPrice][] = [
  [/claude.*opus.*(?:4[.-][5-9]|[5-9][.-])/i, { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }],
  [/claude.*opus/i, { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 }],
  [/claude.*sonnet/i, { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }],
  [/claude.*haiku/i, { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1.0 }],
  [/deepseek.*(?:r1|reasoner)/i, { input: 0.55, output: 2.19, cacheRead: 0.14, cacheWrite: 0.55 }],
  [/deepseek/i, { input: 0.27, output: 1.1, cacheRead: 0.07, cacheWrite: 0.27 }],
  [/gpt-5.*mini|o4-mini|o3-mini/i, { input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: 0.4 }],
  [/gpt-5|codex|o3/i, { input: 2.5, output: 10, cacheRead: 0.625, cacheWrite: 2.5 }],
  [/gemini.*(?:flash|hydrogen)/i, { input: 0.3, output: 1.5, cacheRead: 0.075, cacheWrite: 0.3 }],
  [/gemini.*(?:carbon|pro-orchestrator|neon|4)/i, { input: 2.0, output: 12, cacheRead: 0.2, cacheWrite: 2.0 }],
  [/gemini/i, { input: 1.25, output: 10, cacheRead: 0.31, cacheWrite: 1.25 }],
];

const DEFAULT_PRICE: ModelPrice = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

export function priceForModel(model: string): ModelPrice {
  for (const [re, price] of PRICING_RULES) {
    if (re.test(model)) return price;
  }
  return DEFAULT_PRICE;
}

export function estimateRecordCost(rec: Pick<UsageRecord, 'model' | 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>): number {
  const p = priceForModel(rec.model);
  return (
    (rec.inputTokens * p.input
      + rec.outputTokens * p.output
      + rec.cacheReadTokens * p.cacheRead
      + rec.cacheWriteTokens * p.cacheWrite) / 1_000_000
  );
}

export function emptyTotals(): UsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    turns: 0,
    cacheHitRate: 0,
  };
}

export const EMPTY_USAGE: UsageSummary = {
  scannedAt: null,
  today: emptyTotals(),
  last5h: emptyTotals(),
  last7d: emptyTotals(),
  last30d: emptyTotals(),
  daily7d: [],
  byFamily7d: [],
  byFamily30d: [],
  topProjects7d: [],
  topProjects30d: [],
  topModels7d: [],
  topModels30d: [],
  quotas: [],
};

function safeJson(line: string): Record<string, any> | null {
  try {
    const v = JSON.parse(line);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

function posInt(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function parseTimestamp(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 1_000_000_000_000) return v;
  if (typeof v === 'string') {
    const parsed = Date.parse(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function cleanModelName(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return fallback;
  // Strip routing prefixes like "us/" or "cursor/" while keeping the actual model name clear.
  const idx = s.lastIndexOf('/');
  return idx >= 0 && idx < s.length - 1 ? s.slice(idx + 1) : s;
}

function projectNameFromDir(cwd: string | null, dirFallback: string): string {
  if (cwd && cwd.trim() && cwd !== '/') return path.basename(cwd.trim());
  if (dirFallback) {
    const parts = dirFallback.replace(/^-/, '').split('-').filter(Boolean);
    return parts.slice(-2).join('-') || dirFallback;
  }
  return 'unknown';
}

/** Parses one Claude Code JSONL file, deduplicating streaming chunks by message.id so tokens are never double-counted. */
export function parseClaudeUsageJsonl(text: string, fallbackProject: string, fallbackMs: number): UsageRecord[] {
  const byMsg = new Map<string, UsageRecord>();
  let fallbackIdx = 0;
  let lastCwd: string | null = null;

  for (const line of text.split(/\r?\n/)) {
    if (!line || !line.includes('"usage"')) {
      if (line.includes('"cwd"')) {
        const rec = safeJson(line);
        if (typeof rec?.cwd === 'string' && rec.cwd) lastCwd = rec.cwd;
      }
      continue;
    }
    const rec = safeJson(line);
    if (!rec) continue;
    if (typeof rec.cwd === 'string' && rec.cwd) lastCwd = rec.cwd;
    const msg = rec.message;
    const u = msg?.usage;
    if (rec.type !== 'assistant' || !u || typeof u !== 'object') continue;

    const inputTokens = posInt(u.input_tokens);
    const outputTokens = posInt(u.output_tokens);
    const cacheReadTokens = posInt(u.cache_read_input_tokens);
    const cacheWriteTokens = posInt(u.cache_creation_input_tokens);
    if (inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens <= 0) continue;

    const key = typeof msg.id === 'string' && msg.id
      ? msg.id
      : typeof rec.requestId === 'string' && rec.requestId
        ? rec.requestId
        : `anon:${fallbackIdx++}`;
    const at = parseTimestamp(rec.timestamp, fallbackMs);
    const model = cleanModelName(msg.model, 'claude-sonnet');
    const project = projectNameFromDir(lastCwd, fallbackProject);

    const prev = byMsg.get(key);
    if (!prev || outputTokens >= prev.outputTokens) {
      byMsg.set(key, {
        at,
        family: 'claude',
        model,
        project,
        inputTokens: Math.max(inputTokens, prev?.inputTokens ?? 0),
        outputTokens: Math.max(outputTokens, prev?.outputTokens ?? 0),
        cacheReadTokens: Math.max(cacheReadTokens, prev?.cacheReadTokens ?? 0),
        cacheWriteTokens: Math.max(cacheWriteTokens, prev?.cacheWriteTokens ?? 0),
      });
    }
  }
  return [...byMsg.values()];
}

export interface CodexParsedFile {
  records: UsageRecord[];
  latestRateLimit: {
    at: number;
    planType: string | null;
    primary: { usedPercent: number; windowMinutes: number | null; resetsAt: number | null } | null;
    secondary: { usedPercent: number; windowMinutes: number | null; resetsAt: number | null } | null;
  } | null;
}

function parseRateWindow(raw: any): { usedPercent: number; windowMinutes: number | null; resetsAt: number | null } | null {
  if (!raw || typeof raw !== 'object') return null;
  const used = Number(raw.used_percent ?? raw.usedPercent);
  if (!Number.isFinite(used)) return null;
  const win = Number(raw.window_minutes ?? raw.windowMinutes);
  const resetRaw = raw.resets_at ?? raw.resetsAt;
  let resetsAt: number | null = null;
  if (typeof resetRaw === 'number' && Number.isFinite(resetRaw)) {
    resetsAt = resetRaw < 10_000_000_000 ? resetRaw * 1000 : resetRaw;
  } else if (typeof resetRaw === 'string') {
    const p = Date.parse(resetRaw);
    if (Number.isFinite(p)) resetsAt = p;
  }
  return {
    usedPercent: Math.max(0, Math.min(100, Math.round(used))),
    windowMinutes: Number.isFinite(win) ? win : null,
    resetsAt,
  };
}

/** Parses one Codex rollout JSONL file using cumulative total_token_usage deltas (immune to duplicate token_count events). */
export function parseCodexUsageJsonl(text: string, fallbackMs: number): CodexParsedFile {
  const records: UsageRecord[] = [];
  let cwd: string | null = null;
  let model = 'codex';
  let prevTotal = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let latestRateLimit: CodexParsedFile['latestRateLimit'] = null;

  for (const line of text.split(/\r?\n/)) {
    if (!line || !line.startsWith('{')) continue;
    if (!line.includes('session_meta') && !line.includes('turn_context') && !line.includes('token_count')) continue;
    const rec = safeJson(line);
    if (!rec) continue;
    if (rec.type === 'session_meta' && typeof rec.payload?.cwd === 'string') cwd = rec.payload.cwd;
    if (rec.type === 'turn_context' && typeof rec.payload?.model === 'string') model = cleanModelName(rec.payload.model, model);
    if (rec.type !== 'event_msg' || rec.payload?.type !== 'token_count') continue;

    const at = parseTimestamp(rec.timestamp, fallbackMs);
    const rl = rec.payload.rate_limits;
    if (rl && typeof rl === 'object' && (rl.primary || rl.secondary)) {
      latestRateLimit = {
        at,
        planType: typeof rl.plan_type === 'string' ? rl.plan_type : null,
        primary: parseRateWindow(rl.primary),
        secondary: parseRateWindow(rl.secondary),
      };
    }

    const tot = rec.payload.info?.total_token_usage;
    if (!tot || typeof tot !== 'object') continue;
    const rawIn = posInt(tot.input_tokens);
    const cacheRead = posInt(tot.cached_input_tokens);
    const cacheWrite = posInt(tot.cache_write_input_tokens);
    // In Codex, `input_tokens` typically includes `cached_input_tokens`; keep non-cached input separate for accurate pricing.
    const uncachedIn = Math.max(0, rawIn - cacheRead);
    const out = posInt(tot.output_tokens);

    const dIn = Math.max(0, uncachedIn - prevTotal.input);
    const dOut = Math.max(0, out - prevTotal.output);
    const dRead = Math.max(0, cacheRead - prevTotal.cacheRead);
    const dWrite = Math.max(0, cacheWrite - prevTotal.cacheWrite);

    prevTotal = {
      input: Math.max(prevTotal.input, uncachedIn),
      output: Math.max(prevTotal.output, out),
      cacheRead: Math.max(prevTotal.cacheRead, cacheRead),
      cacheWrite: Math.max(prevTotal.cacheWrite, cacheWrite),
    };

    if (dIn + dOut + dRead + dWrite > 0) {
      records.push({
        at,
        family: 'codex',
        model,
        project: projectNameFromDir(cwd, 'codex'),
        inputTokens: dIn,
        outputTokens: dOut,
        cacheReadTokens: dRead,
        cacheWriteTokens: dWrite,
      });
    }
  }
  return { records, latestRateLimit };
}

/** Parses one DeepSeek Harness session JSONL file (`~/.dsh/sessions/<proj>/<id>/session*.jsonl`). */
export function parseDshUsageJsonl(text: string, fallbackProject: string, fallbackMs: number): UsageRecord[] {
  const records: UsageRecord[] = [];
  let cwd: string | null = null;
  let model = 'deepseek-chat';

  for (const line of text.split(/\r?\n/)) {
    if (!line || !line.startsWith('{')) continue;
    if (!line.includes('"session"') && !line.includes('model/selection') && !line.includes('assistant/message')) continue;
    const rec = safeJson(line);
    if (!rec) continue;
    if (rec.type === 'session' && typeof rec.cwd === 'string') cwd = rec.cwd;
    if (rec.type === 'model/selection' && typeof rec.data?.model === 'string') model = cleanModelName(rec.data.model, model);
    if (rec.type !== 'assistant/message') continue;
    const u = rec.data?.usage;
    if (!u || typeof u !== 'object') continue;

    const inputTokens = posInt(u.uncachedInputTokens ?? u.inputTokens);
    const outputTokens = posInt(u.outputTokens);
    const cacheReadTokens = posInt(u.cacheReadTokens);
    const cacheWriteTokens = posInt(u.cacheWriteTokens);
    if (inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens <= 0) continue;

    records.push({
      at: parseTimestamp(rec.time, fallbackMs),
      family: 'deepseek',
      model: cleanModelName(rec.data?.message?.source?.model, model),
      project: projectNameFromDir(cwd, fallbackProject),
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
    });
  }
  return records;
}

/** Parses one Antigravity transcript.jsonl / transcript_full.jsonl file (`PLANNER_RESPONSE` rows). */
export function parseAntigravityUsageJsonl(text: string, fallbackProject: string, fallbackMs: number): UsageRecord[] {
  const records: UsageRecord[] = [];
  const seenSteps = new Set<number>();
  let project = fallbackProject || 'antigravity';

  for (const line of text.split(/\r?\n/)) {
    if (!line || !line.startsWith('{')) continue;
    if (!line.includes('PLANNER_RESPONSE')) continue;
    const rec = safeJson(line);
    if (!rec || rec.type !== 'PLANNER_RESPONSE') continue;

    const inputTokens = posInt(rec.input_tokens);
    const outputTokens = posInt(rec.output_tokens);
    const cacheReadTokens = posInt(rec.cache_read_tokens);
    const cacheWriteTokens = posInt(rec.cache_write_tokens);
    if (inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens <= 0) continue;

    if (typeof rec.step_index === 'number') {
      if (seenSteps.has(rec.step_index)) continue;
      seenSteps.add(rec.step_index);
    }
    const model = cleanModelName(rec.model, 'gemini-4-neon');
    // In Antigravity PLANNER_RESPONSE, input_tokens is typically total prompt input (including cached); separate uncached input.
    const uncachedInput = Math.max(0, inputTokens - cacheReadTokens);

    records.push({
      at: parseTimestamp(rec.created_at, fallbackMs),
      family: 'antigravity',
      model,
      project,
      inputTokens: uncachedInput,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
    });
  }
  return records;
}

function localDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const FAMILY_LABELS: Record<AgentFamily, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  deepseek: 'DeepSeek Harness',
  antigravity: 'Antigravity',
  cursor: 'Cursor',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  other: 'Other',
};

function sumTotals(recs: UsageRecord[]): UsageTotals {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let costUsd = 0;
  for (const r of recs) {
    inputTokens += r.inputTokens;
    outputTokens += r.outputTokens;
    cacheReadTokens += r.cacheReadTokens;
    cacheWriteTokens += r.cacheWriteTokens;
    costUsd += estimateRecordCost(r);
  }
  const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  const promptTotal = inputTokens + cacheReadTokens + cacheWriteTokens;
  const cacheHitRate = promptTotal > 0 ? Math.round((cacheReadTokens / promptTotal) * 100) : 0;
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    costUsd: Math.round(costUsd * 10000) / 10000,
    turns: recs.length,
    cacheHitRate,
  };
}

function buildBreakdowns(recs: UsageRecord[]): {
  byFamily: FamilyUsageBreakdown[];
  topProjects: ProjectUsageBreakdown[];
  topModels: ModelUsageBreakdown[];
} {
  const famMap = new Map<AgentFamily, { cost: number; tokens: number; turns: number }>();
  const projMap = new Map<string, { project: string; family: AgentFamily; cost: number; tokens: number; turns: number }>();
  const modelMap = new Map<string, { model: string; family: AgentFamily; cost: number; tokens: number; turns: number }>();

  let totalCost = 0;
  for (const r of recs) {
    const cost = estimateRecordCost(r);
    const tokens = r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheWriteTokens;
    totalCost += cost;

    const f = famMap.get(r.family) ?? { cost: 0, tokens: 0, turns: 0 };
    f.cost += cost; f.tokens += tokens; f.turns += 1;
    famMap.set(r.family, f);

    const pk = `${r.project}::${r.family}`;
    const p = projMap.get(pk) ?? { project: r.project, family: r.family, cost: 0, tokens: 0, turns: 0 };
    p.cost += cost; p.tokens += tokens; p.turns += 1;
    projMap.set(pk, p);

    const mk = `${r.model}::${r.family}`;
    const m = modelMap.get(mk) ?? { model: r.model, family: r.family, cost: 0, tokens: 0, turns: 0 };
    m.cost += cost; m.tokens += tokens; m.turns += 1;
    modelMap.set(mk, m);
  }

  const byFamily: FamilyUsageBreakdown[] = [...famMap.entries()]
    .map(([family, v]) => ({
      family,
      label: FAMILY_LABELS[family],
      costUsd: Math.round(v.cost * 10000) / 10000,
      totalTokens: v.tokens,
      turns: v.turns,
      sharePercent: totalCost > 0 ? Math.round((v.cost / totalCost) * 100) : 0,
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens);

  const topProjects: ProjectUsageBreakdown[] = [...projMap.values()]
    .map(v => ({ project: v.project, family: v.family, costUsd: Math.round(v.cost * 10000) / 10000, totalTokens: v.tokens, turns: v.turns }))
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens)
    .slice(0, 8);

  const topModels: ModelUsageBreakdown[] = [...modelMap.values()]
    .map(v => ({ model: v.model, family: v.family, costUsd: Math.round(v.cost * 10000) / 10000, totalTokens: v.tokens, turns: v.turns }))
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens)
    .slice(0, 8);

  return { byFamily, topProjects, topModels };
}

/** Pure aggregator turning parsed UsageRecords + optional Codex rate limits into a full UsageSummary. */
export function aggregateUsage(
  records: UsageRecord[],
  now: number,
  codexRateLimit?: CodexParsedFile['latestRateLimit'],
): UsageSummary {
  const todayStart = startOfLocalDay(now);
  const window5hStart = now - 5 * 60 * 60_000;
  const window7dStart = todayStart - 6 * 86_400_000;
  const window30dStart = todayStart - 29 * 86_400_000;

  const r30 = records.filter(r => r.at >= window30dStart && r.at <= now + 60_000);
  const r7 = r30.filter(r => r.at >= window7dStart);
  const rToday = r7.filter(r => r.at >= todayStart);
  const r5h = r7.filter(r => r.at >= window5hStart);

  // Build 7-day contiguous daily series.
  const dayBuckets = new Map<string, DailyUsagePoint>();
  for (let i = 6; i >= 0; i--) {
    const dayMs = todayStart - i * 86_400_000;
    const key = localDayKey(dayMs);
    dayBuckets.set(key, { day: key, label: key.slice(5), costUsd: 0, totalTokens: 0, turns: 0 });
  }
  for (const r of r7) {
    const b = dayBuckets.get(localDayKey(r.at));
    if (!b) continue;
    b.costUsd += estimateRecordCost(r);
    b.totalTokens += r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheWriteTokens;
    b.turns += 1;
  }
  const daily7d = [...dayBuckets.values()].map(d => ({
    ...d,
    costUsd: Math.round(d.costUsd * 10000) / 10000,
  }));

  const b7 = buildBreakdowns(r7);
  const b30 = buildBreakdowns(r30);

  const quotas: QuotaWindowInfo[] = [];
  if (codexRateLimit?.primary) {
    quotas.push({
      id: 'codex-primary',
      label: `Codex ${codexRateLimit.primary.windowMinutes ? `${Math.round(codexRateLimit.primary.windowMinutes / 60)}h` : '5h'}`,
      usedPercent: codexRateLimit.primary.usedPercent,
      detail: `${codexRateLimit.primary.usedPercent}% used${codexRateLimit.planType ? ` (${codexRateLimit.planType})` : ''}`,
      resetsAt: codexRateLimit.primary.resetsAt,
    });
  }
  if (codexRateLimit?.secondary) {
    quotas.push({
      id: 'codex-secondary',
      label: 'Codex Weekly',
      usedPercent: codexRateLimit.secondary.usedPercent,
      detail: `${codexRateLimit.secondary.usedPercent}% used`,
      resetsAt: codexRateLimit.secondary.resetsAt,
    });
  }
  const claude5h = sumTotals(r5h.filter(r => r.family === 'claude'));
  if (claude5h.turns > 0) {
    quotas.push({
      id: 'claude-5h-local',
      label: 'Claude 5h Window',
      usedPercent: null,
      detail: `${formatUsd(claude5h.costUsd)} · ${formatTokens(claude5h.totalTokens)} (${claude5h.turns} turns)`,
      resetsAt: null,
    });
  }

  return {
    scannedAt: now,
    today: sumTotals(rToday),
    last5h: sumTotals(r5h),
    last7d: sumTotals(r7),
    last30d: sumTotals(r30),
    daily7d,
    byFamily7d: b7.byFamily,
    byFamily30d: b30.byFamily,
    topProjects7d: b7.topProjects,
    topProjects30d: b30.topProjects,
    topModels7d: b7.topModels,
    topModels30d: b30.topModels,
    quotas,
  };
}

// Per-file mtime+size cache so 5s polling never re-parses unchanged JSONL files.
interface CachedFile {
  mtimeMs: number;
  size: number;
  records: UsageRecord[];
  rateLimit?: CodexParsedFile['latestRateLimit'];
}
const fileCache = new Map<string, CachedFile>();
const MAX_WINDOW_MS = 31 * 86_400_000;
const MAX_FILE_BYTES = 24 * 1024 * 1024;

const zstdDecompressAsync = typeof (zlib as any).zstdDecompress === 'function'
  ? promisify((zlib as any).zstdDecompress) as (buf: Buffer) => Promise<Buffer>
  : null;

async function readLogText(filePath: string): Promise<string> {
  if (filePath.endsWith('.zstd')) {
    if (!zstdDecompressAsync) return '';
    const raw = await readFile(filePath).catch(() => null);
    if (!raw || raw.length === 0) return '';
    try {
      const out = await zstdDecompressAsync(raw);
      return out.toString('utf8');
    } catch {
      return '';
    }
  }
  return readFile(filePath, 'utf8').catch(() => '');
}

async function listRecentJsonl(root: string, maxDepth: number, cutoffMs: number, allowZstd = false): Promise<{ file: string; mtimeMs: number; size: number; parent: string }[]> {
  const out: { file: string; mtimeMs: number; size: number; parent: string }[] = [];
  const walk = async (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
      } else if (e.isFile() && (e.name.endsWith('.jsonl') || (allowZstd && e.name.endsWith('.jsonl.zstd')))) {
        const st = await stat(full).catch(() => null);
        if (st && st.mtimeMs >= cutoffMs && st.size > 0 && st.size <= MAX_FILE_BYTES) {
          out.push({ file: full, mtimeMs: st.mtimeMs, size: st.size, parent: path.basename(dir) });
        }
      }
    }
  };
  await walk(root, 0);
  return out;
}

const runSqliteJson = (dbPath: string, sql: string, timeout = 3000) =>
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

export function projectFromWorkspaceUris(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let first = raw.trim();
  if (first.startsWith('[')) {
    try {
      const arr = JSON.parse(first);
      if (Array.isArray(arr) && typeof arr[0] === 'string') first = arr[0];
    } catch { /* use raw */ }
  }
  first = first.replace(/^file:\/\//i, '').replace(/\/+$/, '');
  try { first = decodeURIComponent(first); } catch { /* ignore */ }
  const base = path.basename(first);
  return base && base !== '.' && base !== '/' ? base : null;
}

export function cwdFromWorkspaceUris(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let first = raw.trim();
  if (first.startsWith('[')) {
    try {
      const arr = JSON.parse(first);
      if (Array.isArray(arr) && typeof arr[0] === 'string') first = arr[0];
    } catch { /* use raw */ }
  }
  first = first.replace(/^file:\/\//i, '').replace(/\/+$/, '');
  try { first = decodeURIComponent(first); } catch { /* ignore */ }
  return path.isAbsolute(first) ? first : null;
}

export async function discoverAntigravityRoots(home: string): Promise<string[]> {
  const roots: string[] = [
    path.join(home, '.gemini', 'antigravity-cli'),
    path.join(home, '.gemini', 'antigravity'),
    path.join(home, '.gemini', 'antigravity-acp'),
  ];
  const t3Base = path.join(home, '.t3', 'userdata', 'providers', 'antigravity');
  for (const hash of await readdir(t3Base).catch(() => [])) {
    if (hash.startsWith('.')) continue;
    for (const sub of ['antigravity-acp', 'antigravity-cli']) {
      roots.push(path.join(t3Base, hash, sub));
    }
  }
  const orcaBase = path.join(home, 'Library', 'Application Support', 'orca', 'antigravity-accounts');
  for (const acct of await readdir(orcaBase).catch(() => [])) {
    if (acct.startsWith('.')) continue;
    for (const sub of ['', 'antigravity-acp', 'antigravity-cli', 'antigravity']) {
      roots.push(sub ? path.join(orcaBase, acct, sub) : path.join(orcaBase, acct));
    }
  }
  return roots;
}

async function listRecentAntigravityTranscripts(
  home: string,
  cutoffMs: number,
): Promise<{ file: string; mtimeMs: number; size: number; parent: string }[]> {
  const roots = await discoverAntigravityRoots(home);
  const byConvId = new Map<string, { file: string; mtimeMs: number; size: number; parent: string }>();

  for (const root of roots) {
    const brainDir = path.join(root, 'brain');
    const convDirs = await readdir(brainDir, { withFileTypes: true }).catch(() => []);
    if (!convDirs.length) continue;

    // Best-effort project lookup from conversation_summaries.db in this root.
    const projByConv = new Map<string, string>();
    const dbPath = path.join(root, 'conversation_summaries.db');
    const dbStat = await stat(dbPath).catch(() => null);
    if (dbStat?.isFile()) {
      const rows = await runSqliteJson(dbPath, 'SELECT conversation_id, workspace_uris FROM conversation_summaries;');
      for (const r of rows) {
        const cid = typeof r.conversation_id === 'string' ? r.conversation_id : '';
        const proj = projectFromWorkspaceUris(r.workspace_uris);
        if (cid && proj) projByConv.set(cid, proj);
      }
    }

    for (const d of convDirs) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue;
      const logsDir = path.join(brainDir, d.name, '.system_generated', 'logs');
      const primary = path.join(logsDir, 'transcript.jsonl');
      let st = await stat(primary).catch(() => null);
      let chosen = primary;
      if (!st || !st.isFile()) {
        const alt = path.join(logsDir, 'transcript_full.jsonl');
        st = await stat(alt).catch(() => null);
        chosen = alt;
      }
      if (!st || !st.isFile() || st.mtimeMs < cutoffMs || st.size <= 0 || st.size > MAX_FILE_BYTES) continue;
      const prev = byConvId.get(d.name);
      if (!prev || st.mtimeMs > prev.mtimeMs || st.size > prev.size) {
        byConvId.set(d.name, {
          file: chosen,
          mtimeMs: st.mtimeMs,
          size: st.size,
          parent: projByConv.get(d.name) ?? 'antigravity',
        });
      }
    }
  }
  return [...byConvId.values()];
}

export async function collectUsage(home: string, now = Date.now()): Promise<UsageSummary> {
  const cutoffMs = now - MAX_WINDOW_MS;
  const [claudeFiles, codexActive, codexArchived, dshFiles, agyFiles] = await Promise.all([
    listRecentJsonl(path.join(home, '.claude', 'projects'), 2, cutoffMs, false),
    listRecentJsonl(path.join(home, '.codex', 'sessions'), 4, cutoffMs, false),
    listRecentJsonl(path.join(home, '.codex', 'archived_sessions'), 4, cutoffMs, false),
    listRecentJsonl(path.join(home, '.dsh', 'sessions'), 3, cutoffMs, true),
    listRecentAntigravityTranscripts(home, cutoffMs),
  ]);
  const codexFiles = [...codexActive, ...codexArchived];

  const allRecords: UsageRecord[] = [];
  let newestCodexRl: CodexParsedFile['latestRateLimit'] = null;

  const loadOrParse = async (
    item: { file: string; mtimeMs: number; size: number; parent: string },
    kind: 'claude' | 'codex' | 'dsh' | 'antigravity',
  ) => {
    const cached = fileCache.get(item.file);
    if (cached && cached.mtimeMs === item.mtimeMs && cached.size === item.size) {
      allRecords.push(...cached.records);
      if (cached.rateLimit && (!newestCodexRl || cached.rateLimit.at > newestCodexRl.at)) newestCodexRl = cached.rateLimit;
      return;
    }
    const text = await readLogText(item.file);
    if (!text) return;
    if (kind === 'claude') {
      const records = parseClaudeUsageJsonl(text, item.parent, item.mtimeMs);
      fileCache.set(item.file, { mtimeMs: item.mtimeMs, size: item.size, records });
      allRecords.push(...records);
    } else if (kind === 'codex') {
      const parsed = parseCodexUsageJsonl(text, item.mtimeMs);
      fileCache.set(item.file, { mtimeMs: item.mtimeMs, size: item.size, records: parsed.records, rateLimit: parsed.latestRateLimit });
      allRecords.push(...parsed.records);
      if (parsed.latestRateLimit && (!newestCodexRl || parsed.latestRateLimit.at > newestCodexRl.at)) newestCodexRl = parsed.latestRateLimit;
    } else if (kind === 'antigravity') {
      const records = parseAntigravityUsageJsonl(text, item.parent, item.mtimeMs);
      fileCache.set(item.file, { mtimeMs: item.mtimeMs, size: item.size, records });
      allRecords.push(...records);
    } else {
      const records = parseDshUsageJsonl(text, item.parent, item.mtimeMs);
      fileCache.set(item.file, { mtimeMs: item.mtimeMs, size: item.size, records });
      allRecords.push(...records);
    }
  };

  for (const f of claudeFiles) await loadOrParse(f, 'claude');
  for (const f of codexFiles) await loadOrParse(f, 'codex');
  for (const f of dshFiles) await loadOrParse(f, 'dsh');
  for (const f of agyFiles) await loadOrParse(f, 'antigravity');

  return aggregateUsage(allRecords, now, newestCodexRl);
}
