// AI Agents deep cleanup: Codex, Claude, Antigravity, T3 Code, and DeepSeek/Paseo/Orca.
// Caches, updaters, rotated logs, failed installs and old temporary scratch files are safe;
// old versions and rebuildable build/node_modules outputs need a re-download or rebuild;
// old sessions, stale worktrees, attachments and VM disks are caution (never auto-ticked).
// Credentials, settings, histories, databases, skills, plugins, memories and user files are NEVER listed.
import { execFile } from 'node:child_process';
import { readdir, readFile, readlink, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Risk } from './catalog.ts';
import { plistStrings } from './apps.ts';

/** Which app must be closed before an item goes. */
export type Guard =
  | 'codex-app'
  | 'codex'
  | 'claude-app'
  | 'antigravity-app'
  | 't3-app'
  | 'orca-app'
  | 'paseo-app';

export type AgentCategory = 'codex' | 'claude' | 'antigravity' | 't3code' | 'agents';

export const AGENT_CATEGORIES = new Set<string>(['codex', 'claude', 'antigravity', 't3code', 'agents']);

export interface AgentTarget {
  rule: string; category: AgentCategory; risk: Risk; path: string; name: string;
  guard?: Guard;
  /** A git dir whose worktree list is pruned after this worktree is removed. */
  prune?: string;
}
export interface AgentDeps {
  now: number;
  /** Runs git and returns stdout, or null when git fails or is missing. */
  git: (args: string[]) => Promise<string | null>;
  /** The installed Codex desktop build (CFBundleVersion), or null when unknown. */
  codexBuild: number | null;
  /** Codex sessions older than this many days are offered. */
  sessionDays: number;
}
const DAY = 86_400_000;
/** Crash reports, attachments and staging older than this are abandoned. */
const ORPHAN_DAYS = 30;
/** Desktop logs and temporary scratch dumps from the last week stay for active work. */
const LOG_DAYS = 7;
/** A worktree untouched this long, clean and fully pushed or merged, may go as a whole. */
const WORKTREE_DAYS = 30;

const ELECTRON_CACHES = ['Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GraphiteDawnCache'];

const list = (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => []);
const info = (p: string) => stat(p).catch(() => null);
const older = async (p: string, days: number, now: number) => { const s = await info(p); return !!s && now - s.mtimeMs > days * DAY; };
/** Latest mtime across `p` and its direct children (prevents mistaking an active dir for stale). */
async function latestMtime(p: string): Promise<number | null> {
  const s = await info(p);
  if (!s) return null;
  let newest = s.mtimeMs;
  if (s.isDirectory()) {
    for (const e of await list(p)) {
      const cs = await info(path.join(p, e.name));
      if (cs && cs.mtimeMs > newest) newest = cs.mtimeMs;
    }
  }
  return newest;
}
const olderDeep = async (p: string, days: number, now: number) => {
  const m = await latestMtime(p);
  return m !== null && now - m > days * DAY;
};
/** Collects standard Electron caches at `<base>/<leaf>` and `<base>/Partitions/<part>/<leaf>`. */
async function electronCaches(base: string, label: string, leaves: readonly string[] = ELECTRON_CACHES): Promise<{ path: string; name: string }[]> {
  const found: { path: string; name: string }[] = [];
  for (const leaf of leaves) {
    const p = path.join(base, leaf);
    if (await info(p)) found.push({ path: p, name: `${label}/${leaf}` });
  }
  const partsDir = path.join(base, 'Partitions');
  for (const part of await list(partsDir)) {
    if (!part.isDirectory()) continue;
    for (const leaf of leaves) {
      const p = path.join(partsDir, part.name, leaf);
      if (await info(p)) found.push({ path: p, name: `${label}/${part.name}/${leaf}` });
    }
  }
  return found;
}
/** A `YYYY/MM/DD` (or `YYYY-MM-DD`) date, as local midnight. */
const dayOf = (y: string, m: string, d: string) => new Date(Number(y), Number(m) - 1, Number(d)).getTime();
const versionName = (s: string) => /^\d+(\.\d+)*$/.test(s);
const byVersion = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };
/** Version folders other than the active one and the newest one before it; all kept when the active one is unknown. */
async function oldVersions(root: string, active: string | null): Promise<string[]> {
  if (!active) return [];
  // Native installs keep each version as one file; bundled ones as a folder.
  const names = (await list(root)).filter(e => (e.isDirectory() || e.isFile()) && versionName(e.name)).map(e => e.name).sort(byVersion);
  if (!names.includes(active)) return [];
  const previous = names.filter(n => byVersion(n, active) < 0).pop();
  return names.filter(n => n !== active && n !== previous).map(n => path.join(root, n));
}

