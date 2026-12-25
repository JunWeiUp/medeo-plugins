import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { ArchiveFileReader } from '../src/archive-reader.ts';
import { ArchiveStore } from '../src/archive-store.ts';
import { OfflinePagesServer } from '../src/replay-server.ts';

const DEFAULT_KEY_SEED = Buffer.from('pagepocket::binary-v1::default-container-key::2026', 'utf8');
const ARCHIVE_KEY_DOMAIN = Buffer.from('pagepocket-binary-v1-archive-key:', 'utf8');
const CHUNK_SIZE = 65536;

function buildSyntheticMedeoWeb(archiveUrl, title, inputFiles) {
  const salt = randomBytes(16);
  const masterKey = createHash('sha256').update(DEFAULT_KEY_SEED).digest();
  const archiveKey = createHash('sha256').update(ARCHIVE_KEY_DOMAIN).update(masterKey).update(salt).digest();

  const headerPrefix = Buffer.alloc(32);
  Buffer.from('PPBN', 'ascii').copy(headerPrefix, 0);
  headerPrefix.writeUInt16LE(1, 4); // version
  headerPrefix.writeUInt16LE(0x0003, 6); // encrypted | manifest_deflated
  headerPrefix.writeUInt32LE(48, 8); // headerLen
  headerPrefix.writeUInt32LE(1, 12); // cipherSuite symmetric
  salt.copy(headerPrefix, 16);

  const encryptChunk = (recordId, chunkIndex, plain, aad) => {
    const nonce = Buffer.alloc(12);
    nonce.writeBigUInt64BE(BigInt(recordId), 0);
    nonce.writeUInt32BE(chunkIndex, 8);
    const cipher = createCipheriv('chacha20-poly1305', archiveKey, nonce, { authTagLength: 16 });
    cipher.setAAD(aad, { plaintextLength: plain.length });
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([enc, cipher.getAuthTag()]);
  };

  const makeChunkAad = (recordId, chunkIndex) => {
    const aad = Buffer.alloc(44);
    headerPrefix.copy(aad, 0, 0, 32);
    aad.writeBigUInt64BE(BigInt(recordId), 32);
    aad.writeUInt32BE(chunkIndex, 40);
    return aad;
  };

  const entries = [];
  const dataChunks = [];
  let offset = 0;
  let totalRawBytes = 0;

  for (let i = 0; i < inputFiles.length; i++) {
    const file = inputFiles[i];
    const id = i + 1;
    const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
    totalRawBytes += raw.length;
    const sha256 = createHash('sha256').update(raw).digest('hex');

    const storedParts = [];
    let chunkCount = 0;
    for (let pos = 0; pos < raw.length; pos += CHUNK_SIZE) {
      const slice = raw.subarray(pos, Math.min(pos + CHUNK_SIZE, raw.length));
      storedParts.push(encryptChunk(id, chunkCount, slice, makeChunkAad(id, chunkCount)));
      chunkCount++;
    }
    const stored = Buffer.concat(storedParts);
    entries.push({
      id,
      path: file.path,
      mimeType: file.mimeType,
      rawSize: raw.length,
      storedSize: stored.length,
      offset,
      compression: 'none',
      chunkSize: CHUNK_SIZE,
      chunkCount,
      sha256,
    });
    dataChunks.push(stored);
    offset += stored.length;
  }

  const manifest = {
    schema: 'pagepocket.binary/v1',
    format: 'ppbn',
    formatVersion: 1,
    suffix: 'medeoweb',
    createdAt: Date.now(),
    archive: {
      url: archiveUrl,
      title,
      snapshotType: 'single',
      entryPath: '/index.html',
      fileCount: entries.length,
      totalRawBytes,
    },
    playback: {
      scheme: 'medeoweb',
      rangeRequests: true,
      replayMode: 'direct',
    },
    entries,
  };

  const manifestDeflated = deflateRawSync(Buffer.from(JSON.stringify(manifest), 'utf8'));
  const manifestLen = manifestDeflated.length + 16;
  const header = Buffer.alloc(48);
  headerPrefix.copy(header, 0);
  header.writeBigUInt64LE(BigInt(manifestLen), 32);
  header.writeBigUInt64LE(BigInt(48 + manifestLen), 40);

  const manifestAad = Buffer.concat([header, Buffer.alloc(12)]);
  const manifestCipher = encryptChunk(0, 0, manifestDeflated, manifestAad);

  return Buffer.concat([header, manifestCipher, ...dataChunks]);
}

