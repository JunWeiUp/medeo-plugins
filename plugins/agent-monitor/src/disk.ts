// Disk governance scanner: Agent storage footprints, git worktree audit, rebuildable build caches, and volume space.
import { execFile } from 'node:child_process';
import { lstat, readdir, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { discoverClaudeConfigDirs } from './claude-paths.ts';
import type {
  AgentDiskEntry,
  AgentFamily,
  BuildArtifactEntry,
  CleanerCategory,
  DiskGovernanceState,
  WorktreeEntry,
} from './types.ts';

export const EMPTY_DISK: DiskGovernanceState = {
  scannedAt: null,
  totalAgentBytes: 0,
  totalWorktreeBytes: 0,
  totalArtifactBytes: 0,
  staleWorktreeCount: 0,
  agents: [],
  worktrees: [],
  artifacts: [],
  diskFreeBytes: null,
  diskTotalBytes: null,
};

export interface ParsedWorktree {
  path: string;
  head: string;
  branch: string;
  bare: boolean;
  detached: boolean;
}

const STALE_WORKTREE_MS = 7 * 24 * 60 * 60_000;

const runExec = (cmd: string, args: string[], cwd?: string, timeout = 8000) =>
  new Promise<string>((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 8 << 20 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });

/** Parses `git worktree list --porcelain` output into structured entries. */
export function parseWorktreePorcelain(stdout: string): ParsedWorktree[] {
  const blocks = stdout.trim().split(/\r?\n\r?\n+/).filter(Boolean);
  const out: ParsedWorktree[] = [];
  for (const block of blocks) {
    let wtPath = '';
    let head = '';
    let branch = '';
    let bare = false;
    let detached = false;
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) wtPath = line.slice('worktree '.length).trim();
      else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length).trim().slice(0, 10);
      else if (line.startsWith('branch ')) branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
      else if (line === 'bare') bare = true;
      else if (line === 'detached') detached = true;
    }
    if (wtPath) {
      out.push({
        path: wtPath,
        head,
        branch: branch || (detached ? `detached@${head || 'HEAD'}` : bare ? '(bare)' : 'HEAD'),
        bare,
        detached,
      });
    }
  }
  return out;
}

/** Measures directory size via `du -sk` (fast native macOS block count) with fallback to shallow Node walk. */
async function measureBytes(dir: string, timeout = 5000): Promise<number> {
  const out = await runExec('/usr/bin/du', ['-sk', dir], undefined, timeout);
  const m = /^\s*(\d+)/.exec(out);
  if (m) return Number(m[1]) * 1024;
  return walkSizeFallback(dir, 3);
}

async function walkSizeFallback(dir: string, maxDepth: number, depth = 0): Promise<number> {
  if (depth > maxDepth) return 0;
  const st = await lstat(dir).catch(() => null);
  if (!st || st.isSymbolicLink()) return 0;
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  let total = 0;
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile()) {
      const fs = await lstat(full).catch(() => null);
      if (fs) total += fs.size;
    } else if (e.isDirectory()) {
      total += await walkSizeFallback(full, maxDepth, depth + 1);
    }
  }
  return total;
}

interface AgentLocationSpec {
  id: string;
  family: AgentFamily;
  label: string;
  relPath: string;
  cleanerCategory: CleanerCategory | null;
}