export async function codexTargets(home: string, deps: AgentDeps): Promise<{ targets: AgentTarget[]; worktrees: string[] }> {
  const out: AgentTarget[] = [], add = (t: Omit<AgentTarget, 'category'>) => out.push({ ...t, category: 'codex' });
  const lib = path.join(home, 'Library'), codex = path.join(home, '.codex');

  // Browser caches of the desktop app (Chromium Cache / Code Cache only).
  const caches = path.join(lib, 'Caches/Codex');
  const profiles = [path.join(caches, 'Default'), path.join(caches, 'codex-browser-app'),
    ...(await list(path.join(caches, 'Default/Partitions'))).filter(e => e.isDirectory()).map(e => path.join(caches, 'Default/Partitions', e.name))];
  for (const profile of profiles) for (const leaf of ['Cache', 'Code Cache']) {
    const p = path.join(profile, leaf);
    if (await info(p)) add({ rule: 'codex.browser-cache', risk: 'safe', path: p, name: `${path.basename(profile)}/${leaf}`, guard: 'codex-app' });
  }
  // Electron GPU/component caches inside Application Support/Codex.
  const appSupport = path.join(lib, 'Application Support/Codex');
  for (const leaf of [...ELECTRON_CACHES, 'component_crx_cache']) {
    const p = path.join(appSupport, leaf);
    if (await info(p)) add({ rule: 'codex.app-cache', risk: 'safe', path: p, name: `Codex/${leaf}`, guard: 'codex-app' });
  }
  // ~/.codex/cache (remote plugin catalog & app directory caches).
  const codexCache = path.join(codex, 'cache');
  for (const e of await list(codexCache)) {
    if (e.name.startsWith('.')) continue;
    add({ rule: 'codex.cache', risk: 'safe', path: path.join(codexCache, e.name), name: e.name });
  }
  // ~/.codex/.tmp leftover temporary plugin unpack dirs and git-* scratch dirs (never .lock files).
  const codexTmp = path.join(codex, '.tmp');
  for (const e of await list(codexTmp)) {
    if (e.name === 'plugins' || (e.isDirectory() && e.name.startsWith('git-'))) {
      add({ rule: 'codex.tmp', risk: 'safe', path: path.join(codexTmp, e.name), name: e.name });
    }
  }
  // Desktop logs by day: whole days older than a week.
  const logs = path.join(lib, 'Logs/com.openai.codex');
  for (const y of await list(logs)) for (const m of await list(path.join(logs, y.name))) for (const d of await list(path.join(logs, y.name, m.name))) {
    if (!/^\d{4}$/.test(y.name) || !/^\d{2}$/.test(m.name) || !/^\d{2}$/.test(d.name)) continue;
    if (deps.now - dayOf(y.name, m.name, d.name) > (LOG_DAYS + 1) * DAY)
      add({ rule: 'codex.logs', risk: 'safe', path: path.join(logs, y.name, m.name, d.name), name: `${y.name}-${m.name}-${d.name}` });
  }
  // Runtime installs that never finished: no runtime.json and no dependencies, or a temporary name.
  const runtimes = path.join(home, '.cache/codex-runtimes');
  for (const e of await list(runtimes)) {
    if (!e.isDirectory()) continue;
    const p = path.join(runtimes, e.name);
    const temporary = /^(tmp|temp|incomplete|partial)|(\.tmp|[.-]incomplete|\.partial)$/i.test(e.name);
    if (temporary || (!(await info(path.join(p, 'runtime.json'))) && !(await info(path.join(p, 'dependencies')))))
      add({ rule: 'codex.runtime-partial', risk: 'safe', path: p, name: e.name });
  }
  // Update packages Sparkle staged: superseded by the installed build; when either version is unknown, only old ones.
  const staging = path.join(lib, 'Caches/com.openai.codex/org.sparkle-project.Sparkle/Installation');
  for (const e of await list(staging)) {
    if (!e.isDirectory()) continue;
    const p = path.join(staging, e.name);
    const plist = (await list(p)).find(x => x.name.endsWith('.app'));
    const staged = plist ? Number(plistStrings(await readFile(path.join(p, plist.name, 'Contents/Info.plist'), 'utf8').catch(() => '')).CFBundleVersion) : NaN;
    const superseded = deps.codexBuild !== null && Number.isFinite(staged) ? staged <= deps.codexBuild : await older(p, ORPHAN_DAYS, deps.now);
    if (superseded) add({ rule: 'codex.update', risk: 'safe', path: p, name: e.name });
  }
  // Crash reports never uploaded, and marketplace staging, after a month.
  const pending = path.join(appSupport, 'Crashpad/pending');
  for (const e of await list(pending)) if (e.isFile() && await older(path.join(pending, e.name), ORPHAN_DAYS, deps.now))
    add({ rule: 'codex.crash', risk: 'safe', path: path.join(pending, e.name), name: e.name });
  for (const [dir, prefixes] of [['.tmp/bundled-marketplaces', ['openai-bundled.staging-']], ['.tmp/marketplaces/.staging', ['marketplace-upgrade-', 'marketplace-add-']]] as const) {
    const root = path.join(codex, dir);
    for (const e of await list(root)) if (prefixes.some(x => e.name.startsWith(x)) && await older(path.join(root, e.name), ORPHAN_DAYS, deps.now))
      add({ rule: 'codex.marketplace', risk: 'safe', path: path.join(root, e.name), name: e.name });
  }
  // Background service releases other than the current one and a pending auto-update.
  const daemon = path.join(codex, 'packages/app-server-daemon');
  const current = await realpath(path.join(daemon, 'current')).catch(() => null);
  if (current) {
    const pendingUpdate = (await readFile(path.join(daemon, 'auto-update-version'), 'utf8').catch(() => '')).trim();
    for (const e of await list(path.join(daemon, 'releases'))) {
      const p = path.join(daemon, 'releases', e.name);
      if (e.isDirectory() && p !== current && e.name !== pendingUpdate) add({ rule: 'codex.daemon', risk: 'review', path: p, name: e.name, guard: 'codex' });
    }
  }
  // Sessions: whole days older than the limit, and archived sessions dated before it.
  const cutoff = deps.now - deps.sessionDays * DAY, sessions = path.join(codex, 'sessions');
  for (const y of await list(sessions)) for (const m of await list(path.join(sessions, y.name))) for (const d of await list(path.join(sessions, y.name, m.name))) {
    if (/^\d{4}$/.test(y.name) && /^\d{2}$/.test(m.name) && /^\d{2}$/.test(d.name) && dayOf(y.name, m.name, d.name) + DAY < cutoff)
      add({ rule: 'codex.sessions', risk: 'caution', path: path.join(sessions, y.name, m.name, d.name), name: `${y.name}-${m.name}-${d.name}` });
  }
  const archived = path.join(codex, 'archived_sessions');
  for (const e of await list(archived)) {
    const m = /^rollout-(\d{4})-(\d{2})-(\d{2})T/.exec(e.name);
    if (e.isFile() && m && dayOf(m[1], m[2], m[3]) + DAY < cutoff) add({ rule: 'codex.archived', risk: 'caution', path: path.join(archived, e.name), name: e.name });
  }
  // Worktrees: stale and safe ones go whole; the rest are scanned for build output.
  const { stale, active } = await worktrees([path.join(codex, 'worktrees')], deps);
  for (const w of stale) add({ rule: 'codex.worktree', risk: 'caution', path: w.path, name: path.relative(path.join(codex, 'worktrees'), w.path), prune: w.gitDir });
  return { targets: out, worktrees: active };
}

