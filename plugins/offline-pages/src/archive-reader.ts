import {
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  hkdfSync,
} from 'node:crypto';
import { open as fsOpen, type FileHandle } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { openChaCha20Poly1305 } from './chacha20poly1305.ts';

const MAGIC = Buffer.from('PPBN', 'ascii');
const FORMAT_VERSION = 1;
const HEADER_LEN_SYMMETRIC = 48;
const HEADER_LEN_ASYMMETRIC = 80;
const CIPHER_SYMMETRIC = 1;
const CIPHER_X25519 = 2;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_MANIFEST_DEFLATED = 0x0002;
const TAG_LEN = 16;
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_INFLATED_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_DEFLATED_ENTRY_BYTES = 256 * 1024 * 1024;
const MAX_RANGE_CIPHER_BYTES = 128 * 1024 * 1024;

// Protocol domain constants matching the PPBN v1 binary container specification.
const DEFAULT_KEY_SEED = Buffer.from('pagepocket::binary-v1::default-container-key::2026', 'utf8');
const PASSPHRASE_DOMAIN = Buffer.from('pagepocket-binary-v1-passphrase:', 'utf8');
const ARCHIVE_KEY_DOMAIN = Buffer.from('pagepocket-binary-v1-archive-key:', 'utf8');
const X25519_HKDF_INFO = Buffer.from('pagepocket-binary-v1-x25519-chacha20poly1305', 'utf8');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

export interface ArchiveDecodeOptions {
  key?: Uint8Array;
  passphrase?: string;
  secretKey?: Uint8Array;
}

export interface ArchiveHeader {
  version: number;
  flags: number;
  headerLen: number;
  cipherSuite: number;
  salt: Buffer;
  manifestLen: number;
  dataOffset: number;
  ephemeralPublicKey?: Buffer;
  rawHeader: Buffer;
}

export interface ArchiveEntry {
  id: number;
  path: string;
  mimeType: string;
  rawSize: number;
  storedSize: number;
  offset: number;
  compression: 'none' | 'deflate';
  chunkSize: number;
  chunkCount: number;
  sha256: string;
}

export interface ArchiveManifest {
  schema: string;
  format: string;
  formatVersion: number;
  suffix: string;
  createdAt: number;
  archive: {
    url: string;
    title?: string | null;
    snapshotType: string;
    entryPath: string;
    basePath?: string | null;
    pageCount?: number | null;
    fileCount: number;
    totalRawBytes: number;
  };
  playback: {
    scheme?: string | null;
    requiresClient?: string | null;
    minClientVersion?: string | null;
    rangeRequests: boolean;
    replayMode: string;
  };
  entries: ArchiveEntry[];
}

export interface RangePlan {
  fileOffset: number;
  cipherLength: number;
  firstChunk: number;
  chunkCount: number;
  sliceOffset: number;
  sliceLength: number;
}

export function isArchiveMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x50 && bytes[2] === 0x42 && bytes[3] === 0x4e;
}

function sha256(...parts: Uint8Array[]): Buffer {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
}

function resolveArchiveKey(header: ArchiveHeader, options: ArchiveDecodeOptions = {}): Buffer {
  if (header.cipherSuite === CIPHER_X25519) {
    if (!header.ephemeralPublicKey) throw new Error('Archive header missing ephemeral public key');
    if (!options.secretKey || options.secretKey.length !== 32) {
      throw new Error('Archive uses asymmetric encryption and requires a 32-byte secret key');
    }
    const privateKey = createPrivateKey({
      key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(options.secretKey)]),
      format: 'der',
      type: 'pkcs8',
    });
    const recipientSpki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }) as Buffer;
    const recipientPublic = recipientSpki.subarray(recipientSpki.length - 32);
    const ephemeralKey = createPublicKey({
      key: Buffer.concat([X25519_SPKI_PREFIX, header.ephemeralPublicKey]),
      format: 'der',
      type: 'spki',
    });
    const shared = diffieHellman({ privateKey, publicKey: ephemeralKey });
    if (shared.every((b) => b === 0)) throw new Error('Invalid asymmetric key exchange');
    const hkdfSalt = Buffer.concat([header.salt, header.ephemeralPublicKey, recipientPublic]);
    return Buffer.from(hkdfSync('sha256', shared, hkdfSalt, X25519_HKDF_INFO, 32));
  }

  let masterKey: Buffer;
  if (options.key) {
    if (options.key.length !== 32) throw new Error('Archive key must be 32 bytes');
    masterKey = Buffer.from(options.key);
  } else if (options.passphrase !== undefined) {
    masterKey = sha256(PASSPHRASE_DOMAIN, Buffer.from(options.passphrase, 'utf8'));
  } else {
    masterKey = sha256(DEFAULT_KEY_SEED);
  }
  return sha256(ARCHIVE_KEY_DOMAIN, masterKey, header.salt);
}

