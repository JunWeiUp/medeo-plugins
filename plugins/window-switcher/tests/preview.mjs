#!/usr/bin/env node
// The whole plugin in a browser, on a desktop that is made up: its real worker and its real pages, on tests/fake.mjs. For looking at it
// and clicking through it without a Medeo, without a permission, and without touching a window of anybody.
//   node plugins/window-switcher/tests/preview.mjs [port]   → http://127.0.0.1:<port>/?locale=zh-CN&displays=1
// `scene` names a state to begin with (tests/preview-page.mjs). In the console `fake` is the made-up Medeo: fake.edge(), fake.keys.press('find').
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const plugin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), repo = path.resolve(plugin, '../..');
const THEME = process.env.MEDEO_THEME ?? path.join(repo, '../medeo-desktop/packages/plugin-ui');
const bundle = async entry => (await build({ entryPoints: [path.join(plugin, entry)], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', logLevel: 'silent', absWorkingDir: plugin, loader: { '.json': 'json' } })).outputFiles[0].contents;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
const HOST = `<script>globalThis.medeoPlugin = parent.hostOf(window);for (const type of ['pointermove','pointerdown','pointerup']) addEventListener(type, e => parent.pointer(window, e), true);</script>`;
const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://x');
  try {
    const send = (body, type) => response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
    if (pathname === '/') return send('<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>Window Management: preview</title></head><body><script type="module" src="/preview.js"></script></body></html>', TYPES['.html']);
    if (pathname === '/preview.js') return send(await bundle('tests/preview-page.mjs'), TYPES['.js']);
    if (pathname === '/ui/index.js') return send(await bundle('ui/entry.ts'), TYPES['.js']);
    const [root, rest] = pathname.startsWith('/_medeo/') ? [THEME, pathname.slice(8)] : [plugin, pathname.slice(1)], file = path.join(root, decodeURIComponent(rest));
    if (!file.startsWith(root) || (root === plugin && !/^(ui|locales)\//.test(rest))) return response.writeHead(403).end();
    const body = await readFile(file), type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    return send(type === TYPES['.html'] ? String(body).replace('<script', `${HOST}<script`) : body, type);
  } catch (error) { console.error(error.message); return response.writeHead(error.code === 'ENOENT' ? 404 : 500).end(); }
});
server.listen(Number(process.argv[2] ?? 4178), '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/`));