const AGENT_STORAGE_SPECS: AgentLocationSpec[] = [
  { id: 't3-home', family: 'antigravity', label: 'T3 Code & Antigravity (~/.t3)', relPath: '.t3', cleanerCategory: 't3code' },
  { id: 'claude-home', family: 'claude', label: 'Claude Code (~/.claude)', relPath: '.claude', cleanerCategory: 'claude' },
  { id: 'claude-app', family: 'claude', label: 'Claude Desktop Support', relPath: 'Library/Application Support/Claude', cleanerCategory: 'claude' },
  { id: 'claude-app-3p', family: 'claude', label: 'Claude Desktop (3p) Support', relPath: 'Library/Application Support/Claude-3p', cleanerCategory: 'claude' },
  { id: 'codex-home', family: 'codex', label: 'Codex (~/.codex)', relPath: '.codex', cleanerCategory: 'codex' },
  { id: 'codex-app', family: 'codex', label: 'Codex App Support', relPath: 'Library/Application Support/Codex', cleanerCategory: 'codex' },
  { id: 'gemini-home', family: 'antigravity', label: 'Antigravity / Gemini (~/.gemini)', relPath: '.gemini', cleanerCategory: 'antigravity' },
  { id: 'dsh-home', family: 'deepseek', label: 'DeepSeek Harness (~/.dsh)', relPath: '.dsh', cleanerCategory: 'agents' },
  { id: 'paseo-home', family: 'other', label: 'Paseo (~/.paseo)', relPath: '.paseo', cleanerCategory: 'agents' },
  { id: 'cursor-home', family: 'cursor', label: 'Cursor (~/.cursor)', relPath: '.cursor', cleanerCategory: 'agents' },
  { id: 'cursor-app', family: 'cursor', label: 'Cursor App Support', relPath: 'Library/Application Support/Cursor', cleanerCategory: 'agents' },
  { id: 'opencode-home', family: 'opencode', label: 'OpenCode (~/.local/share/opencode)', relPath: '.local/share/opencode', cleanerCategory: null },
];

async function scanAgentDiskEntries(home: string): Promise<AgentDiskEntry[]> {
  const defaultClaude = path.resolve(home, '.claude');
  const extraClaudeDirs = (await discoverClaudeConfigDirs(home)).filter(d => d !== defaultClaude);
  const specs: AgentLocationSpec[] = [
    ...AGENT_STORAGE_SPECS,
    ...extraClaudeDirs.map(d => {
      const name = path.basename(d);
      return {
        id: `claude-extra:${name}`,
        family: 'claude' as AgentFamily,
        label: `Claude Code (~/${name})`,
        relPath: name,
        cleanerCategory: 'claude' as CleanerCategory,
      };
    }),
  ];

  const results = await Promise.all(
    specs.map(async (spec): Promise<AgentDiskEntry> => {
      const fullPath = path.join(home, spec.relPath);
      const st = await stat(fullPath).catch(() => null);
      if (!st) {
        return {
          id: spec.id,
          family: spec.family,
          label: spec.label,
          path: fullPath,
          bytes: 0,
          exists: false,
          cleanerCategory: spec.cleanerCategory,
        };
      }
      const bytes = await measureBytes(fullPath, 6000);
      return {
        id: spec.id,
        family: spec.family,
        label: spec.label,
        path: fullPath,
        bytes,
        exists: true,
        cleanerCategory: spec.cleanerCategory,
      };
    }),
  );
  return results.filter(r => r.exists && r.bytes > 0).sort((a, b) => b.bytes - a.bytes);
}

/** Discovers git repository roots inside configured project roots and active agent working directories. */
async function discoverGitRepos(roots: string[], activeCwds: string[]): Promise<string[]> {
  const candidates = new Set<string>();
  for (const cwd of activeCwds) {
    if (!cwd || !path.isAbsolute(cwd)) continue;
    const top = (await runExec('/usr/bin/git', ['rev-parse', '--show-toplevel'], cwd, 2500)).trim();
    if (top) candidates.add(top);
  }

  const visit = async (dir: string, depth: number) => {
    if (depth > 2 || candidates.size >= 40) return;
    const gitMarker = await lstat(path.join(dir, '.git')).catch(() => null);
    if (gitMarker) {
      candidates.add(dir);
      return;
    }
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'target' || e.name === 'build') {
        continue;
      }
      await visit(path.join(dir, e.name), depth + 1);
    }
  };

  for (const root of roots) {
    if (root && path.isAbsolute(root)) await visit(root, 0);
  }
  return [...candidates];
}

function matchesAnyCwd(targetPath: string, activeCwds: string[]): boolean {
  const prefix = targetPath.endsWith('/') ? targetPath : `${targetPath}/`;
  return activeCwds.some(c => c === targetPath || c.startsWith(prefix));
}

