// Runs the whole worker on a made-up Medeo (tests/fake.mjs) and answers for its pages.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFakeHost } from '@one2x/medeo-plugin-sdk/testing';
import { run } from '../src/app.ts';
import { fakeMedeo } from './fake.mjs';
export { DESK, SCREEN, idOf, win } from './fake.mjs';

const catalogs = Object.fromEntries(await Promise.all(['en', 'zh-CN', 'zh-TW'].map(async l => [l, JSON.parse(await readFile(new URL(`../locales/${l}.json`, import.meta.url), 'utf8'))])));
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function until(check, what) { for (let i = 0; i < 600; i++) { if (await check()) return; await sleep(10); } assert.fail(`timed out: ${what}`); }
/** Starts the plugin, runs `body`, ends it. `t.storage` goes on to the next start: `plugin({ storage: t.medeo.storage })`. */
export async function plugin(options, body) {
  const medeo = fakeMedeo({ catalogs, storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'letters'] } }, ...options }), host = createFakeHost({ handlers: medeo.handlers, config: { hide: 'auto', ...options.config } });
  const uninstall = host.install(), off = medeo.on(e => { try { host.emitEvent(e); } catch { /* it has ended */ } }), seen = [];
  /** What a page would say. */
  let over = false;
  const say = m => { if (!over) host.emitMessage(m); }, from = id => { const [page, n] = id.split('-'); return { from: page, ...(n ? { n: Number(n) } : {}) }; };
  medeo.onOpen = (w, fresh) => { if (fresh) setTimeout(() => say({ ...from(w.id), type: 'hello' }), 0); };
  host.api.onMessage(m => { if (!m?.to) return; seen.push(m); if (m.to === 'toast' && m.type === 'say') setTimeout(() => say({ from: 'toast', type: 'size', n: m.n, width: 300, height: 88 }), 0); });
  const last = (to, type = 'draw') => seen.filter(m => m.to === to && m.type === type).at(-1);
  const t = {
    medeo, host, seen, say, last, sleep, until,
    side: (n = 1) => last(`side-${n}`)?.view, panel: (n = 1) => last(`panel-${n}`)?.view, toast: () => last('toast', 'say'), toastText: () => t.toast()?.text.replace(/[\ue000\ue001]/g, ''),
    shows: id => !!medeo.opened.get(id)?.visible, rows: (n = 1) => t.side(n).groups.flatMap(g => g.rows), row: (id, n = 1) => t.rows(n).find(r => r.id === id), groups: (n = 1) => t.side(n).groups.map(g => [g.name, ...g.rows.map(r => r.id)]),
    fromSide: (m, n = 1) => say({ from: 'side', n, ...m }), fromPanel: (m, n = 1) => say({ from: 'panel', n, ...m }), fromHome: m => say({ from: 'home', ...m }), fromSheet: m => say({ from: 'sheet', ...m }), sheet: () => t.shows('sheet') ? last('sheet')?.view : undefined, fromLaunch: m => say({ from: 'launch', ...m }), launch: () => t.shows('launch') ? last('launch')?.view : undefined, home: () => seen.filter(m => m.to === 'home' && (m.type === 'step' || m.type === 'settings')).at(-1), view: () => t.home()?.view, press: id => say({ from: 'toast', type: 'press', n: t.toast().n, id }),
    activated: () => medeo.args('window_management.activate').map(a => a.id ?? a.application_id), kept: key => medeo.storage.get(key),
    async slide(n = 1) { const at = { x: medeo.screens[n - 1].frame.x, y: 400 }; medeo.pointer = { ...medeo.pointer, ...at }; medeo.edge(400, medeo.screens[n - 1].id); await until(() => t.shows(`side-${n}`) && last(`side-${n}`, 'in'), 'the sidebar'); t.fromSide({ type: 'enter' }, n); },
    async find() { medeo.keys.press('find'); await until(() => t.shows('panel-1') && t.panel(), 'the search'); }, results: (n = 1) => t.panel(n).rows.map(r => r.id),
    async type(text) { t.fromPanel({ type: 'query', text }); await until(() => t.panel().query === text, `what was found for ${text}`); },
  };
  const app = run(host.context);
  /** As the menu of Medeo, or a launcher, runs it. */
  t.command = (id, args) => host.api.run(`window-switcher.${id}`, args);
  try { await app.ready; await sleep(30); await body(t); } finally { over = true; app.stop(); await sleep(0); off(); uninstall(); await host.dispose(); }
  assert.deepEqual(medeo.invalid, [], 'Medeo would have refused these calls');
  return medeo;
}
