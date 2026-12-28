// Shared read-only path discovery for Claude Code (multi-account) and Claude Desktop / Cowork (standard + 3p).
// Strictly read-only: NEVER opens config.json (oauth:tokenCache) or any credential files.
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const EXTRA_CLAUDE_DIR_RE = /^\.claude[-_][A-Za-z0-9._-]+$/;
const CLAUDE_DESKTOP_NAMES = ['Claude', 'Claude-3p'] as const;
/** Sub-folder of an account folder where Claude Desktop 19.x also stores local Cowork session records. */
export const COWORK_AGENT_SUBDIR = 'agent';

/** Returns both legacy `<acctDir>` and Claude Desktop 19.x `<acctDir>/agent` record directories. */
export function coworkRecordDirs(acctDir: string): string[] {
  return [acctDir, path.join(acctDir, COWORK_AGENT_SUBDIR)];
}

export interface ClaudeAccountDir {
  appDir: string;
  appName: 'Claude' | 'Claude-3p';
  orgId: string;
  accountId: string;
  dir: string;
}

export interface CoworkSpaceInfo {
  id: string;
  name: string;
  folder: string | null;
}

export interface CoworkTranscripts {
  sessionDir: string | null;
  auditFile: string | null;
  cliFile: string | null;
  cliSubagentsDir: string | null;
}

async function isDir(p: string): Promise<boolean> {
  const st = await stat(p).catch(() => null);
  return Boolean(st?.isDirectory());
}

async function isFile(p: string): Promise<boolean> {
  const st = await stat(p).catch(() => null);
  return Boolean(st?.isFile());
}

/** Discovers `~/.claude` plus any sibling multi-account `~/.claude-*` / `~/.claude_*` config directories. */
export async function discoverClaudeConfigDirs(home: string): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (dir: string) => {
    const resolved = path.resolve(dir);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
  };

  const defaultDir = path.join(home, '.claude');
  if (await isDir(defaultDir)) add(defaultDir);

  const entries = await readdir(home, { withFileTypes: true }).catch(() => []);
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory() || !EXTRA_CLAUDE_DIR_RE.test(e.name)) continue;
    const dir = path.join(home, e.name);
    const [hasProjects, hasInnerJson, hasSiblingJson] = await Promise.all([
      isDir(path.join(dir, 'projects')),
      isFile(path.join(dir, '.claude.json')),
      isFile(path.join(home, `${e.name}.json`)),
    ]);
    if (hasProjects || hasInnerJson || hasSiblingJson) add(dir);
  }
  return out;
}

/** Discovers Claude Desktop data directories (`Claude` and `Claude-3p` gateway mode). */
export async function discoverClaudeDesktopDataDirs(home: string): Promise<{ name: 'Claude' | 'Claude-3p'; dir: string }[]> {
  const appSupport = path.join(home, 'Library', 'Application Support');
  const out: { name: 'Claude' | 'Claude-3p'; dir: string }[] = [];
  for (const name of CLAUDE_DESKTOP_NAMES) {
    const dir = path.join(appSupport, name);
    if (await isDir(dir)) out.push({ name, dir });
  }
  return out;
}

/** Lists `<org>/<account>` directories under `local-agent-mode-sessions` or `claude-code-sessions`. */
export async function listClaudeDesktopAccountDirs(
  home: string,
  subDir: 'local-agent-mode-sessions' | 'claude-code-sessions',
): Promise<ClaudeAccountDir[]> {
  const roots = await discoverClaudeDesktopDataDirs(home);
  const out: ClaudeAccountDir[] = [];
  const seen = new Set<string>();

  for (const root of roots) {
    const base = path.join(root.dir, subDir);
    const orgEntries = await readdir(base, { withFileTypes: true }).catch(() => []);
    for (const org of orgEntries) {
      if (!org.isDirectory() || org.name.startsWith('.') || org.name === 'skills-plugin' || org.name === 'plugin-cache') continue;
      const orgPath = path.join(base, org.name);
      const acctEntries = await readdir(orgPath, { withFileTypes: true }).catch(() => []);
      for (const acct of acctEntries) {
        if (!acct.isDirectory() || acct.name.startsWith('.')) continue;
        const dir = path.join(orgPath, acct.name);
        if (seen.has(dir)) continue;
        seen.add(dir);
        out.push({ appDir: root.dir, appName: root.name, orgId: org.name, accountId: acct.name, dir });
      }
    }
  }
  return out;
}

/** Locates a Cowork session's folder (`local_<uuid>/` or newer 8-hex-char `<short8>/`). */
export async function findCoworkSessionDir(acctDir: string, stem: string): Promise<string | null> {
  const direct = path.join(acctDir, stem);
  if (await isDir(direct)) return direct;
  const m = /^local_([0-9a-f]{8})-/i.exec(stem);
  if (m) {
    const shortDir = path.join(acctDir, m[1]);
    if (await isDir(shortDir)) return shortDir;
  }
  return null;
}

