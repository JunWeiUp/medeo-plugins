// The stash in the whole plugin (feature 32, B26, figure 10 of the additions): a window that is put aside is out of sight at once, and one
// click brings it back to where it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { USE } from './launching.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const parked = (t, id) => !!t.medeo.windows.find(w => w.id === id)?.parked, front = t => t.medeo.windows.find(w => w.focused)?.id, stash = t => t.side().groups.find(g => g.kind === 'stash')?.rows.map(r => r.id) ?? [], inside = (t, name) => t.side().groups.find(g => g.name === name)?.rows.map(r => r.id) ?? [];
const away = (t, id) => t.fromSide({ type: 'assign', id, container: 'stash' }), PINNED = { sides: { u1: { group: 'app', range: 'all', pinned: true } } };
test('put aside without any workspace: out of sight, a row at the end, the keyboard goes to the window before it, and it can be undone (add. 10.2)', () => plugin({ storage: saved(PINNED, []) }, async t => {
  await until(() => t.side(), 'the sidebar'); assert.deepEqual([t.side().aside, stash(t)], [true, []]); away(t, 'vs1'); await until(() => stash(t).join() === 'vs1', 'the row'); assert.deepEqual([parked(t, 'vs1'), front(t), t.side().groups.at(-1).name], [true, 'vs2', '暂存']);
  await until(() => t.toastText() === '「VS Code app.tsx — medeo」放进了暂存', 'the line'); t.press('undo'); await until(() => !parked(t, 'vs1') && front(t) === 'vs1' && !stash(t).length, 'it to be back');
  away(t, 'wx'); await until(() => stash(t).join() === 'wx', 'another one'); assert.equal(front(t), 'vs1', 'one that is not in use changes nothing'); t.fromSide({ type: 'pick', id: 'wx' }); await until(() => !parked(t, 'wx') && front(t) === 'wx' && inside(t, '微信').join() === 'wx', 'one click brings it back');
}));
test('whatever workspace is shown it stays there; taken back it is in its former group, or takes the user to its workspace (add. 10.3)', () => plugin({ storage: saved(USE, [WRITING, VIDEO], null) }, async t => {
  const go = async id => { t.fromSide({ type: 'workspace', id }); await until(() => t.side().workspace === id && parked(t, id === 'w1' ? 'wx' : 'cl'), id); };
  await until(() => t.side()?.launch, 'the workspaces'); await go('w1'); away(t, 'cl'); await until(() => stash(t).join() === 'cl', 'it'); await go('w2'); away(t, 'wx'); await until(() => stash(t).length === 2, 'both'); await go('w1'); assert.deepEqual([parked(t, 'cl'), inside(t, '问 AI')], [true, ['gpt']]);
  t.fromSide({ type: 'pick', id: 'cl' }); await until(() => inside(t, '问 AI').includes('cl') && front(t) === 'cl', 'its group'); assert.equal(t.side().workspace, 'w1');
  t.fromSide({ type: 'pick', id: 'wx' }); await until(() => t.side().workspace === 'w2' && front(t) === 'wx' && inside(t, '聊').includes('wx'), 'its workspace'); assert.deepEqual(stash(t), []);
}));
test('a row is dragged out of the stash into a group, and back again by undo; a window itself is dropped on the place for it (B20, B26)', () => plugin({ storage: saved(USE, [WRITING, VIDEO], 'w1') }, async t => {
  await until(() => t.side(), 'the sidebar'); t.fromSide({ type: 'zones', zones: [{ group: 'ai', top: 40, height: 100 }, { group: 'stash', top: 900, height: 40 }] }); await until(() => t.medeo.edges?.drops?.some(d => d.id === '1:stash' && d.y === 940), 'the place'); t.medeo.over('zs', '1:stash'); await until(() => t.seen.some(m => m.type === 'over' && m.group === 'stash'), 'it to be lit');
  t.medeo.drop('zs', '1:stash'); await until(() => stash(t).join() === 'zs' && parked(t, 'zs'), 'it');
  t.fromSide({ type: 'assign', id: 'zs', container: 'write' }); await until(() => inside(t, '写').includes('zs') && !parked(t, 'zs'), 'the group'); await until(() => /以后分配到「写」/.test(t.toastText() ?? ''), 'the line'); t.press('undo'); await until(() => stash(t).join() === 'zs' && parked(t, 'zs'), 'it to be put aside again');
  t.fromSide({ type: 'assign', id: 'zs', container: null }); await until(() => inside(t, '未分配').includes('zs') && !parked(t, 'zs'), 'in none of them');
}));
test('opened from the Dock it is taken back, and what was minimized before as well (add. 10.4)', () => plugin({ storage: saved(PINNED, []) }, async t => {
  await until(() => t.side(), 'the sidebar'); t.medeo.edit('ob', { minimized: true }); away(t, 'wx'); away(t, 'ob'); await until(() => stash(t).length === 2, 'both'); t.medeo.front('wx'); await until(() => stash(t).join() === 'ob', 'the first'); t.medeo.front('ob'); await until(() => !stash(t).length, 'the second');
}));
test('put aside the moment it was opened, before anybody has looked at it: it is in the stash, and there is one record of it', () => plugin({ storage: saved(USE, [WRITING, VIDEO], null) }, async t => {
  await until(() => t.side(), 'the sidebar'); await sleep(700); const id = t.medeo.born('Slack', '产品群'); await until(() => t.row(id), 'its row'); away(t, id); await sleep(900); assert.deepEqual([parked(t, id), stash(t)], [true, [id]]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].flatMap(n => t.kept(`wm.windows.${n}`) ?? []).filter(b => b.osWindow === id).map(b => b.stash !== undefined), [true]);
}));
test('one that cannot be hidden stays, and that is said', () => plugin({ storage: saved(PINNED, []), fail: { 'hide:fd': 'window_fullscreen' } }, async t => {
  await until(() => t.side(), 'the sidebar'); away(t, 'fd'); await until(() => t.toastText() === '没能把「访达 下载」藏起来', 'the line'); await sleep(30); assert.deepEqual([stash(t), parked(t, 'fd')], [[], false]);
}));
test('all are there when Medeo ends, and in the stash again when it is back (add. 10.5)', async () => {
  const first = await plugin({ storage: saved(PINNED, []) }, async t => { await until(() => t.side(), 'the sidebar'); await sleep(300); away(t, 'wx'); await until(() => stash(t).length, 'it'); await sleep(2200); });
  await plugin({ storage: first.storage }, async t => { await until(() => parked(t, 'wx') && stash(t).join() === 'wx', 'it again'); });
});