function createSampleFixture(dir, url = 'https://example.com/blog/demo', title = 'Offline Demo') {
  const media = Buffer.alloc(150_000);
  for (let i = 0; i < media.length; i++) media[i] = i % 251;

  const resourcesPath = {
    createdAt: Date.now(),
    items: [
      {
        url: 'https://example.com/img/hero.webp?w=1200&q=80',
        path: '/img/hero__ppq_12345678.webp',
        mimeType: 'image/webp',
        size: 12,
      },
    ],
    map: {
      'https://example.com/img/hero.webp?w=1200&q=80': '/img/hero__ppq_12345678.webp',
    },
  };

  const bytes = buildSyntheticMedeoWeb(url, title, [
    {
      path: '/index.html',
      mimeType: 'text/html; charset=utf-8',
      data: '<!doctype html><html><head><title>Offline Demo</title></head><body><h1>Offline Replay Fixture</h1></body></html>',
    },
    {
      path: '/_index.html',
      mimeType: 'text/html; charset=utf-8',
      data: '<!doctype html><html><head></head><body><p>Inner Document</p></body></html>',
    },
    {
      path: '/assets/style.css',
      mimeType: 'text/css; charset=utf-8',
      data: 'body { border-radius: 12px; }',
    },
    {
      path: '/img/hero__ppq_12345678.webp',
      mimeType: 'image/webp',
      data: Buffer.from('WEBP_HERO_OK', 'utf8'),
    },
    {
      path: '/resources_path.json',
      mimeType: 'application/json; charset=utf-8',
      data: JSON.stringify(resourcesPath),
    },
    {
      path: '/assets/media.bin',
      mimeType: 'application/octet-stream',
      data: media,
    },
  ]);

  const filePath = path.join(dir, 'sample.medeoweb');
  writeFileSync(filePath, bytes);
  return filePath;
}

