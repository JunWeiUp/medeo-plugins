// What 0.3.0 stored, written by 0.3.0 itself: its worker runs against its own scripted Medeo, the messages are those its page
// sends, and what it put into storage and on the account is saved next to this file. The migration is tested with these.
//
// They were made at 3937a14, the last commit with that code. To make them again:
//   git worktree add /tmp/ws-0.3.0 3937a14 && ln -s "$PWD/node_modules" /tmp/ws-0.3.0/node_modules
//   node plugins/window-switcher/tests/fixtures/0.3.0/make.mjs /tmp/ws-0.3.0/plugins/window-switcher
// Every title in here is made up. The one with "SECRET" must never be found on an account.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const plugin = path.resolve(process.argv[2]);
const { desktop, sleep, until, win } = await import(pathToFileURL(path.join(plugin, 'tests/desktop.mjs')));
const APPS = { Chrome: 'com.google.Chrome', Code: 'com.microsoft.VSCode', Claude: 'com.anthropic.claudefordesktop', 微信: 'com.tencent.xinWeChat', Notion: 'notion.id', Obsidian: 'md.obsidian', 'Acme Notes': 'com.acme.notes', Slack: 'com.tinyspeck.slackmacgap', Figma: 'com.figma.Desktop', Zed: 'dev.zed.Zed', Spotify: 'com.spotify.client' };
const w = (id, app, title, more = {}) => ({ ...win(id, app, title, more), application_id: APPS[app], bundle_id: APPS[app], parked: false, role: 'standard', document_key: '', class_name: '', ...more });
const screen = (id, uuid, x, width, height, primary) => ({ id, uuid, name: primary ? 'Built-in Retina Display' : 'DELL U2720Q', primary, scale: 2, frame: { x, y: 0, width, height }, visible_frame: { x, y: 40, width, height: height - 40 } });
const LAP = screen('1', '37D8832A-2D66-02CA-B9F7-8F30A301B230', 0, 1500, 980, true), WIDE = screen('2', '9E3C1B52-0C4F-4A61-8E57-5D0C6B1E77AA', 1500, 2560, 1440, false);
const DESK = [
  w('w1', 'Code', 'app.tsx — medeo', { focused: true, frame: { x: 750, y: 40, width: 750, height: 940 } }), w('w2', 'Code', 'README.md — medeo-docs', { frame: { x: 750, y: 40, width: 750, height: 940 } }),
  w('w3', 'Chrome', '对象状态 SSOT - Google Chrome', { frame: { x: 0, y: 40, width: 750, height: 940 } }), w('w4', 'Chrome', 'SECRET 工资表 - Google Chrome', { frame: { x: 0, y: 40, width: 750, height: 940 } }),
  w('w5', 'Claude', '方案评审'), w('w6', '微信', '产品群'), w('w7', 'Notion', '竞品笔记'), w('w8', 'Acme Notes', 'SECRET 日记'),
];
const disk = desk => { const out = {}; for (const [name, a] of desk.calls) if (name === 'storage.set') out[a.key] = a.value; return out; };
const save = async (name, value) => { await writeFile(new URL(`./${name}.json`, import.meta.url), `${JSON.stringify(value, null, 1)}\n`); console.log(name, JSON.stringify(value).length); };
const settle = () => sleep(60);
/** The side panel, as the user opens it, with one message after the other. */
async function side(desk, ...messages) {
  if (!desk.panel?.visible) { desk.edge(); await until(() => desk.panel?.visible, 'the panel'); }
  for (const m of messages) { desk.say(m); await settle(); }
}
const close = async desk => { desk.say({ type: 'cancel' }); await until(() => !desk.panel?.visible, 'the panel to go'); };
const put = (window, slot, title) => [{ type: 'edit', window }, { type: 'put', window, slot, ...(title ? { title } : {}) }];
const box = (desk, slot) => desk.last('show').boxes.find(b => b.slot === slot).id;
const tab = (desk, name) => desk.last('show').tabs.find(t => t.name === name).id;
const rename = (desk, slot, name) => [{ type: 'edit', container: box(desk, slot) }, { type: 'rename', container: box(desk, slot), name }, { type: 'edit' }];
const choose = async (desk, text, id) => { await side(desk, { type: 'look' }, { type: 'find', text }, { type: 'pick', id }); await until(() => !desk.panel.visible, 'the switch'); await sleep(80); };
const base = { able: true, opens: true, windows: DESK, screens: [LAP], pointer: { x: 0, y: 500, modifiers: [] } };

// ---------------------------------------------------------------- only containers
await desktop(base, async desk => {
  await side(desk, ...put('w3', 1), ...put('w1', 2, 'medeo'), ...put('w6', 3), ...put('w8', 5));
  await side(desk, ...rename(desk, 1, '查')); await close(desk);
  await choose(desk, 'me', 'w2'); await choose(desk, 'SECRET 工资', 'w4');
  await save('containers', disk(desk));
});