function chunkNonce(recordId: number, chunkIndex: number): Buffer {
  const buf = Buffer.alloc(12);
  buf.writeBigUInt64BE(BigInt(recordId), 0);
  buf.writeUInt32BE(chunkIndex, 8);
  return buf;
}

function chunkAad(headerPrefix: Buffer, recordId: number, chunkIndex: number): Buffer {
  const buf = Buffer.alloc(44);
  headerPrefix.copy(buf, 0, 0, 32);
  buf.writeBigUInt64BE(BigInt(recordId), 32);
  buf.writeUInt32BE(chunkIndex, 40);
  return buf;
}

function decryptChunk(archiveKey: Buffer, nonce: Buffer, aad: Buffer, ciphertext: Buffer): Buffer {
  return openChaCha20Poly1305(archiveKey, nonce, aad, ciphertext);
}

export function parseArchiveHeader(buf: Buffer): ArchiveHeader {
  if (buf.length < HEADER_LEN_SYMMETRIC) throw new Error('Archive file is truncated');
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error('Not a valid .medeoweb archive');
  const version = buf.readUInt16LE(4);
  const flags = buf.readUInt16LE(6);
  const headerLen = buf.readUInt32LE(8);
  const cipherSuite = buf.readUInt32LE(12);
  const salt = Buffer.from(buf.subarray(16, 32));
  const rawManifestLen = buf.readBigUInt64LE(32);
  const rawDataOffset = buf.readBigUInt64LE(40);
  if (rawManifestLen > BigInt(Number.MAX_SAFE_INTEGER) || rawDataOffset > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Archive header offsets exceed safe integer bounds');
  }
  const manifestLen = Number(rawManifestLen);
  const dataOffset = Number(rawDataOffset);

  if (version !== FORMAT_VERSION) throw new Error(`Unsupported archive version: ${version}`);
  if ((flags & FLAG_ENCRYPTED) === 0) throw new Error('Unencrypted archives are not supported');

  let ephemeralPublicKey: Buffer | undefined;
  if (cipherSuite === CIPHER_SYMMETRIC) {
    if (headerLen !== HEADER_LEN_SYMMETRIC) throw new Error(`Invalid archive header length: ${headerLen}`);
  } else if (cipherSuite === CIPHER_X25519) {
    if (headerLen !== HEADER_LEN_ASYMMETRIC) throw new Error(`Invalid archive header length: ${headerLen}`);
    if (buf.length < HEADER_LEN_ASYMMETRIC) throw new Error('Truncated asymmetric archive header');
    ephemeralPublicKey = Buffer.from(buf.subarray(HEADER_LEN_SYMMETRIC, HEADER_LEN_ASYMMETRIC));
  } else {
    throw new Error(`Unsupported archive cipher suite: ${cipherSuite}`);
  }

  if (manifestLen > MAX_MANIFEST_BYTES) {
    throw new Error(`Archive manifest exceeds maximum allowed size (${MAX_MANIFEST_BYTES} bytes)`);
  }
  if (manifestLen < TAG_LEN || dataOffset !== headerLen + manifestLen) {
    throw new Error('Invalid archive header offsets');
  }

  return {
    version,
    flags,
    headerLen,
    cipherSuite,
    salt,
    manifestLen,
    dataOffset,
    ephemeralPublicKey,
    rawHeader: Buffer.from(buf.subarray(0, headerLen)),
  };
}