/**
 * Agent worktrees (`<root>/<id>/<repo>` or `<root>/<name>`). One goes as a whole only when
 * nothing would be lost: no uncommitted change, HEAD on a remote branch or merged into the
 * main checkout, and no commit or change for a month. Anything git cannot answer stays.
 */
export async function worktrees(roots: string[], deps: AgentDeps): Promise<{ stale: { path: string; gitDir: string }[]; active: string[] }> {
  const stale: { path: string; gitDir: string }[] = [], active: string[] = [];
  const checkout = async (dir: string) => /^gitdir: /.test(await readFile(path.join(dir, '.git'), 'utf8').catch(() => ''));
  for (const root of roots) for (const e of await list(root)) {
    if (!e.isDirectory()) continue;
    const top = path.join(root, e.name);
    const inner = await checkout(top) ? [top] : (await Promise.all((await list(top)).filter(x => x.isDirectory()).map(async x => (await checkout(path.join(top, x.name)) ? path.join(top, x.name) : null)))).filter((x): x is string => !!x);
    if (!inner.length) { active.push(top); continue; }
    const verdicts = await Promise.all(inner.map(w => worktreeVerdict(w, deps)));
    // A single-checkout folder goes with its checkout; otherwise each checkout separately.
    if (inner.length === 1 && inner[0] !== top && verdicts[0]) stale.push({ path: top, gitDir: verdicts[0] });
    else inner.forEach((w, i) => verdicts[i] ? stale.push({ path: w, gitDir: verdicts[i]! }) : active.push(w));
    if (inner.length === 1 && inner[0] !== top && !verdicts[0]) active.push(inner[0]);
  }
  return { stale, active };
}
/** The main repository's git dir when the worktree may go, else null. */
async function worktreeVerdict(dir: string, deps: AgentDeps): Promise<string | null> {
  // Read-only: a plain `git status` rewrites the index, which would make every scanned worktree look fresh.
  const g = (...args: string[]) => deps.git(['--no-optional-locks', '-C', dir, ...args]);
  const common = (await g('rev-parse', '--path-format=absolute', '--git-common-dir'))?.trim();
  const own = (await g('rev-parse', '--path-format=absolute', '--git-dir'))?.trim();
  if (!common || !own) return null;
  const index = (await info(path.join(own, 'index')))?.mtimeMs ?? 0;
  const last = Number((await g('log', '-1', '--format=%ct'))?.trim()) * 1000;
  if (!last || deps.now - Math.max(last, index) < WORKTREE_DAYS * DAY) return null;
  if ((await g('status', '--porcelain', '--untracked-files=normal')) !== '') return null;
  // HEAD is safe when a remote branch has it, or the main checkout's HEAD contains it.
  const unpushed = await g('rev-list', '-n', '1', 'HEAD', '--not', '--remotes');
  if (unpushed === '') return common;
  const main = (await deps.git(['--git-dir', common, 'rev-parse', 'HEAD']))?.trim();
  if (main && (await g('merge-base', '--is-ancestor', 'HEAD', main)) !== null) return common;
  return null;
}