/** Resolves `audit.jsonl` and `.claude/projects/<dir>/<cliSessionId>.jsonl` (+ `subagents/`) for a Cowork session. */
export async function resolveCoworkTranscripts(
  recordDir: string,
  stem: string,
  cliSessionId: string | null,
  explicitTranscriptPath?: string | null,
  fallbackAcctDir?: string | null,
): Promise<CoworkTranscripts> {
  let sessionDir = await findCoworkSessionDir(recordDir, stem);
  if (!sessionDir && fallbackAcctDir && fallbackAcctDir !== recordDir) {
    sessionDir = await findCoworkSessionDir(fallbackAcctDir, stem);
  }
  let auditFile: string | null = null;

  if (explicitTranscriptPath && (await isFile(explicitTranscriptPath))) {
    auditFile = explicitTranscriptPath;
  }
  if (!auditFile) {
    const siblingJsonl = path.join(recordDir, `${stem}.jsonl`);
    if (await isFile(siblingJsonl)) auditFile = siblingJsonl;
  }
  if (!auditFile && fallbackAcctDir && fallbackAcctDir !== recordDir) {
    const fallbackSibling = path.join(fallbackAcctDir, `${stem}.jsonl`);
    if (await isFile(fallbackSibling)) auditFile = fallbackSibling;
  }
  if (!auditFile && sessionDir) {
    for (const name of ['audit.jsonl', 'transcript.jsonl', 'messages.jsonl']) {
      const cand = path.join(sessionDir, name);
      if (await isFile(cand)) {
        auditFile = cand;
        break;
      }
    }
  }

  let cliFile: string | null = null;
  let cliSubagentsDir: string | null = null;
  if (sessionDir) {
    const projectsRoot = path.join(sessionDir, '.claude', 'projects');
    const projDirs = await readdir(projectsRoot, { withFileTypes: true }).catch(() => []);
    const safeCli = cliSessionId && /^[\w-]+$/.test(cliSessionId) ? cliSessionId : null;

    if (safeCli) {
      for (const pd of projDirs) {
        if (!pd.isDirectory() || pd.name.startsWith('.')) continue;
        const cand = path.join(projectsRoot, pd.name, `${safeCli}.jsonl`);
        const subCand = path.join(projectsRoot, pd.name, safeCli, 'subagents');
        const [hasFile, hasSub] = await Promise.all([isFile(cand), isDir(subCand)]);
        if (hasFile) cliFile = cand;
        if (hasSub) cliSubagentsDir = subCand;
        if (hasFile || hasSub) break;
      }
    }

    // Fallback when cliSessionId was not flushed to local_<id>.json yet: pick newest .jsonl or subagents dir in .claude/projects/*/.
    if (!cliFile || !cliSubagentsDir) {
      let newest: { file: string; mtimeMs: number; subagentsDir: string } | null = null;
      for (const pd of projDirs) {
        if (!pd.isDirectory() || pd.name.startsWith('.')) continue;
        const dirPath = path.join(projectsRoot, pd.name);
        const files = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
        for (const f of files) {
          if (f.isFile() && f.name.endsWith('.jsonl')) {
            const full = path.join(dirPath, f.name);
            const st = await stat(full).catch(() => null);
            if (st && (!newest || st.mtimeMs > newest.mtimeMs)) {
              newest = {
                file: full,
                mtimeMs: st.mtimeMs,
                subagentsDir: path.join(dirPath, path.basename(f.name, '.jsonl'), 'subagents'),
              };
            }
          } else if (!cliSubagentsDir && f.isDirectory() && !f.name.startsWith('.')) {
            const subCand = path.join(dirPath, f.name, 'subagents');
            if (await isDir(subCand)) cliSubagentsDir = subCand;
          }
        }
      }
      if (newest) {
        if (!cliFile) cliFile = newest.file;
        if (!cliSubagentsDir && (await isDir(newest.subagentsDir))) cliSubagentsDir = newest.subagentsDir;
      }
    }
  }

  return { sessionDir, auditFile, cliFile, cliSubagentsDir };
}

/** Loads Cowork space (project) names & primary folders from `<acctDir>/spaces.json` and `<acctDir>/spaces/`. */
export async function loadCoworkSpacesMap(acctDir: string): Promise<Map<string, CoworkSpaceInfo>> {
  const map = new Map<string, CoworkSpaceInfo>();
  const indexFile = path.join(acctDir, 'spaces.json');
  const raw = await readFile(indexFile, 'utf8').catch(() => '');
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { spaces?: unknown[] };
      if (Array.isArray(parsed?.spaces)) {
        for (const sp of parsed.spaces) {
          if (!sp || typeof sp !== 'object') continue;
          const obj = sp as Record<string, unknown>;
          const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : null;
          if (!id) continue;
          let folder: string | null = null;
          if (Array.isArray(obj.folders)) {
            for (const f of obj.folders) {
              const p = typeof f === 'string' ? f : (f && typeof f === 'object' && typeof (f as Record<string, unknown>).path === 'string' ? String((f as Record<string, unknown>).path) : null);
              if (p && p.trim()) { folder = p.trim(); break; }
            }
          }
          if (!folder && typeof obj.folder === 'string' && obj.folder.trim()) folder = obj.folder.trim();
          const name = (typeof obj.name === 'string' && obj.name.trim())
            || (typeof obj.title === 'string' && obj.title.trim())
            || (folder ? path.basename(folder) : id);
          map.set(id, { id, name, folder });
        }
      }
    } catch { /* ignore malformed spaces.json */ }
  }
  return map;
}