function httpGetWithHost(port, urlPath, host, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
        headers: { Host: host, ...extraHeaders },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('ArchiveFileReader decrypts .medeoweb, resolves query-mapped assets, subpath loaders & cross-chunk Range 206', async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'medeo-offline-reader-'));
  try {
    const fixture = createSampleFixture(tmpDir);
    const reader = await ArchiveFileReader.open(fixture);
    try {
      assert.equal(reader.manifest.suffix, 'medeoweb');
      assert.equal(reader.manifest.formatVersion, 1);
      assert.equal(reader.originalPathname, '/blog/demo');

      const htmlEntry = reader.resolveEntry('/');
      assert.ok(htmlEntry, 'index.html entry should exist');
      assert.match((await reader.readFile(htmlEntry)).toString('utf8'), /Offline Replay Fixture/);

      // Query-parameterized lookup via resources_path.json
      const queryEntry = reader.resolveEntry('/img/hero.webp', '?w=1200&q=80');
      assert.ok(queryEntry, 'query-mapped asset should resolve');
      assert.equal((await reader.readFile(queryEntry)).toString('utf8'), 'WEBP_HERO_OK');

      // Deep subpath loader fallback (/blog/_index.html -> /_index.html)
      const loaderFallback = reader.resolveEntry('/blog/_index.html');
      assert.ok(loaderFallback, 'subpath loader fallback should resolve');
      assert.match((await reader.readFile(loaderFallback)).toString('utf8'), /Inner Document/);

      // Range spanning across the 64 KiB (65536) chunk boundary
      const binEntry = reader.resolveEntry('/assets/media.bin');
      assert.ok(binEntry, 'media.bin entry should exist');
      const slice = await reader.readRange(binEntry, 65530, 65546);
      assert.equal(slice.length, 16);
      for (let i = 0; i < 16; i++) {
        assert.equal(slice[i], (65530 + i) % 251);
      }
    } finally {
      await reader.close();
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('OfflinePagesServer: Extension CORS/PNA upload + zero-unpack Range 206 replay', async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'medeo-offline-server-'));
  const store = new ArchiveStore(tmpDir);
  const savedEvents = [];
  const server = new OfflinePagesServer(store, { onArchiveSaved: (rec) => savedEvents.push(rec) }, [0]);

  try {
    const fixture = createSampleFixture(tmpDir, 'https://example.com/', 'Upload Demo');
    const { origin, port } = await server.start();
    const extOrigin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

    const preflight = await fetch(`${origin}/v1/archives`, {
      method: 'OPTIONS',
      headers: {
        Origin: extOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), extOrigin);
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

    const badOrigin = await fetch(`${origin}/v1/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(badOrigin.status, 403);

    const health = await fetch(`${origin}/v1/health`, { headers: { Origin: extOrigin } });
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.service, 'medeo-offline-pages');

    const bytes = readFileSync(fixture);
    const upload = await fetch(`${origin}/v1/archives`, {
      method: 'POST',
      headers: {
        Origin: extOrigin,
        'Content-Type': 'application/vnd.medeo.web',
        'X-Medeo-Client': 'medeo-extension',
        'X-Archive-Title': encodeURIComponent('Upload Demo'),
        'X-Archive-Url': encodeURIComponent('https://example.com/'),
      },
      body: bytes,
    });
    assert.equal(upload.status, 201);
    const uploadJson = await upload.json();
    assert.equal(uploadJson.ok, true);
    assert.equal(savedEvents.length, 1);

    // Unauthenticated listing endpoint must not be exposed; POST without X-Medeo-Client is rejected.
    const listRes = await fetch(`${origin}/v1/archives`, { headers: { Origin: extOrigin } });
    assert.equal(listRes.status, 404);
    const noClientHeader = await fetch(`${origin}/v1/archives`, {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/vnd.medeo.web' },
      body: bytes,
    });
    assert.equal(noClientHeader.status, 403);

    const rec = await store.get(uploadJson.archive.id);
    assert.ok(rec);
    const session = await server.mountFile(rec.filePath, { archiveId: rec.id, title: rec.title });
    const host = `${session.sessionId}.localhost:${port}`;

    const rootRes = await httpGetWithHost(port, '/', host);
    assert.equal(rootRes.status, 200);
    assert.match(String(rootRes.headers['content-security-policy'] || ''), /default-src 'self' data: blob:/);
    assert.match(rootRes.text, /Offline Replay Fixture/);

    const rangeRes = await httpGetWithHost(port, '/assets/media.bin', host, { Range: 'bytes=65530-65545' });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers['content-range'], 'bytes 65530-65545/150000');
  } finally {
    await server.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('OfflinePagesServer: isolated <sessionId>.localhost origin, tracker stubbing, SPA fallback & offline guard', async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'medeo-offline-iso-'));
  const store = new ArchiveStore(tmpDir);
  const server = new OfflinePagesServer(store, {}, [0]);

  try {
    const fixture = createSampleFixture(tmpDir, 'https://example.com/', 'Isolation Demo');
    const { port } = await server.start();
    const s1 = await server.mountFile(fixture, { title: 'Sample One' });
    assert.match(s1.replayUrl, new RegExp(`^http://${s1.sessionId}\\.localhost:${port}/`));

    const host = `${s1.sessionId}.localhost:${port}`;
    const rootRes = await httpGetWithHost(port, '/', host);
    assert.equal(rootRes.status, 200);
    assert.match(String(rootRes.headers['content-security-policy'] || ''), /'wasm-unsafe-eval'/);
    assert.match(rootRes.text, /__medeoOfflineGuardFn/);

    const cssRes = await httpGetWithHost(port, '/assets/style.css', host);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.text, /border-radius: 12px/);

    const queryImg = await httpGetWithHost(port, '/img/hero.webp?w=1200&q=80', host);
    assert.equal(queryImg.status, 200);
    assert.equal(queryImg.text, 'WEBP_HERO_OK');

    const trackerJs = await httpGetWithHost(port, '/gtag/js', host);
    assert.equal(trackerJs.status, 200);
    assert.match(String(trackerJs.headers['content-type'] || ''), /javascript/);

    const trackerBeacon = await httpGetWithHost(port, '/analytics/collect', host);
    assert.equal(trackerBeacon.status, 204);

    const spaRes = await httpGetWithHost(port, '/pricing/enterprise', host, {
      Accept: 'text/html,application/xhtml+xml',
    });
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.text, /Offline Replay Fixture/);

    const unknownRes = await httpGetWithHost(port, '/', `deadbeef0000.localhost:${port}`);
    assert.equal(unknownRes.status, 404);

    // Direct 127.0.0.1 requests without session/token/referer/cookie must never leak mounted archives.
    const unauthDirect = await httpGetWithHost(port, '/', `127.0.0.1:${port}`);
    assert.equal(unauthDirect.status, 404);
    const unauthAsset = await httpGetWithHost(port, '/assets/style.css', `127.0.0.1:${port}`);
    assert.equal(unauthAsset.status, 404);
  } finally {
    await server.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('OfflinePagesServer: releases idle file handles, reopens transparently, and refreshes stale files', async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'medeo-offline-handles-'));
  const store = new ArchiveStore(tmpDir);
  const server = new OfflinePagesServer(store, {}, [0], { maxOpenReaders: 1, readerIdleMs: 60 });

  try {
    const f1 = path.join(tmpDir, 'one.medeoweb');
    const f2 = path.join(tmpDir, 'two.medeoweb');
    writeFileSync(
      f1,
      buildSyntheticMedeoWeb('https://example.com/one', 'One', [
        { path: '/index.html', mimeType: 'text/html; charset=utf-8', data: '<html><body>V1</body></html>' },
      ]),
    );
    writeFileSync(
      f2,
      buildSyntheticMedeoWeb('https://example.com/two', 'Two', [
        { path: '/index.html', mimeType: 'text/html; charset=utf-8', data: '<html><body>TWO</body></html>' },
      ]),
    );

    const { port } = await server.start();
    const s1 = await server.mountFile(f1);
    assert.equal(server.openReaderCount, 1);

    // Mounting a second file evicts the first OS file handle under maxOpenReaders=1.
    const s2 = await server.mountFile(f2);
    assert.equal(server.openReaderCount, 1);

    // Session 1 still works transparently after its reader was evicted.
    const s1Res = await httpGetWithHost(port, '/one', `${s1.sessionId}.localhost:${port}`, { Accept: 'text/html' });
    assert.equal(s1Res.status, 200);
    assert.match(s1Res.text, /V1/);

    // Idle sweep closes OS file handles so files are never kept locked on disk.
    await new Promise((r) => setTimeout(r, 90));
    await server.closeIdleReaders();
    assert.equal(server.openReaderCount, 0);

    // Replacing file 1 on disk invalidates the cached session on next mountFile.
    await new Promise((r) => setTimeout(r, 20));
    writeFileSync(
      f1,
      buildSyntheticMedeoWeb('https://example.com/one', 'One Updated', [
        { path: '/index.html', mimeType: 'text/html; charset=utf-8', data: '<html><body>V2-UPDATED</body></html>' },
      ]),
    );
    const s1Updated = await server.mountFile(f1);
    assert.notEqual(s1Updated.sessionId, s1.sessionId);
    const s1NewRes = await httpGetWithHost(port, '/one', `${s1Updated.sessionId}.localhost:${port}`, {
      Accept: 'text/html',
    });
    assert.equal(s1NewRes.status, 200);
    assert.match(s1NewRes.text, /V2-UPDATED/);
    assert.ok(s2.sessionId);
  } finally {
    await server.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ArchiveFileReader rejects oversized manifest headers before allocating memory', async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'medeo-offline-oversize-'));
  try {
    const badPath = path.join(tmpDir, 'oversize.medeoweb');
    const hdr = Buffer.alloc(48);
    Buffer.from('PPBN', 'ascii').copy(hdr, 0);
    hdr.writeUInt16LE(1, 4);
    hdr.writeUInt16LE(0x0001, 6);
    hdr.writeUInt32LE(48, 8);
    hdr.writeUInt32LE(1, 12);
    const hugeLen = 64n * 1024n * 1024n; // 64 MiB > 32 MiB cap
    hdr.writeBigUInt64LE(hugeLen, 32);
    hdr.writeBigUInt64LE(48n + hugeLen, 40);
    writeFileSync(badPath, hdr);

    await assert.rejects(() => ArchiveFileReader.open(badPath), /maximum allowed size/i);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