export async function claudeTargets(home: string, deps: AgentDeps): Promise<AgentTarget[]> {
  const out: AgentTarget[] = [], add = (t: Omit<AgentTarget, 'category'>) => out.push({ ...t, category: 'claude' });
  const lib = path.join(home, 'Library'), claude = path.join(home, '.claude');
  // The desktop app keeps its data in "Claude" (and "Claude-3p" for its other build).
  for (const base of ['Claude', 'Claude-3p'].map(b => path.join(lib, 'Application Support', b))) {
    for (const leaf of ELECTRON_CACHES) {
      const p = path.join(base, leaf);
      if (await info(p)) add({ rule: 'claude.desktop-cache', risk: 'safe', path: p, name: `${path.basename(base)}/${leaf}`, guard: 'claude-app' });
    }
    const pending = path.join(base, 'Crashpad/pending');
    for (const e of await list(pending)) if (e.isFile() && await older(path.join(pending, e.name), ORPHAN_DAYS, deps.now))
      add({ rule: 'claude.crash', risk: 'safe', path: path.join(pending, e.name), name: e.name });
    // Claude Code builds the desktop app carries: keep the one in use and the one before it.
    const active = (await readFile(path.join(base, 'claude-code-vm/.sdk-version'), 'utf8').catch(() => '')).trim();
    for (const dir of ['claude-code', 'claude-code-vm'])
      for (const p of await oldVersions(path.join(base, dir), versionName(active) ? active : null))
        add({ rule: 'claude.bundled', risk: 'review', path: p, name: `${dir} ${path.basename(p)}`, guard: 'claude-app' });
    // The Cowork virtual machine's disk: Claude unpacks it again from its download, but what was inside is gone.
    for (const e of await list(path.join(base, 'vm_bundles'))) {
      const p = path.join(base, 'vm_bundles', e.name, 'rootfs.img');
      if (e.isDirectory() && await info(p)) add({ rule: 'claude.vm', risk: 'caution', path: p, name: `${e.name}/rootfs.img`, guard: 'claude-app' });
    }
  }
  for (const dir of (await list(path.join(lib, 'Caches'))).filter(e => e.name.startsWith('com.anthropic.claudefordesktop')))
    for (const e of await list(path.join(lib, 'Caches', dir.name))) add({ rule: 'claude.desktop-cache', risk: 'safe', path: path.join(lib, 'Caches', dir.name, e.name), name: `${dir.name}/${e.name}`, guard: 'claude-app' });
  for (const dir of (await list(path.join(lib, 'Logs'))).filter(e => /^Claude(-3p)?$/.test(e.name)))
    for (const e of await list(path.join(lib, 'Logs', dir.name))) add({ rule: 'claude.logs', risk: 'safe', path: path.join(lib, 'Logs', dir.name, e.name), name: `${dir.name}/${e.name}` });
  // Claude Code's own cache (MCP logs and the like), as one row.
  const cliCache = path.join(lib, 'Caches/claude-cli-nodejs');
  if ((await list(cliCache)).length) add({ rule: 'claude.cli-cache', risk: 'safe', path: cliCache, name: '' });
  // Claude Code CLI ephemeral caches under ~/.claude (never touching settings.json, projects/, history.jsonl, CLAUDE.md).
  for (const [sub, rule] of [['paste-cache', 'claude.paste-cache'], ['shell-snapshots', 'claude.shell-snapshots'], ['debug', 'claude.debug']] as const) {
    const p = path.join(claude, sub);
    if ((await list(p)).length) add({ rule, risk: 'safe', path: p, name: '' });
  }
  // Old edit-history snapshots and backup files older than 30 days.
  const fileHist = path.join(claude, 'file-history');
  for (const e of await list(fileHist)) {
    const p = path.join(fileHist, e.name);
    if (await older(p, ORPHAN_DAYS, deps.now)) add({ rule: 'claude.file-history', risk: 'review', path: p, name: e.name });
  }
  const backups = path.join(claude, 'backups');
  for (const e of await list(backups)) {
    const p = path.join(backups, e.name);
    if (await older(p, ORPHAN_DAYS, deps.now)) add({ rule: 'claude.backups', risk: 'review', path: p, name: e.name });
  }
  // Native Claude Code installs: keep the version ~/.local/bin/claude points to and the one before it.
  const versions = path.join(home, '.local/share/claude/versions');
  const link = await readlink(path.join(home, '.local/bin/claude')).catch(() => null);
  const target = link ? path.resolve(path.join(home, '.local/bin'), link) : null;
  const active = target && path.dirname(target) === versions ? path.basename(target) : null;
  for (const p of await oldVersions(versions, active)) add({ rule: 'claude.cli-versions', risk: 'review', path: p, name: path.basename(p) });
  return out;
}