// ---------------------------------------------------------------- workspaces that share a container, and everything else there is
await desktop(base, async desk => {
  await side(desk, ...put('w3', 1), ...put('w1', 2), ...put('w5', 3), ...put('w6', 4), ...put('w7', 6));
  await side(desk, ...rename(desk, 1, '查'), ...rename(desk, 2, '写'), ...rename(desk, 3, '问 AI'));
  for (const name of ['写方案', '剪视频']) await side(desk, { type: 'edit', create: true }, { type: 'create', name, save: false });
  const [write, cut] = [tab(desk, '写方案'), tab(desk, '剪视频')], [look, code, ask, chat, notes] = [1, 2, 3, 4, 6].map(n => box(desk, n));
  await side(desk, { type: 'edit', workspace: write }, ...[look, code, ask].map(container => ({ type: 'member', workspace: write, container })), { type: 'keys', workspace: write, keys: 'Control+Alt+1' });
  await side(desk, { type: 'edit', workspace: cut }, ...[code, chat].map(container => ({ type: 'member', workspace: cut, container })), { type: 'keys', workspace: cut, keys: 'Control+Alt+2' }, { type: 'edit' });
  await side(desk, { type: 'main', container: code, on: true }, { type: 'limit', container: look, capacity: 1, overflow: 'stack' }, { type: 'limit', container: chat, capacity: 2, overflow: 'stash' });
  // Places on the laptop alone, then with the display beside it.
  const region = (container, display, ...area) => ({ type: 'region', container, display, area });
  await side(desk, region(ask, LAP.uuid, 0, 0, 0.5, 0.5), region(look, LAP.uuid, 0, 0.5, 0.5, 0.5), region(code, LAP.uuid, 0.5, 0, 0.5, 1));
  await close(desk);
  desk.screens = [LAP, WIDE]; desk.ring('displays'); await sleep(80);
  await side(desk, region(code, WIDE.uuid, 0, 0, 1, 1), region(ask, LAP.uuid, 0, 0, 1, 1), { type: 'region', container: look, display: LAP.uuid, area: null });
  // By hand: one window elsewhere, one out of its container, one set aside.
  await side(desk, { type: 'edit', window: 'w2' }, { type: 'put', window: 'w2', slot: 6, title: 'README.md — medeo-docs' }, { type: 'edit', window: 'w4' }, { type: 'out', window: 'w4' }, { type: 'edit', window: 'w8' }, { type: 'stash', window: 'w8' });
  await side(desk, { type: 'edit', window: 'w8', names: true }, { type: 'add-name', window: 'w8', name: 'Acme 笔记' }, { type: 'edit' });
  await side(desk, { type: 'leave-app', window: 'w6', on: true });
  await side(desk, { type: 'attach', container: code });
  for (const m of [{ target: { id: 'file-1', kind: 'folder', name: 'medeo' } }, { address: 'https://example.com/spec' }]) { desk.host.emitMessage({ type: 'target-add', container: code, ...m }); await settle(); }
  await choose(desk, 'cl', 'w5'); await choose(desk, 'me', 'w2');
  await side(desk, { type: 'go', workspace: write }); await sleep(200);
  await side(desk, { type: 'tool', do: 'pause' }); await close(desk);
  await sleep(3600); // what was learned of the windows is stored
  await save('workspaces', disk(desk));
});

// ---------------------------------------------------------------- all nine numbers in use
const nine = ['Code', 'Chrome', 'Claude', '微信', 'Notion', 'Obsidian', 'Slack', 'Figma', 'Zed'].map((app, i) => w(`n${i}`, app, `${app} ${i}`));
await desktop({ ...base, windows: nine }, async desk => {
  for (const [i, one] of nine.entries()) await side(desk, ...put(one.id, i + 1));
  await side(desk, { type: 'edit', create: true }, { type: 'create', name: '工作区 1', save: false });
  const one = tab(desk, '工作区 1');
  await side(desk, ...[1, 2, 3, 4].map(n => ({ type: 'member', workspace: one, container: box(desk, n) })), { type: 'edit' }); await close(desk);
  await save('nine', disk(desk));
});

// ---------------------------------------------------------------- two devices of one account
const records = new Map(), plain = () => Object.fromEntries([...records].map(([id, fields]) => [id, structuredClone(fields)]));
const round = desk => sleep(500).then(() => desk);
let kept;
await desktop({ ...base, account: { records } }, async desk => {
  await side(desk, ...put('w3', 1), ...put('w1', 2)); await side(desk, ...rename(desk, 1, '查'), ...rename(desk, 2, '写'));
  await side(desk, { type: 'edit', create: true }, { type: 'create', name: '写方案', save: false });
  const write = tab(desk, '写方案');
  await side(desk, ...[1, 2].map(n => ({ type: 'member', workspace: write, container: box(desk, n) })), { type: 'edit' }); await close(desk);
  await round(desk); await save('device-a', { storage: disk(desk), account: plain() });
});
await desktop({ ...base, account: { records } }, async desk => {
  await round(desk); await side(desk, ...put('w5', 3)); await close(desk);
  await round(desk); kept = disk(desk); await save('device-b', { storage: kept, account: plain() });
});
// A has the new version by now, B goes on with this one and makes something of its own.
await desktop({ ...base, account: { records }, storage: { welcomed: true, ...kept } }, async desk => {
  await round(desk); await side(desk, ...put('w7', 4)); await side(desk, ...rename(desk, 4, '记')); await side(desk, { type: 'edit', create: true }, { type: 'create', name: '回家', save: false });
  const home = tab(desk, '回家');
  await side(desk, { type: 'member', workspace: home, container: box(desk, 4) }, { type: 'member', workspace: home, container: box(desk, 2) }, { type: 'edit' }); await close(desk);
  await round(desk); await save('device-b-later', { storage: { ...kept, ...disk(desk) }, account: plain() });
});
process.exit(0);
