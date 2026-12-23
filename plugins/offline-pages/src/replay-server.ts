import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { ArchiveFileReader } from './archive-reader.ts';
import type { ArchiveStore, SavedArchiveRecord } from './archive-store.ts';

export const REPLAY_PORT_POOL = [47321, 47322, 47323, 47324] as const;

// Offline-only replay CSP (mirrors html-review PR #161 sandbox policy):
// allows same-origin archive assets + data:/blob: while blocking all outbound network calls.
const REPLAY_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "frame-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'self'",
].join('; ');

const TRACKER_PATH_PATTERN =
  /(?:^|\/)(?:gtag|ga|gtm|analytics|mixpanel|sentry|beacon(?:\.min)?|hm|clarity|hotjar|plausible|segment|amplitude|intercom|crisp|posthog|datadog|fullstory)(?:[._/-]|$)/i;

const OFFLINE_NAV_GUARD_SCRIPT = `<script>(function(){var toastTimer;function showOfflineHint(href){var el=document.getElementById("__medeo_offline_hint");if(!el){el=document.createElement("div");el.id="__medeo_offline_hint";el.style.cssText="position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:82vw;padding:8px 14px;border-radius:10px;background:rgba(15,15,20,0.92);color:#f4f4f5;font:12px/1.4 -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,0.35);border:1px solid rgba(255,255,255,0.14);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;transition:opacity .18s";(document.body||document.documentElement).appendChild(el);}el.textContent="Offline snapshot — external link blocked: "+href;el.style.opacity="1";clearTimeout(toastTimer);toastTimer=setTimeout(function(){if(el)el.style.opacity="0";},2600);}if(window.__medeoOfflineGuardFn){document.removeEventListener("click",window.__medeoOfflineGuardFn,true);}window.__medeoOfflineGuardFn=function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;var raw=a.getAttribute("href")||"";if(!raw||raw.startsWith("#")||raw.startsWith("javascript:"))return;try{var u=new URL(raw,location.href);if(u.origin!==location.origin){e.preventDefault();e.stopPropagation();showOfflineHint(u.href);}}catch(_){}};window.__medeoOfflineGuard=true;document.addEventListener("click",window.__medeoOfflineGuardFn,true);})();</script>`;

function injectOfflineGuard(html: Buffer): Buffer {
  const text = html.toString('utf8');
  if (text.includes('__medeoOfflineGuard')) return html;
  const headClose = text.search(/<\/head>/i);
  if (headClose >= 0) {
    return Buffer.from(`${text.slice(0, headClose)}${OFFLINE_NAV_GUARD_SCRIPT}${text.slice(headClose)}`, 'utf8');
  }
  const bodyClose = text.search(/<\/body>/i);
  if (bodyClose >= 0) {
    return Buffer.from(`${text.slice(0, bodyClose)}${OFFLINE_NAV_GUARD_SCRIPT}${text.slice(bodyClose)}`, 'utf8');
  }
  return Buffer.from(`${text}${OFFLINE_NAV_GUARD_SCRIPT}`, 'utf8');
}

const MAX_UPLOAD_BYTES = 512 * 1024 * 1024; // 512 MiB cap for a single archived site

export interface ReplaySession {
  sessionId: string;
  token: string;
  title: string;
  url: string;
  filePath: string;
  replayUrl: string;
  archiveId?: string;
}

interface ActiveSession extends ReplaySession {
  reader: ArchiveFileReader;
  lastUsedAt: number;
}

export interface AssetsSyncResult {
  attempted: boolean;
  synced: boolean;
  fileName?: string;
  reason?: string;
}

export interface ServerCallbacks {
  onArchiveSaved?: (
    record: SavedArchiveRecord,
    opts: { syncAssets: boolean },
  ) => Promise<AssetsSyncResult> | AssetsSyncResult | void;
}

function isAllowedExtensionOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // non-browser CLI/local callers (no Origin header)
  return origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://');
}

function applyCors(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  if (!isAllowedExtensionOrigin(origin)) return false;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-Archive-Title, X-Archive-Url, X-Archive-Sync-Assets, X-Medeo-Client',
  );
  // Chrome Private Network Access (PNA) preflight support for loopback targets.
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  return true;
}