/** Antigravity & Gemini: desktop caches, logs, and >7d temporary scratch/media/task outputs across CLI, Desktop & T3 Code ACP. */
export async function antigravityTargets(home: string, deps: AgentDeps): Promise<AgentTarget[]> {
  const out: AgentTarget[] = [], add = (t: Omit<AgentTarget, 'category'>) => out.push({ ...t, category: 'antigravity' });
  const lib = path.join(home, 'Library');

  // Desktop Electron caches + macOS Caches for Antigravity & GeminiMacOS.
  const appBase = path.join(lib, 'Application Support/Antigravity');
  for (const leaf of ELECTRON_CACHES) {
    const p = path.join(appBase, leaf);
    if (await info(p)) add({ rule: 'antigravity.desktop-cache', risk: 'safe', path: p, name: `Antigravity/${leaf}`, guard: 'antigravity-app' });
  }
  for (const dir of (await list(path.join(lib, 'Caches'))).filter(e =>
    e.name.startsWith('com.google.antigravity') || e.name.startsWith('com.google.GeminiMacOS'),
  )) {
    const p = path.join(lib, 'Caches', dir.name);
    if (dir.isDirectory() && (await list(p)).length) {
      add({ rule: 'antigravity.app-cache', risk: 'safe', path: p, name: dir.name, guard: 'antigravity-app' });
    }
  }
  const geminiTmp = path.join(home, '.gemini/tmp');
  if ((await list(geminiTmp)).length) add({ rule: 'antigravity.tmp', risk: 'safe', path: geminiTmp, name: '' });

  // Collect every Antigravity runtime root (~/.gemini/antigravity*, T3 Code antigravity-acp, Orca).
  const agyRoots: { label: string; dir: string }[] = [
    { label: 'antigravity-cli', dir: path.join(home, '.gemini/antigravity-cli') },
    { label: 'antigravity', dir: path.join(home, '.gemini/antigravity') },
    { label: 'antigravity-acp', dir: path.join(home, '.gemini/antigravity-acp') },
  ];
  const t3Prov = path.join(home, '.t3/userdata/providers/antigravity');
  for (const hash of await list(t3Prov)) {
    if (!hash.isDirectory() || hash.name.startsWith('.')) continue;
    for (const sub of ['antigravity-acp', 'antigravity-cli']) {
      agyRoots.push({ label: `t3/${sub}`, dir: path.join(t3Prov, hash.name, sub) });
    }
  }

  for (const r of agyRoots) {
    if (!await info(r.dir)) continue;
    for (const [sub, rule] of [['log', 'antigravity.logs'], ['cache', 'antigravity.cache']] as const) {
      const p = path.join(r.dir, sub);
      if ((await list(p)).length) add({ rule, risk: 'safe', path: p, name: `${r.label}/${sub}` });
    }
    // Inside brain/<conv>: only touch >7d ephemeral scratch/, .system_generated/media, and .system_generated/tasks
    // when the conversation's transcript is ALSO >7d old — NEVER touch active conversations, transcripts or DBs!
    const brainDir = path.join(r.dir, 'brain');
    for (const conv of await list(brainDir)) {
      if (!conv.isDirectory() || conv.name.startsWith('.')) continue;
      const convDir = path.join(brainDir, conv.name);
      const transcript = await info(path.join(convDir, '.system_generated/logs/transcript.jsonl'));
      if (transcript && deps.now - transcript.mtimeMs <= LOG_DAYS * DAY) continue;
      const shortId = conv.name.slice(0, 8);
      const scratch = path.join(convDir, 'scratch');
      if (await olderDeep(scratch, LOG_DAYS, deps.now)) {
        add({ rule: 'antigravity.scratch', risk: 'safe', path: scratch, name: `${r.label}/${shortId}/scratch` });
      }
      const media = path.join(convDir, '.system_generated/media');
      if (await olderDeep(media, LOG_DAYS, deps.now)) {
        add({ rule: 'antigravity.media', risk: 'review', path: media, name: `${r.label}/${shortId}/media` });
      }
      const tasks = path.join(convDir, '.system_generated/tasks');
      if (await olderDeep(tasks, LOG_DAYS, deps.now)) {
        add({ rule: 'antigravity.task-logs', risk: 'safe', path: tasks, name: `${r.label}/${shortId}/tasks` });
      }
      const steps = path.join(convDir, '.system_generated/steps');
      if (await olderDeep(steps, LOG_DAYS, deps.now)) {
        add({ rule: 'antigravity.task-logs', risk: 'safe', path: steps, name: `${r.label}/${shortId}/steps` });
      }
    }
  }
  return out;
}

