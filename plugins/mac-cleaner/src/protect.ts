// Paths a clean never touches, whatever a rule or a project scan produced.
// Both the normalized spelling and the resolved real path are checked case-insensitively
// (APFS is case-insensitive by default), and resolution errors fail closed.
import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

const EXACT = [
  '/', '/system', '/usr', '/bin', '/sbin', '/etc', '/var', '/private', '/private/var',
  '/library', '/library/apple', '/applications', '/users', '/volumes', '/dev', '/cores',
  '/opt', '/tmp', '/private/tmp',
];
const PREFIXES = [
  '/system/', '/usr/', '/bin/', '/sbin/', '/etc/', '/private/etc/', '/library/apple/',
  '/system/volumes/data/system/', '/private/var/db/', '/var/db/',
];
const HOME_EXACT_SUFFIXES = [
  '', '/library', '/library/application support', '/library/caches', '/library/preferences',
  '/library/logs', '/desktop', '/documents', '/downloads', '/pictures', '/movies', '/music',
  '/public', '/.trash',
];
const HOME_SENSITIVE_PREFIXES = [
  '/library/keychains', '/.ssh', '/.gnupg', '/.aws', '/.medeo',
  '/library/application support/medeo', '/library/application support/medeo beta',
  '/library/application support/medeo dev', '/library/application support/medeodrive',
];

function norm(raw: string): string {
  if (!raw || raw.includes('\0') || !raw.startsWith('/')) return '';
  let normalized = path.posix.normalize(raw);
  while (normalized.length > 1 && normalized.endsWith('/')) normalized = normalized.slice(0, -1);
  return normalized;
}

function spellingProtected(raw: string, home: string): boolean {
  const normalized = norm(raw);
  const homeNorm = norm(home);
  if (!normalized || !homeNorm) return true;
  const lower = normalized.toLowerCase();
  const homeLower = homeNorm.toLowerCase();
  if (EXACT.includes(lower)) return true;
  if (PREFIXES.some(prefix => lower.startsWith(prefix))) return true;
  if (HOME_EXACT_SUFFIXES.some(suffix => lower === homeLower + suffix)) return true;
  if (HOME_SENSITIVE_PREFIXES.some(suffix => lower === homeLower + suffix || lower.startsWith(homeLower + suffix + '/'))) {
    return true;
  }
  // Medeo's own data, caches and preferences: removing them under a running Medeo breaks it.
  if (lower.split('/').some(part => part.startsWith('app.medeo.'))) return true;
  return false;
}

/** Resolves the deepest existing ancestor so non-existent leaf paths under symlinked parents
 *  are still projected through the real ancestor, while unreadable/broken links fail closed. */
function resolveProjected(raw: string): string | null {
  const normalized = norm(raw);
  if (!normalized) return null;
  let exists = false;
  try {
    lstatSync(normalized);
    exists = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  if (exists) {
    // Entry exists (file, dir, or symlink): `realpathSync` must succeed, else broken symlink / EACCES -> fail closed.
    try { return realpathSync(normalized); } catch { return null; }
  }
  let current = normalized;
  const pending: string[] = [];
  while (current !== '/') {
    const parent = path.posix.dirname(current);
    pending.push(path.posix.basename(current));
    current = parent;
    let ancestorExists = false;
    try {
      lstatSync(current);
      ancestorExists = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    }
    if (ancestorExists) {
      try {
        const realAncestor = realpathSync(current);
        return pending.reverse().reduce((acc, seg) => path.posix.join(acc, seg), realAncestor);
      } catch {
        return null;
      }
    }
  }
  return normalized;
}

export function isProtected(targetPath: string, home: string): boolean {
  if (spellingProtected(targetPath, home)) return true;
  let realHome = home;
  try { realHome = realpathSync(home); } catch { /* keep spelling home */ }
  const projected = resolveProjected(targetPath);
  if (!projected) return true;
  return spellingProtected(projected, home) || (realHome !== home && spellingProtected(projected, realHome));
}