async function scanWorktrees(repoRoots: string[], activeCwds: string[], now: number): Promise<WorktreeEntry[]> {
  const seen = new Set<string>();
  const entries: WorktreeEntry[] = [];

  for (const repoRoot of repoRoots) {
    const out = await runExec('/usr/bin/git', ['worktree', 'list', '--porcelain'], repoRoot, 4000);
    if (!out.trim()) continue;
    const parsed = parseWorktreePorcelain(out);
    if (!parsed.length) continue;
    const mainPath = parsed[0].path;
    const repoName = path.basename(mainPath);

    // Only measure extra worktrees plus the main repo if it actually has linked worktrees.
    const includeMain = parsed.length > 1;
    for (let i = 0; i < parsed.length; i++) {
      const wt = parsed[i];
      const isMain = i === 0;
      if (isMain && !includeMain) continue;
      if (seen.has(wt.path)) continue;
      seen.add(wt.path);

      const st = await stat(wt.path).catch(() => null);
      if (!st) continue;
      const activeAgent = matchesAnyCwd(wt.path, activeCwds);
      const statusOut = await runExec('/usr/bin/git', ['status', '--porcelain', '--untracked-files=no'], wt.path, 2500);
      const dirty = statusOut.trim().length > 0;
      const modifiedAt = Math.round(st.mtimeMs);
      const stale = !isMain && !activeAgent && now - modifiedAt >= STALE_WORKTREE_MS;
      const bytes = isMain ? 0 : await measureBytes(wt.path, 5000);

      entries.push({
        id: `wt:${wt.path}`,
        repoRoot: mainPath,
        repoName,
        path: wt.path,
        branch: wt.branch,
        head: wt.head,
        isMain,
        dirty,
        stale,
        activeAgent,
        bytes,
        modifiedAt,
      });
    }
  }

  return entries.sort((a, b) => Number(b.stale) - Number(a.stale) || b.bytes - a.bytes);
}

const ARTIFACT_DIRS = [
  { name: 'target', kind: 'Rust target/' },
  { name: 'node_modules', kind: 'node_modules' },
  { name: 'build', kind: 'build/' },
  { name: 'dist', kind: 'dist/' },
  { name: '.next', kind: 'Next.js .next/' },
  { name: '.turbo', kind: 'Turbo cache' },
];

async function scanBuildArtifacts(repoRoots: string[]): Promise<BuildArtifactEntry[]> {
  const out: BuildArtifactEntry[] = [];
  for (const repo of repoRoots.slice(0, 24)) {
    const repoName = path.basename(repo);
    for (const spec of ARTIFACT_DIRS) {
      const full = path.join(repo, spec.name);
      const st = await lstat(full).catch(() => null);
      if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
      const bytes = await measureBytes(full, 4000);
      if (bytes < 32 * 1024 * 1024) continue; // Only surface >= 32 MB rebuildable caches.
      out.push({
        id: `art:${full}`,
        repoName,
        kind: spec.kind,
        path: full,
        bytes,
        modifiedAt: Math.round(st.mtimeMs),
      });
    }
  }
  return out.sort((a, b) => b.bytes - a.bytes).slice(0, 20);
}

export async function collectDiskGovernance(opts: {
  home: string;
  projectRoots: string[];
  activeCwds: string[];
  now?: number;
}): Promise<DiskGovernanceState> {
  const now = opts.now ?? Date.now();
  const [agents, vol, repoRoots] = await Promise.all([
    scanAgentDiskEntries(opts.home),
    statfs(opts.home).then(
      s => ({ free: s.bavail * s.bsize, total: s.blocks * s.bsize }),
      () => ({ free: null, total: null }),
    ),
    discoverGitRepos(opts.projectRoots, opts.activeCwds),
  ]);

  const [worktrees, artifacts] = await Promise.all([
    scanWorktrees(repoRoots, opts.activeCwds, now),
    scanBuildArtifacts(repoRoots),
  ]);

  const totalAgentBytes = agents.reduce((acc, a) => acc + a.bytes, 0);
  const totalWorktreeBytes = worktrees.filter(w => !w.isMain).reduce((acc, w) => acc + w.bytes, 0);
  const totalArtifactBytes = artifacts.reduce((acc, a) => acc + a.bytes, 0);
  const staleWorktreeCount = worktrees.filter(w => w.stale).length;

  return {
    scannedAt: now,
    totalAgentBytes,
    totalWorktreeBytes,
    totalArtifactBytes,
    staleWorktreeCount,
    agents,
    worktrees,
    artifacts,
    diskFreeBytes: vol.free,
    diskTotalBytes: vol.total,
  };
}