/** T3 Code: updater installers, logs, browser/temp caches, stale worktrees & worktree build output, and >30d attachments. */
export async function t3CodeTargets(home: string, deps: AgentDeps): Promise<{ targets: AgentTarget[]; worktrees: string[] }> {
  const out: AgentTarget[] = [], add = (t: Omit<AgentTarget, 'category'>) => out.push({ ...t, category: 't3code' });
  const lib = path.join(home, 'Library'), t3 = path.join(home, '.t3'), ud = path.join(t3, 'userdata');

  // Auto-updater cache (often 400-500 MB), macOS Caches, and Electron caches (often 1+ GB in t3code-v2).
  const updater = path.join(lib, 'Caches/t3code-updater');
  if ((await list(updater)).length) add({ rule: 't3code.updater', risk: 'safe', path: updater, name: '' });
  for (const dir of (await list(path.join(lib, 'Caches'))).filter(e => e.name.startsWith('com.t3tools.t3code'))) {
    const p = path.join(lib, 'Caches', dir.name);
    if (dir.isDirectory() && (await list(p)).length) add({ rule: 't3code.app-cache', risk: 'safe', path: p, name: dir.name, guard: 't3-app' });
  }
  for (const appDir of ['t3code-v2', 't3code', 'T3 Code']) {
    for (const hit of await electronCaches(path.join(lib, 'Application Support', appDir), appDir)) {
      add({ rule: 't3code.app-cache', risk: 'safe', path: hit.path, name: hit.name, guard: 't3-app' });
    }
  }
  // Rotated trace logs (e.g. desktop.trace.ndjson.1..10) & >7d provider logs (never live logs or statev2.sqlite).
  const logs = path.join(ud, 'logs');
  for (const e of await list(logs)) {
    const p = path.join(logs, e.name);
    if (e.isFile() && /\.(ndjson|log)\.\d+$/.test(e.name)) {
      add({ rule: 't3code.logs', risk: 'safe', path: p, name: e.name });
    } else if (e.isDirectory() && e.name === 'provider') {
      for (const pe of await list(p)) {
        const pp = path.join(p, pe.name);
        if (await older(pp, LOG_DAYS, deps.now)) add({ rule: 't3code.logs', risk: 'safe', path: pp, name: `provider/${pe.name}` });
      }
    }
  }
  for (const [p, name] of [
    [path.join(t3, 'caches'), 'caches'],
    [path.join(ud, 'browser-artifacts'), 'browser-artifacts'],
    [path.join(ud, 'server-browser'), 'server-browser'],
    [path.join(ud, 'antigravity-tmp'), 'antigravity-tmp'],
  ] as const) {
    if ((await list(p)).length) add({ rule: 't3code.temp', risk: 'safe', path: p, name });
  }
  // Attachments older than 30 days (caution — never auto-ticked).
  const attachments = path.join(ud, 'attachments');
  for (const e of await list(attachments)) {
    const p = path.join(attachments, e.name);
    if (await older(p, ORPHAN_DAYS, deps.now)) add({ rule: 't3code.attachments', risk: 'caution', path: p, name: e.name });
  }
  // Worktrees under ~/.t3/worktrees.
  const { stale, active } = await worktrees([path.join(t3, 'worktrees')], deps);
  for (const w of stale) add({ rule: 't3code.worktree', risk: 'caution', path: w.path, name: path.relative(path.join(t3, 'worktrees'), w.path), prune: w.gitDir });
  return { targets: out, worktrees: active };
}

