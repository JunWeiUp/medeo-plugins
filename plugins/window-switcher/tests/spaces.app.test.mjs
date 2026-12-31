// The sidebar by use in the whole plugin (feature 24): workspaces first of all while none is open, their groups with numbers, a grey row for
// what is not open, and the menu at the top.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, plugin, sleep, until, win } from './host.mjs';
import { ARRANGED, saved } from './preview-scenes.mjs';

const USE = { sides: { u1: { group: 'use', range: 'all', pinned: true } } }, front = t => t.medeo.windows.find(w => w.focused)?.id;
const with_ = (more = {}, now = 'w1') => ({ storage: saved(USE, undefined, now), ...more });
const shown = async t => { await until(() => t.side(), 'the sidebar'); await until(() => t.rows().length || t.side().launch, 'its rows'); }, group = (t, name) => t.side().groups.find(g => g.name === name)?.rows.map(r => r.state === 'missing' || r.state === 'absent' ? `${r.name}: ${r.state}` : r.id);
const finder = () => [win('fd', '访达', '下载', { focused: true })];

test('the computer was started and nothing is open: the workspaces come first, with how many windows each has and its keys (WF-4)', () => plugin(with_({ windows: finder() }), async t => {
  await shown(t); await until(() => t.side().workspaces[0].count === 5, 'the apps to be known');
  assert.deepEqual([t.side().launch, t.side().group, t.side().workspace, t.side().workspaces], [true, 'app', undefined, [{ id: 'w1', name: '写方案', icon: '', keys: '⌃⌥1', count: 5 }, { id: 'w2', name: '剪视频', icon: '', keys: '⌃⌥2', count: 2 }]]); assert.deepEqual(t.groups(), [['访达', 'fd']]);
  t.medeo.born('VS Code', 'app.tsx — medeo'); await until(() => t.side().workspace === 'w1', 'its first window'); assert.deepEqual([t.side().launch, t.side().group, group(t, '写')], [undefined, 'use', [t.medeo.windows.find(w => w.application === 'VS Code').id, 'Obsidian: missing']]);
}));
test('what was there the last time has a grey row with its title, last in its group, with a number; a click opens it, and it goes to its place (WF-4, R2)', async () => {
  const at = (x, y, width, height) => ({ x, y, width, height });
  const medeo = await plugin({ windows: ARRANGED({ win, W: 1500, H: 980 }), storage: saved({}, []) }, async t => { await t.slide(); t.fromSide({ type: 'save' }); await until(() => t.sheet(), 'the dialog'); t.fromSheet({ type: 'save', name: '写方案', names: [] }); await until(() => t.side().workspace, 'the workspace'); await sleep(1500); });
  const cl = medeo.windows.find(w => w.id === 'cl').frame; assert.deepEqual(cl, at(300, 505, 290, 445));
  // Started again: every window has another id, and two of them are not there.
  await plugin({ storage: medeo.storage, windows: medeo.windows.filter(w => !['cl', 'ob'].includes(w.id)).map(w => ({ ...w, id: `n-${w.id}` })), opens: { Claude: ['方案评审'] } }, async t => {
    await t.slide(); await until(() => t.side().missing_here === 2, 'the two that are missing'); const grey = t.rows().filter(r => r.state === 'missing'); assert.deepEqual(grey.map(r => [r.name, r.title, r.why]), [['Claude', '方案评审', 'missing'], ['Obsidian', '方案笔记', 'missing']]); assert.deepEqual(t.groups().map(g => g.length), [3, 3, 3]);
    t.medeo.keys.alone('numbers', true); await until(() => t.row(grey[0].id)?.number, 'the numbers'); assert.equal(t.row(grey[0].id).number, '2'); t.medeo.keys.alone('numbers', false);
    t.fromSide({ type: 'pick', id: grey[0].id }); await until(() => t.medeo.windows.some(w => w.title === '方案评审'), 'its app'); assert.deepEqual(t.medeo.started, [['Claude', [], true]]);
    const back = () => t.medeo.windows.find(w => w.title === '方案评审'); await until(() => back().frame.x === 300, 'it to go to its place'); const f = back().frame; assert.ok(Math.abs(f.y - cl.y) < 3 && Math.abs(f.height - cl.height) < 3, 'its own part of it'); await sleep(200); await t.slide(); await until(() => t.side().missing_here === 1, 'the grey row to go');
  });
});
test('one that is not installed says so and leads to its download page, in the browser that was used last (R6, WF-6)', () => plugin(with_({ installed: ['Google Chrome', 'VS Code', 'Claude'], windows: DESK().filter(w => w.application !== 'Obsidian' && w.application !== 'ChatGPT') }), async t => {
  await shown(t); await until(() => group(t, '写').includes('Obsidian: absent'), 'it to be known'); const ob = t.rows().find(r => r.name === 'Obsidian'); assert.ok(ob.get); assert.equal(t.side().missing_here, undefined ?? 0, 'none that could be opened');
  t.fromSide({ type: 'get', id: ob.id }); await until(() => t.medeo.started, 'the browser'); assert.deepEqual(t.medeo.started, [['Google Chrome', ['https://obsidian.md/download'], true]]);
  // Installed meanwhile: a click on the row opens it.
  await sleep(50); t.medeo.installed.push('Obsidian'); t.fromSide({ type: 'pick', id: ob.id }); await until(() => t.medeo.windows.some(w => w.application === 'Obsidian'), 'it to be opened');
}));
test('one that does not open says so', () => plugin(with_({ fail: { 'launch:Obsidian': 'application_launch_failed' }, windows: DESK().filter(w => w.application !== 'Obsidian') }), async t => { await shown(t); await until(() => group(t, '写').length === 2, 'the row'); t.fromSide({ type: 'pick', id: t.rows().find(r => r.name === 'Obsidian').id }); await until(() => t.toastText() === '「Obsidian」没有打开，请再试一次', 'the line'); }));
test('the menu: no workspace brings every window back and lists the workspaces again; and back to before anything was arranged, which can be undone (add. 8.3, 8.4)', () => plugin(with_({}, null), async t => {
  await shown(t); assert.deepEqual([t.side().launch, t.side().group], [true, 'app']); const before = Object.fromEntries(t.medeo.windows.map(w => [w.id, w.frame]));
  const frames = () => Object.fromEntries(t.medeo.windows.map(w => [w.id, w.frame])), go = async () => { t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.side().workspace === 'w1' && t.medeo.windows.some(w => w.parked), 'the workspace'); };
  await go(); assert.ok(t.row('md').state === 'away'); const there = frames();
  t.fromSide({ type: 'workspace', id: null }); await until(() => t.side().launch && !t.medeo.windows.some(w => w.parked), 'every window'); assert.equal(t.side().workspace, undefined); assert.deepEqual(frames(), there, 'where they are');
  await go(); assert.ok(t.side().restore); t.fromSide({ type: 'restore' }); await until(() => t.toastText() === '窗口都回到了整理前的位置', 'the line'); assert.deepEqual([frames(), t.side().launch, t.medeo.windows.filter(w => w.parked)], [before, true, []]);
  t.press('undo'); await until(() => t.side().workspace === 'w1', 'it to be undone'); assert.deepEqual(frames(), there);
  // With nothing to put back there is nothing to undo either, least of all what was done before that.
  t.fromSide({ type: 'restore' }); await until(() => t.toast().buttons.length, 'the line'); const said = t.toast(); t.fromSide({ type: 'restore' }); await until(() => t.toast() !== said, 'it again'); assert.deepEqual(t.toast().buttons, []);
}));
test('by use cannot be chosen while there is nothing to group by, and what was chosen before stays', () => plugin(with_({ windows: finder() }), async t => {
  await shown(t); t.fromSide({ type: 'group', group: 'app' }); await sleep(60); assert.equal(t.kept('wm.here').sides.u1.group, 'use'); t.medeo.born('Obsidian', 'n'); await until(() => t.side().group === 'use', 'by use');
}));
test('with nothing in front the window in use is not left behind', () => plugin(with_(), async t => { await shown(t); t.fromSide({ type: 'pick', id: 'ob' }); await until(() => front(t) === 'ob', 'the window'); }));