export function computeRangePlan(header: ArchiveHeader, entry: ArchiveEntry, start: number, end: number): RangePlan {
  if (
    !Number.isSafeInteger(entry.rawSize) ||
    !Number.isSafeInteger(entry.storedSize) ||
    !Number.isSafeInteger(entry.offset) ||
    !Number.isSafeInteger(entry.chunkSize) ||
    !Number.isSafeInteger(entry.chunkCount) ||
    entry.rawSize < 0 ||
    entry.storedSize < 0 ||
    entry.offset < 0 ||
    entry.chunkCount < 0
  ) {
    throw new Error(`Malformed archive entry metadata for ${entry.path}`);
  }
  if (start < 0 || start > end || end > entry.rawSize) {
    throw new Error(`Invalid byte range ${start}..${end} for ${entry.path} (size=${entry.rawSize})`);
  }
  const entryFileStart = header.dataOffset + entry.offset;
  if (start === end) {
    return { fileOffset: entryFileStart, cipherLength: 0, firstChunk: 0, chunkCount: 0, sliceOffset: 0, sliceLength: 0 };
  }
  if (entry.chunkSize <= 0 || entry.chunkCount <= 0 || entry.storedSize < entry.chunkCount * TAG_LEN) {
    throw new Error(`Invalid archive chunk layout for ${entry.path}`);
  }
  if (entry.compression === 'deflate') {
    if (entry.rawSize > MAX_DEFLATED_ENTRY_BYTES) {
      throw new Error(`Deflated archive entry exceeds maximum size (${MAX_DEFLATED_ENTRY_BYTES} bytes)`);
    }
    if (entry.storedSize > MAX_RANGE_CIPHER_BYTES) {
      throw new Error(`Deflated archive entry exceeds maximum read size (${MAX_RANGE_CIPHER_BYTES} bytes)`);
    }
    return {
      fileOffset: entryFileStart,
      cipherLength: entry.storedSize,
      firstChunk: 0,
      chunkCount: entry.chunkCount,
      sliceOffset: start,
      sliceLength: end - start,
    };
  }
  const chunkSize = entry.chunkSize;
  const cipherStride = chunkSize + TAG_LEN;
  const firstChunk = Math.floor(start / chunkSize);
  const lastChunk = Math.floor((end - 1) / chunkSize);
  if (lastChunk >= entry.chunkCount) {
    throw new Error(`Range exceeds archive chunk count for ${entry.path}`);
  }
  const startCipherOffset = firstChunk * cipherStride;
  const endCipherOffset = lastChunk + 1 === entry.chunkCount ? entry.storedSize : (lastChunk + 1) * cipherStride;
  const cipherLength = endCipherOffset - startCipherOffset;
  if (cipherLength < 0 || endCipherOffset > entry.storedSize || cipherLength > MAX_RANGE_CIPHER_BYTES) {
    throw new Error(`Invalid archive cipher range for ${entry.path}`);
  }
  return {
    fileOffset: entryFileStart + startCipherOffset,
    cipherLength,
    firstChunk,
    chunkCount: lastChunk - firstChunk + 1,
    sliceOffset: start - firstChunk * chunkSize,
    sliceLength: end - start,
  };
}

function normalizeLookupPath(requestPath: string): string {
  const clean = requestPath.split('?')[0].split('#')[0];
  let decoded = clean;
  try { decoded = decodeURIComponent(clean); } catch { /* keep raw */ }
  const withSlash = decoded.startsWith('/') ? decoded : `/${decoded}`;
  return withSlash.replace(/\/{2,}/g, '/');
}

/**
 * Streaming O(1)-memory reader for encrypted .medeoweb archives on disk.
 * Never unpacks the archive to disk; decrypts only the chunks covering each request/range.
 */