/** Other AI Agent tools: DeepSeek Harness (dsh), Paseo, and Orca updaters, caches, logs, rebuildable profile node_modules & stale worktrees. */
export async function otherAgentTargets(home: string, deps: AgentDeps): Promise<{ targets: AgentTarget[]; worktrees: string[] }> {
  const out: AgentTarget[] = [], add = (t: Omit<AgentTarget, 'category'>) => out.push({ ...t, category: 'agents' });
  const lib = path.join(home, 'Library');

  // Auto-updater caches (often 350-550 MB each!).
  for (const [dir, rule] of [
    ['Caches/orca-updater', 'agents.orca-updater'],
    ['Caches/@getpaseodesktop-updater', 'agents.paseo-updater'],
  ] as const) {
    const p = path.join(lib, dir);
    if ((await list(p)).length) add({ rule, risk: 'safe', path: p, name: '' });
  }
  for (const dir of (await list(path.join(lib, 'Caches'))).filter(e =>
    e.name.startsWith('com.stablyai.orca') || e.name.startsWith('sh.paseo.desktop') || e.name === 'cursor-compile-cache',
  )) {
    const p = path.join(lib, 'Caches', dir.name);
    if (dir.isDirectory() && (await list(p)).length) {
      add({ rule: 'agents.app-cache', risk: 'safe', path: p, name: dir.name });
    }
  }
  // Orca Electron caches & logs.
  const orcaBase = path.join(lib, 'Application Support/orca');
  for (const hit of await electronCaches(orcaBase, 'Orca')) {
    add({ rule: 'agents.orca-cache', risk: 'safe', path: hit.path, name: hit.name, guard: 'orca-app' });
  }
  const orcaLogs = path.join(orcaBase, 'logs');
  if ((await list(orcaLogs)).length) add({ rule: 'agents.orca-cache', risk: 'safe', path: orcaLogs, name: 'Orca/logs' });
  // Paseo Electron caches, rotated daemon logs, caches, plugin backups, and >30d uploads.
  for (const hit of await electronCaches(path.join(lib, 'Application Support/Paseo'), 'Paseo')) {
    add({ rule: 'agents.paseo-cache', risk: 'safe', path: hit.path, name: hit.name, guard: 'paseo-app' });
  }
  const paseo = path.join(home, '.paseo');
  for (const e of await list(paseo)) {
    if (e.isFile() && /^\d{8}-\d{4}-\d{2}-daemon\.log$/.test(e.name)) {
      add({ rule: 'agents.paseo-logs', risk: 'safe', path: path.join(paseo, e.name), name: e.name });
    }
  }
  for (const sub of ['cache', 'plugin-backups']) {
    const p = path.join(paseo, sub);
    if ((await list(p)).length) add({ rule: 'agents.paseo-cache', risk: 'safe', path: p, name: `Paseo/${sub}` });
  }
  const uploads = path.join(paseo, 'uploads');
  for (const e of await list(uploads)) {
    const p = path.join(uploads, e.name);
    if (await older(p, ORPHAN_DAYS, deps.now)) add({ rule: 'agents.paseo-uploads', risk: 'caution', path: p, name: e.name });
  }
  // DeepSeek Harness logs, telemetry, and rebuildable profile node_modules (never sessions/ or .credentials.yaml).
  const dsh = path.join(home, '.dsh');
  for (const sub of ['logs', 'telemetry']) {
    const p = path.join(dsh, sub);
    if ((await list(p)).length) add({ rule: 'agents.dsh-logs', risk: 'safe', path: p, name: `DSH/${sub}` });
  }
  const dshProfiles = path.join(dsh, 'profiles');
  for (const prof of await list(dshProfiles)) {
    if (!prof.isDirectory()) continue;
    const nm = path.join(dshProfiles, prof.name, 'node_modules');
    if (await info(nm)) add({ rule: 'agents.dsh-modules', risk: 'review', path: nm, name: `DSH ${prof.name}/node_modules` });
  }
  // Orca worktrees (~/orca/workspaces).
  const orcaWs = path.join(home, 'orca/workspaces');
  const { stale, active } = await worktrees([orcaWs], deps);
  for (const w of stale) add({ rule: 'agents.orca-worktree', risk: 'caution', path: w.path, name: path.relative(orcaWs, w.path), prune: w.gitDir });
  return { targets: out, worktrees: active };
}