function parseByteRange(header: string, totalSize: number): { start: number; end: number } | 'invalid' {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return 'invalid';
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';
  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : totalSize - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return 'invalid';
  }
  return { start, end: Math.min(end, totalSize - 1) };
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Localhost HTTP server serving two concerns on one loopback port:
 * 1. /v1/health & /v1/archives — receive complete .medeoweb archives from Chrome Extension.
 * 2. /r/<sessionId>/<token>/* — zero-unpack streaming offline replay with Range 206 & strict CSP.
 */
export class OfflinePagesServer {
  private server: http.Server | null = null;
  private boundPort: number | null = null;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly store: ArchiveStore;
  private readonly callbacks: ServerCallbacks;
  private readonly ports: readonly number[];

  constructor(
    store: ArchiveStore,
    callbacks: ServerCallbacks = {},
    ports: readonly number[] = REPLAY_PORT_POOL,
  ) {
    this.store = store;
    this.callbacks = callbacks;
    this.ports = ports;
  }

  get port(): number | null {
    return this.boundPort;
  }

  get origin(): string | null {
    return this.boundPort ? `http://127.0.0.1:${this.boundPort}` : null;
  }

  async start(): Promise<{ port: number; origin: string }> {
    if (this.server && this.boundPort) {
      return { port: this.boundPort, origin: this.origin! };
    }
    await this.store.init();

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res).catch((error) => {
        if (!res.headersSent) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : 'Internal server error' });
        } else {
          res.end();
        }
      });
    });

    let lastError: unknown = null;
    for (const candidatePort of this.ports) {
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: Error) => {
            server.off('listening', onListening);
            reject(err);
          };
          const onListening = () => {
            server.off('error', onError);
            resolve();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(candidatePort, '127.0.0.1');
        });
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : candidatePort;
        this.server = server;
        this.boundPort = actualPort;
        return { port: actualPort, origin: `http://127.0.0.1:${actualPort}` };
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error(`Could not bind local service on ports [${this.ports.join(', ')}]: ${String(lastError)}`);
  }

  async stop(): Promise<void> {
    for (const session of this.sessions.values()) {
      await session.reader.close().catch(() => {});
    }
    this.sessions.clear();
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    this.boundPort = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  /** Open a .medeoweb file (managed or external double-clicked path) for zero-unpack replay. */
  async mountFile(filePath: string, opts: { archiveId?: string; title?: string } = {}): Promise<ReplaySession> {
    if (!this.origin) await this.start();
    const resolved = path.resolve(filePath);

    // Reuse an existing open replay session for the same file path.
    for (const existing of this.sessions.values()) {
      if (existing.filePath === resolved) {
        existing.lastUsedAt = Date.now();
        return {
          sessionId: existing.sessionId,
          token: existing.token,
          title: existing.title,
          url: existing.url,
          filePath: existing.filePath,
          replayUrl: existing.replayUrl,
          archiveId: existing.archiveId,
        };
      }
    }

    const reader = await ArchiveFileReader.open(resolved);
    const sessionId = randomBytes(6).toString('hex');
    const token = randomBytes(12).toString('hex');
    const title = opts.title || reader.manifest.archive.title || path.basename(resolved, path.extname(resolved));
    const url = reader.manifest.archive.url || '';
    // Mount every archive at its own isolated loopback subdomain origin at root `/`
    // (Chromium resolves *.localhost directly to 127.0.0.1 with zero DNS calls),
    // preserving the archived page's original pathname for SPA routers.
    const originalPath = reader.originalPathname;
    const replayUrl = `http://${sessionId}.localhost:${this.port}${originalPath}`;

    const session: ActiveSession = {
      sessionId,
      token,
      title,
      url,
      filePath: resolved,
      replayUrl,
      archiveId: opts.archiveId,
      reader,
      lastUsedAt: Date.now(),
    };
    this.sessions.set(sessionId, session);
    return {
      sessionId,
      token,
      title,
      url,
      filePath: resolved,
      replayUrl,
      archiveId: opts.archiveId,
    };
  }

  async unmountByFilePath(filePath: string): Promise<void> {
    const resolved = path.resolve(filePath);
    for (const [id, session] of this.sessions.entries()) {
      if (session.filePath === resolved) {
        this.sessions.delete(id);
        await session.reader.close().catch(() => {});
      }
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method || 'GET';
    const rawUrl = req.url || '/';
    const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;
    const search = parsedUrl.search;

    // 0. Per-session isolated loopback subdomain origin: http://<sessionId>.localhost:<port>/*
    // Serves the archive directly from root `/` with zero cross-session collision.
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : '';
    const subMatch = /^([a-f0-9]+)\.localhost(?::\d+)?$/i.exec(hostHeader.trim());
    if (subMatch && (method === 'GET' || method === 'HEAD')) {
      const session = this.sessions.get(subMatch[1].toLowerCase());
      if (session) {
        await this.handleReplay(req, res, session.sessionId, session.token, pathname, search);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Offline page session not found');
      return;
    }

    // 1. Extension Bridge API (/v1/*)
    if (pathname.startsWith('/v1/')) {
      if (!applyCors(req, res)) {
        writeJson(res, 403, { error: 'Origin not allowed' });
        return;
      }
      if (method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (pathname === '/v1/health' && method === 'GET') {
        const records = await this.store.list();
        writeJson(res, 200, {
          ok: true,
          service: 'medeo-offline-pages',
          version: '0.1.0',
          archiveCount: records.length,
        });
        return;
      }
      if (pathname === '/v1/archives' && method === 'GET') {
        const records = await this.store.list();
        writeJson(res, 200, {
          archives: records.map((r) => ({
            id: r.id,
            title: r.title,
            url: r.url,
            fileSize: r.fileSize,
            fileCount: r.fileCount,
            savedAt: r.savedAt,
          })),
        });
        return;
      }
      if (pathname === '/v1/archives' && method === 'POST') {
        await this.handleArchiveUpload(req, res);
        return;
      }
      writeJson(res, 404, { error: 'Not found' });
      return;
    }

    // 2. Legacy isolated Replay Route: /r/<sessionId>/<token>/<assetPath>
    const replayMatch = /^\/r\/([a-f0-9]+)\/([a-f0-9]+)(\/.*)?$/i.exec(pathname);
    if (replayMatch && (method === 'GET' || method === 'HEAD')) {
      const [, sessionId, token, subPath] = replayMatch;
      await this.handleReplay(req, res, sessionId, token, subPath || '/', search);
      return;
    }

    // Fallback for root-absolute subresource requests on legacy /r/<sid>/<tok>/ URLs
    if (method === 'GET' || method === 'HEAD') {
      if (req.headers.referer) {
        try {
          const ref = new URL(req.headers.referer);
          const refMatch = /^\/r\/([a-f0-9]+)\/([a-f0-9]+)(\/|$)/i.exec(ref.pathname);
          if (refMatch) {
            await this.handleReplay(req, res, refMatch[1], refMatch[2], pathname, search);
            return;
          }
        } catch { /* ignore invalid referer */ }
      }
      const cookieHeader = req.headers.cookie;
      if (typeof cookieHeader === 'string') {
        const cookieMatch = /(?:^|;\s*)medeo_replay=([a-f0-9]+)\.([a-f0-9]+)/i.exec(cookieHeader);
        if (cookieMatch) {
          const session = this.sessions.get(cookieMatch[1]);
          if (session && session.token === cookieMatch[2] && session.reader.resolveEntry(pathname, search)) {
            await this.handleReplay(req, res, session.sessionId, session.token, pathname, search);
            return;
          }
        }
      }
      const ordered = [...this.sessions.values()].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
      for (const session of ordered) {
        if (session.reader.resolveEntry(pathname, search)) {
          await this.handleReplay(req, res, session.sessionId, session.token, pathname, search);
          return;
        }
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  private async handleArchiveUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const tmpPath = path.join(this.store.archivesDir, `.upload-${randomBytes(8).toString('hex')}.tmp`);
    let totalBytes = 0;
    let aborted = false;

    try {
      await new Promise<void>((resolve, reject) => {
        const out = createWriteStream(tmpPath);
        req.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_UPLOAD_BYTES) {
            aborted = true;
            req.destroy();
            out.destroy(new Error('Archive exceeds maximum allowed size'));
            return;
          }
          if (!out.write(chunk)) {
            req.pause();
            out.once('drain', () => req.resume());
          }
        });
        req.on('end', () => out.end());
        req.on('error', (err) => out.destroy(err));
        out.on('finish', resolve);
        out.on('error', reject);
      });

      const titleHeader = req.headers['x-archive-title'];
      const urlHeader = req.headers['x-archive-url'];
      const decodeHeader = (val: string | string[] | undefined): string | undefined => {
        if (typeof val !== 'string' || !val) return undefined;
        try { return decodeURIComponent(val); } catch { return val; }
      };

      const record = await this.store.ingestFromTempFile(tmpPath, {
        title: decodeHeader(titleHeader),
        url: decodeHeader(urlHeader),
        source: 'chrome',
      });
      const syncAssets = req.headers['x-archive-sync-assets'] === '1';
      const assetsSync = (await this.callbacks.onArchiveSaved?.(record, { syncAssets })) ?? {
        attempted: false,
        synced: false,
      };

      writeJson(res, 201, {
        ok: true,
        archive: {
          id: record.id,
          title: record.title,
          url: record.url,
          fileSize: record.fileSize,
          fileCount: record.fileCount,
          savedAt: record.savedAt,
        },
        assetsSync,
      });
    } catch (error) {
      await rm(tmpPath, { force: true }).catch(() => {});
      const status = aborted ? 413 : 400;
      writeJson(res, status, { error: error instanceof Error ? error.message : 'Invalid archive file' });
    }
  }

  private async handleReplay(
    req: IncomingMessage,
    res: ServerResponse,
    sessionId: string,
    token: string,
    subPath: string,
    search = '',
  ): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session || session.token !== token) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Offline page session not found');
      return;
    }
    session.lastUsedAt = Date.now();

    let entry = session.reader.resolveEntry(subPath, search);
    // SPA route fallback: if a document navigation misses a specific sub-route (e.g. /features),
    // serve the archive's entry HTML so the client router matches the original pathname.
    if (!entry) {
      const accept = typeof req.headers.accept === 'string' ? req.headers.accept : '';
      const hasFileExt = /\.[a-z0-9]{1,8}$/i.test(subPath);
      if (!hasFileExt && accept.includes('text/html')) {
        entry = session.reader.resolveRootEntry();
      }
    }
    if (!entry) {
      // Silently stub missing analytics/telemetry beacons so they never throw or stall replay.
      if (TRACKER_PATH_PATTERN.test(subPath)) {
        const isScript =
          /\.m?js$/i.test(subPath) ||
          /\/(?:gtag|gtm)\/js$/i.test(subPath) ||
          req.headers['sec-fetch-dest'] === 'script';
        if (isScript) {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end('/* offline replay stub */');
        } else {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          res.end();
        }
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Resource not found in archive: ${subPath}`);
      return;
    }

    const isHtml = (entry.mimeType || '').includes('text/html');
    const baseHeaders: Record<string, string> = {
      'Content-Type': entry.mimeType || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    };
    if (isHtml) {
      baseHeaders['Content-Security-Policy'] = REPLAY_CSP;
      baseHeaders['Set-Cookie'] = `medeo_replay=${session.sessionId}.${session.token}; Path=/; SameSite=None; Secure`;
    }

    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && !isHtml && entry.rawSize > 0) {
      const parsed = parseByteRange(rangeHeader, entry.rawSize);
      if (parsed === 'invalid') {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${entry.rawSize}` });
        res.end();
        return;
      }
      const chunk = await session.reader.readRange(entry, parsed.start, parsed.end + 1);
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${parsed.start}-${parsed.end}/${entry.rawSize}`,
        'Content-Length': String(chunk.length),
      });
      res.end(req.method === 'HEAD' ? undefined : chunk);
      return;
    }

    let body = req.method === 'HEAD' ? Buffer.alloc(0) : await session.reader.readFile(entry);
    if (isHtml && req.method !== 'HEAD') {
      body = injectOfflineGuard(body);
    }
    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': String(isHtml && req.method !== 'HEAD' ? body.length : entry.rawSize),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
}