export class ArchiveFileReader {
  readonly header: ArchiveHeader;
  readonly manifest: ArchiveManifest;
  private readonly handle: FileHandle;
  private readonly archiveKey: Buffer;
  private readonly entryMap = new Map<string, ArchiveEntry>();
  private readonly queryEntryMap = new Map<string, ArchiveEntry>();
  private readonly urlEntryMap = new Map<string, ArchiveEntry>();
  private closed = false;

  private constructor(
    handle: FileHandle,
    header: ArchiveHeader,
    manifest: ArchiveManifest,
    archiveKey: Buffer,
  ) {
    this.handle = handle;
    this.header = header;
    this.manifest = manifest;
    this.archiveKey = archiveKey;
    for (const entry of manifest.entries) {
      const normalized = normalizeLookupPath(entry.path);
      this.entryMap.set(normalized, entry);
      if (normalized.startsWith('/')) this.entryMap.set(normalized.slice(1), entry);
    }
  }

  private async loadResourcePathIndex(): Promise<void> {
    const indexEntry = this.entryMap.get('/resources_path.json');
    if (!indexEntry) return;
    try {
      const raw = (await this.readFile(indexEntry)).toString('utf8');
      const parsed = JSON.parse(raw) as {
        items?: Array<{ url?: string; path?: string }>;
        map?: Record<string, string>;
      };
      const registerPair = (remoteUrl: string, localPath: string) => {
        const target = this.entryMap.get(normalizeLookupPath(localPath));
        if (!target || !remoteUrl) return;
        this.urlEntryMap.set(remoteUrl, target);
        try {
          const u = new URL(remoteUrl);
          const pathWithQuery = `${normalizeLookupPath(u.pathname)}${u.search}`;
          if (!this.queryEntryMap.has(pathWithQuery)) {
            this.queryEntryMap.set(pathWithQuery, target);
          }
          const cleanPath = normalizeLookupPath(u.pathname);
          if (!this.entryMap.has(cleanPath)) {
            this.entryMap.set(cleanPath, target);
          }
        } catch {
          /* ignore malformed URL in resources_path.json */
        }
      };
      if (Array.isArray(parsed.items)) {
        for (const item of parsed.items) {
          if (typeof item?.url === 'string' && typeof item?.path === 'string') {
            registerPair(item.url, item.path);
          }
        }
      }
      if (parsed.map && typeof parsed.map === 'object') {
        for (const [remoteUrl, localPath] of Object.entries(parsed.map)) {
          if (typeof localPath === 'string') registerPair(remoteUrl, localPath);
        }
      }
    } catch {
      /* resources_path.json is optional */
    }
  }

  get originalPathname(): string {
    const rawUrl = this.manifest.archive.url;
    if (!rawUrl) return '/';
    try {
      const u = new URL(rawUrl);
      return u.pathname && u.pathname.startsWith('/') ? u.pathname : '/';
    } catch {
      return '/';
    }
  }

  static async open(filePath: string, options: ArchiveDecodeOptions = {}): Promise<ArchiveFileReader> {
    const handle = await fsOpen(filePath, 'r');
    try {
      const fileStat = await handle.stat();
      const probe = Buffer.alloc(HEADER_LEN_ASYMMETRIC);
      const { bytesRead } = await handle.read(probe, 0, probe.length, 0);
      const header = parseArchiveHeader(probe.subarray(0, bytesRead));
      if (header.dataOffset > fileStat.size) {
        throw new Error('Archive manifest is truncated');
      }
      const archiveKey = resolveArchiveKey(header, options);

      const manifestCipher = Buffer.alloc(header.manifestLen);
      const readManifest = await handle.read(manifestCipher, 0, header.manifestLen, header.headerLen);
      if (readManifest.bytesRead !== header.manifestLen) throw new Error('Archive manifest is truncated');

      const manifestAad = Buffer.concat([header.rawHeader, Buffer.alloc(12)]);
      const manifestPlain = decryptChunk(archiveKey, chunkNonce(0, 0), manifestAad, manifestCipher);
      const manifestJson =
        (header.flags & FLAG_MANIFEST_DEFLATED) !== 0
          ? inflateRawSync(manifestPlain, { maxOutputLength: MAX_INFLATED_MANIFEST_BYTES })
          : manifestPlain;
      const manifest = JSON.parse(manifestJson.toString('utf8')) as ArchiveManifest;
      if (!manifest || typeof manifest !== 'object' || !manifest.archive || !Array.isArray(manifest.entries)) {
        throw new Error('Invalid archive manifest structure');
      }

      const reader = new ArchiveFileReader(handle, header, manifest, archiveKey);
      await reader.loadResourcePathIndex();
      return reader;
    } catch (error) {
      await handle.close().catch(() => {});
      throw error;
    }
  }