/** Which guarded apps run now, from one process listing; unknown counts as running. */
export function running(): Promise<Set<Guard>> {
  return new Promise(resolve => execFile('/bin/ps', ['-axo', 'comm='], { maxBuffer: 8 * 1024 * 1024 }, (error, out) => {
    if (error) return resolve(new Set(['codex-app', 'codex', 'claude-app', 'antigravity-app', 't3-app', 'orca-app', 'paseo-app']));
    const set = new Set<Guard>();
    for (const line of out.split('\n')) {
      if (/\/(ChatGPT|Codex)\.app\//.test(line)) set.add('codex-app').add('codex');
      else if (path.basename(line.trim()) === 'codex') set.add('codex');
      if (/\/Claude\.app\//.test(line)) set.add('claude-app');
      if (/\/Antigravity(\s+[^/]*)?\.app\//i.test(line)) set.add('antigravity-app');
      if (/\/T3\s*Code(\s*\([^)]*\))?\.app\//i.test(line)) set.add('t3-app');
      if (/\/Orca(\s+[^/]*)?\.app\//i.test(line)) set.add('orca-app');
      if (/\/Paseo(\s+[^/]*)?\.app\//i.test(line)) set.add('paseo-app');
    }
    resolve(set);
  }));
}
/** The installed Codex desktop build: ChatGPT.app now carries it (bundle id com.openai.codex), Codex.app before. */
export async function codexBuild(home: string): Promise<number | null> {
  for (const app of ['/Applications/ChatGPT.app', '/Applications/Codex.app', path.join(home, 'Applications/ChatGPT.app'), path.join(home, 'Applications/Codex.app')]) {
    const xml = await new Promise<string>(resolve => execFile('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', path.join(app, 'Contents/Info.plist')], (e, out) => resolve(e ? '' : out)));
    const info = plistStrings(xml);
    if (info.CFBundleIdentifier === 'com.openai.codex' && /^\d+$/.test(info.CFBundleVersion ?? '')) return Number(info.CFBundleVersion);
  }
  return null;
}
/** Whether a real git is installed: without the command line tools /usr/bin/git only asks to install them. */
let gitInstalled: Promise<boolean> | null = null;
function hasGit(): Promise<boolean> {
  gitInstalled ??= (async () => {
    const dir = await new Promise<string>(resolve => execFile('/usr/bin/xcode-select', ['-p'], (error, out) => resolve(error ? '' : out.trim())));
    return !!dir && !!(await info(path.join(dir, 'usr/bin/git')));
  })();
  return gitInstalled;
}
/** git, or null when it fails or is not installed. */
export async function git(args: string[]): Promise<string | null> {
  if (!(await hasGit())) return null;
  return new Promise(resolve => execFile('/usr/bin/git', ['-c', 'core.fsmonitor=false', ...args], { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
    (error, out) => resolve(error ? null : out.trim())));
}
