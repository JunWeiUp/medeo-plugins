// Deleted workspaces in the whole plugin (feature 33, R14, figure 11 of the additions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { at, edit, editing } from './editing.mjs';
import { USE } from './launching.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const DAY = 86400_000, gone = t => t.view().spaces.gone, names = t => t.view().spaces.list.map(w => w.name), parked = t => t.medeo.windows.filter(w => w.parked).map(w => w.id);
const spare = (n, more = {}) => ({ ...VIDEO, id: `x${n}`, name: `旧 ${n}`, order: 10 + n, containers: [{ ...VIDEO.containers[0], id: `xc${n}` }], ...more });
/** What this computer alone knows: where the groups are, what is opened with them, which window was put where. */
const KNOWN = { 'wm.device': { format: 1, device: { id: 'mac1', name: 'Mac', system: 'mac', seen: 1 }, configurations: [{ id: 'one', name: '只有一块屏', used: 1, displays: [], layouts: { w1: { ai: [0, 0, 0, 30, 100] }, w2: { cut: [0, 0, 0, 60, 100] }, lost: { q: [0, 0, 0, 50, 50] } } }], screens: { one: ['u1'] } }, 'wm.files': { cut: [{ id: 't-1', kind: 'file', name: 'a.mov' }], q: [{ id: 't-2', kind: 'file', name: 'b.mov' }] } };
test('deleted without being asked, and at once brought back where it was; the one in use gives back what it hid (add. 11.1, 11.2)', () => plugin({ storage: saved(USE, undefined, null) }, async t => {
  await until(() => t.side()?.launch, 'the workspaces'); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => parked(t).length === 6, 'the others to be hidden'); await editing(t, 'w1'); const frames = JSON.stringify(t.medeo.windows.map(w => [w.id, w.frame]).sort());
  edit(t, { what: 'remove' }); await until(() => !parked(t).length && names(t).join() === '剪视频', 'it to go'); await until(() => t.toastText() === '「写方案」删掉了，30 天内能恢复', 'the line'); assert.deepEqual([t.side().workspace, t.kept('wm.now').workspace, gone(t).map(g => [g.name, g.groups, g.days]), at(t).name], [undefined, null, [['写方案', 3, 30]], '剪视频']);
  assert.equal(JSON.stringify(t.medeo.windows.map(w => [w.id, w.frame]).sort()), frames, 'no window has moved');
  t.press('undo'); await until(() => names(t).join() === '写方案,剪视频' && t.side().workspace === 'w1' && parked(t).length === 6, 'all of it to be as before'); assert.deepEqual(gone(t), []);
}));
test('by a right click in the sidebar; another one than that in use changes nothing on screen; restored it comes last, with the key of that place (add. 11.3)', () => plugin({ storage: { ...saved(USE, undefined, 'w2'), ...KNOWN } }, async t => {
  await until(() => t.side(), 'the sidebar'); t.fromSide({ type: 'remove', id: 'w1' }); await until(() => t.side().workspaces.length === 1, 'it to go'); assert.equal(t.side().workspace, 'w2'); await editing(t, 'w2'); assert.equal(at(t).keys, '⌃⌥1');
  t.fromHome({ type: 'restore', id: 'w1' }); await until(() => names(t).join() === '剪视频,写方案' && at(t).id === 'w1', 'it, as the last one'); assert.deepEqual([at(t).keys, at(t).boxes.length, t.kept('wm.device').configurations[0].layouts.w1], ['⌃⌥2', 3, { ai: [0, 0, 0, 30, 100] }], 'with everything it had');
}));
test('for good only by a second step of its own, and with it goes what this computer knew of it, and of others nobody has any more (add. 11.4)', () => plugin({ storage: { ...saved({ ...USE, laid: ['w1', 'w2', 'lost'] }, undefined, 'w1'), ...KNOWN } }, async t => {
  await editing(t, 'w2'); edit(t, { what: 'remove' }); await until(() => gone(t).length === 1, 'it to go'); assert.ok(t.kept('wm.files').cut && t.kept('wm.device').configurations[0].layouts.w2, 'not yet'); t.fromHome({ type: 'purge', id: 'w1' }); await sleep(30); assert.equal(names(t).length, 1, 'only what was deleted');
  t.fromHome({ type: 'purge', id: 'w2' }); await until(() => !gone(t).length && !t.medeo.storage.has('wm.workspace.w2'), 'it to be gone'); await until(() => !t.kept('wm.files').cut, 'its files'); assert.deepEqual([t.kept('wm.files'), Object.keys(t.kept('wm.device').configurations[0].layouts), t.kept('wm.here').laid], [{}, ['w1'], ['w1']]);
}));
test('after thirty days they are gone; at most ten are kept, and none comes back where there is no room (add. 11.5)', async () => {
  const now = Date.now(), old = [spare(1, { trashed: now - 31 * DAY }), spare(2, { trashed: now - 29.5 * DAY }), ...Array.from({ length: 9 }, (_, i) => spare(3 + i, { trashed: now - (3 + i) * DAY }))];
  await plugin({ storage: saved(USE, [WRITING, VIDEO, ...old], 'w1') }, async t => {
    await editing(t, 'w1'); await until(() => gone(t).length === 10, 'the oldest to go'); assert.deepEqual([gone(t)[0].name, gone(t).at(-1).name, gone(t).at(-1).days], ['旧 3', '旧 2', 1]); await until(() => !t.medeo.storage.has('wm.workspace.x1'), 'from the disk as well');
    edit(t, { what: 'remove' }); await until(() => gone(t).length === 10 && gone(t)[0].name === '写方案', 'the newest'); assert.ok(!gone(t).some(g => g.name === '旧 2'));
  });
  await plugin({ storage: saved(USE, [...Array.from({ length: 20 }, (_, i) => spare(i)), spare(30, { trashed: now })], null) }, async t => { await editing(t, 'x0'); t.fromHome({ type: 'restore', id: 'x30' }); await until(() => t.toastText() === '最多 20 个工作区，先删掉一个再恢复', 'the line'); assert.equal(gone(t).length, 1); });
});