  resolveEntry(requestPath: string, search = ''): ArchiveEntry | null {
    const normalized = normalizeLookupPath(requestPath);
    if (search) {
      const hit = this.queryEntryMap.get(`${normalized}${search}`);
      if (hit) return hit;
    }
    if (normalized === '/' || normalized === '') {
      const entryPath = normalizeLookupPath(this.manifest.archive.entryPath || '/index.html');
      return this.entryMap.get(entryPath) ?? this.entryMap.get('/index.html') ?? null;
    }
    const direct =
      this.entryMap.get(normalized) ??
      this.entryMap.get(`${normalized.replace(/\/$/, '')}/index.html`) ??
      null;
    if (direct) return direct;
    // Archives loaded at a preserved subpath (e.g. /blog/post-1) may issue relative
    // fetches for root loader files (_index.html, resources_path.json, api.json).
    const baseName = normalized.split('/').pop();
    if (baseName === '_index.html' || baseName === 'resources_path.json' || baseName === 'api.json') {
      return this.entryMap.get(`/${baseName}`) ?? null;
    }
    return null;
  }

  resolveRootEntry(): ArchiveEntry | null {
    const entryPath = normalizeLookupPath(this.manifest.archive.entryPath || '/index.html');
    return this.entryMap.get(entryPath) ?? this.entryMap.get('/index.html') ?? null;
  }

  async readRange(entry: ArchiveEntry, start: number, end: number): Promise<Buffer> {
    if (this.closed) throw new Error('Archive reader is closed');
    const plan = computeRangePlan(this.header, entry, start, end);
    if (plan.sliceLength === 0) return Buffer.alloc(0);

    const cipherBuf = Buffer.alloc(plan.cipherLength);
    const { bytesRead } = await this.handle.read(cipherBuf, 0, plan.cipherLength, plan.fileOffset);
    if (bytesRead !== plan.cipherLength) throw new Error(`Truncated archive payload for ${entry.path}`);

    const headerPrefix = this.header.rawHeader.subarray(0, 32);
    const fullCipherChunkLen = entry.chunkSize + TAG_LEN;
    const chunks: Buffer[] = [];
    let cursor = 0;

    for (let i = 0; i < plan.chunkCount; i++) {
      const chunkIndex = plan.firstChunk + i;
      const isLast = chunkIndex + 1 === entry.chunkCount;
      const nextCursor = isLast ? cipherBuf.length : cursor + fullCipherChunkLen;
      if (nextCursor > cipherBuf.length || nextCursor - cursor < TAG_LEN) {
        throw new Error(`Corrupt chunk boundary for ${entry.path}`);
      }
      const slice = cipherBuf.subarray(cursor, nextCursor);
      chunks.push(
        decryptChunk(this.archiveKey, chunkNonce(entry.id, chunkIndex), chunkAad(headerPrefix, entry.id, chunkIndex), slice),
      );
      cursor = nextCursor;
    }

    const joined = Buffer.concat(chunks);
    const payload =
      entry.compression === 'deflate'
        ? inflateRawSync(joined, { maxOutputLength: Math.min(Math.max(entry.rawSize, 1), MAX_DEFLATED_ENTRY_BYTES) })
        : joined;
    return payload.subarray(plan.sliceOffset, plan.sliceOffset + plan.sliceLength);
  }

  async readFile(entry: ArchiveEntry): Promise<Buffer> {
    return this.readRange(entry, 0, entry.rawSize);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.handle.close();
  }
}
