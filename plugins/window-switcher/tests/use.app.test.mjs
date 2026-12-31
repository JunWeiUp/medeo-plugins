// How the user arranges the sidebar, in the whole plugin: grouping, order, range and pinning (feature 18).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, SCREEN, plugin, sleep, until, win } from './host.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const TWO = { screens: [SCREEN('1'), SCREEN('2', 1500)], windows: DESK().map(w => ['ch1', 'ch2', 'wx'].includes(w.id) ? { ...w, display_id: '2' } : w) };
const front = t => t.medeo.windows.find(w => w.focused)?.id;
/** The pointer leaves; without being pinned the sidebar goes. */
const leave = (t, n = 1) => { t.medeo.pointer = { ...t.medeo.pointer, x: 900 }; t.fromSide({ type: 'leave' }, n); };
const shown = async (t, n = 1) => { await until(() => t.side(n)?.groups.length, `sidebar ${n}`); };

test('each display has its own grouping and range, and they stay (B4, CTX15, CTX24)', async () => {
  const medeo = await plugin(TWO, async t => {
    await t.slide(1); t.fromSide({ type: 'group', group: 'none' }, 1); await until(() => t.side(1).group === 'none', 'no groups'); assert.deepEqual(t.groups(1), [['', 'vs1', 'vs2', 'ob', 'ch1', 'ch2', 'gpt', 'cl', 'wx', 'fs', 'fd', 'zs', 'md']]);
    await t.slide(2); assert.equal(t.side(2).group, 'app'); t.fromSide({ type: 'range', range: 'display' }, 2); await until(() => t.side(2).range === 'display', 'the range');
    assert.deepEqual([t.groups(2), t.side(2).missing, t.side(1).range, t.side(1).missing], [[['Chrome', 'ch1', 'ch2'], ['微信', 'wx']], 9, 'all', 0]);
    await until(() => t.kept('wm.here').sides?.u2, 'it to be written');
  });
  assert.deepEqual(medeo.storage.get('wm.here').sides, { u1: { group: 'none', range: 'all', pinned: false }, u2: { group: 'app', range: 'display', pinned: false } });
  await plugin({ ...TWO, storage: medeo.storage }, async t => {
    await t.slide(2); assert.deepEqual([t.side(2).range, t.side(2).missing], ['display', 9]);
    t.medeo.edit('fs', { display_id: '2' }); await until(() => t.row('fs', 2), 'a window that was moved here'); t.fromSide({ type: 'range', range: 'all' }, 2); await until(() => t.side(2).missing === 0 && t.rows(2).length === 12, 'all of them');
  });
});
test('only this Space: windows of another one, or of another virtual desktop, are left out, and it says how many', () => plugin({ windows: DESK().map(w => w.id === 'wx' || w.id === 'fs' ? { ...w, space: 'elsewhere' } : w) }, async t => {
  await t.slide(); t.fromSide({ type: 'range', range: 'space' }); await until(() => t.side().missing === 2, 'the two to go'); assert.ok(!t.row('wx') && !t.row('fs')); await sleep(20); await t.find(); assert.ok(t.results().includes('wx'), 'the search still has all');
}));
test('by use there is only with a workspace; without one any more it is by app again', async () => {
  await plugin({}, async t => { await t.slide(); assert.deepEqual([t.side().workspaces, t.side().group], [[], 'app']); });
  await plugin({ storage: saved({ sides: { u1: { group: 'use', range: 'all', pinned: false } } }, undefined, 'w1') }, async t => {
    await t.slide(); assert.deepEqual([t.side().group, t.side().workspace, t.side().workspaces.map(w => w.name)], ['use', 'w1', ['写方案', '剪视频']]);
    assert.deepEqual(t.side().groups.map(g => [g.kind, g.name, g.span ?? '', g.rows.map(r => r.id).join()]), [['use', '问 AI', '1–0', 'gpt,cl'], ['use', '写', '10–19', 'vs1,ob'], ['use', '查', '20–29', 'ch1,ch2'], ['rest', '未分配', '', 'vs2,wx,fs,fd,zs,md']]);
  });
  await plugin({ storage: saved({ sides: { u1: { group: 'use', range: 'all', pinned: false } } }, []) }, async t => { await t.slide(); assert.equal(t.side().group, 'app'); });
});
test('pinned it stays; two fingers to the left put it away for now, and the edge brings it back, still pinned (B5, CTX18)', () => plugin({}, async t => {
  await t.slide(); t.fromSide({ type: 'pin', on: true }); await until(() => t.side().pinned, 'it to be pinned'); leave(t); await sleep(900); assert.ok(t.shows('side-1'));
  t.fromSide({ type: 'pick', id: 'ob' }); await until(() => front(t) === 'ob', 'the window'); await sleep(250); assert.ok(t.shows('side-1'), 'also when a window was chosen');
  t.fromSide({ type: 'away' }); await until(() => !t.shows('side-1'), 'it to go'); assert.ok(t.kept('wm.here').sides.u1.pinned); t.medeo.changed(DESK()); await sleep(80); assert.ok(!t.shows('side-1'), 'nothing else brings it back'); assert.deepEqual(t.medeo.edges.line, ['1']);
  await t.slide(); await until(() => t.shows('side-1') && t.side().pinned, 'it to come back'); leave(t); await sleep(900); assert.ok(t.shows('side-1')); assert.equal(t.medeo.count('window_management.set_frames'), 0, 'no window makes room by itself');
  t.fromSide({ type: 'pin', on: false }); await until(() => !t.shows('side-1'), 'it to go, as the pointer is not there');
}));
test('pinned it is there again after a restart, but not over a full screen', () => plugin({ storage: saved({ sides: { u1: { group: 'app', range: 'all', pinned: true } } }, []) }, async t => {
  await until(() => t.shows('side-1'), 'the sidebar'); t.medeo.changed([win('v', 'Zoom', '会议', { fullscreen: true, focused: true }), ...DESK().map(w => ({ ...w, focused: false }))]); await until(() => !t.shows('side-1'), 'it to make way');
  t.medeo.changed(DESK()); await until(() => t.shows('side-1'), 'it to come back');
}));
test('a row is dragged within its group, a group among the others; the order survives a restart (B6, add. 1.1, 1.2)', async () => {
  const ids = t => t.groups().slice(0, 3);
  const medeo = await plugin({}, async t => {
    await t.slide(); t.fromSide({ type: 'move', id: 'ch2', before: 'ch1' }); await until(() => ids(t)[2][1] === 'ch2', 'the row to move'); t.fromSide({ type: 'move-group', id: 'chrome', before: 'vscode' }); await until(() => ids(t)[0][0] === 'Chrome', 'the group to move');
    assert.deepEqual(ids(t), [['Chrome', 'ch2', 'ch1'], ['VS Code', 'vs1', 'vs2'], ['Obsidian', 'ob']]); t.fromSide({ type: 'move-group', id: 'chrome', after: 'vscode' }); await until(() => ids(t)[1][0] === 'Chrome', 'the group to move again');
    t.fromSide({ type: 'group', group: 'none' }); await until(() => t.side().group === 'none', 'no groups'); assert.deepEqual(t.rows().slice(0, 5).map(r => r.id), ['vs1', 'vs2', 'ob', 'ch1', 'ch2'], 'each grouping has an order of its own'); t.fromSide({ type: 'group', group: 'app' }); await until(() => t.side().group === 'app', 'groups');
    await until(() => t.kept('wm.here').order?.apps[1] === 'chrome', 'it to be written'); await sleep(2200);
  });
  await plugin({ storage: medeo.storage, windows: medeo.windows.map(w => ({ ...w, id: `n-${w.id}` })) }, async t => { await t.slide(); await until(() => t.groups()[1][1] === 'n-ch2', 'the windows to be known again'); assert.deepEqual(ids(t), [['VS Code', 'n-vs1', 'n-vs2'], ['Chrome', 'n-ch2', 'n-ch1'], ['Obsidian', 'n-ob']]); });
});

const USE = (more = {}) => ({ storage: { ...saved({ sides: { u1: { group: 'use', range: 'all', pinned: true } } }, undefined, 'w1'), ...more } }), group = (t, name) => t.side().groups.find(g => g.name === name)?.rows.map(r => r.id);
test('dragged into another container a window belongs there, before any rule, also when its app was started again; it can be undone (B20, add. 1.5)', () => plugin(USE(), async t => {
  await shown(t); t.fromSide({ type: 'assign', id: 'zs', container: 'write' }); await until(() => group(t, '写').includes('zs'), 'the row to move'); await until(() => t.toastText(), 'the line'); assert.equal(t.toastText(), '「终端 medeo — -zsh — 80×24」以后分配到「写」');
  t.press('undo'); await until(() => group(t, '未分配').includes('zs'), 'it to go back');
  t.fromSide({ type: 'assign', id: 'gpt', container: 'write' }); await until(() => group(t, '写').includes('gpt'), 'the hand to win over the rule'); assert.deepEqual(group(t, '问 AI'), ['cl']); await sleep(80);
  const gpt = t.medeo.windows.find(w => w.id === 'gpt'); t.medeo.changed(t.medeo.windows.filter(w => w !== gpt)); await until(() => !t.rows().some(r => r.id === 'gpt'), 'the app to quit'); await sleep(450); t.medeo.changed([{ ...gpt, id: 'gpt-2' }, ...t.medeo.windows]); await until(() => group(t, '写').includes('gpt-2'), 'the window to be known again');
}));
test('groups by use are dragged as well, and with them their numbers', () => plugin(USE(), async t => {
  await shown(t); t.fromSide({ type: 'move-group', id: 'look', before: 'ai' }); await until(() => t.side().groups[0].name === '查', 'the group to move'); assert.deepEqual(t.side().groups.slice(0, 3).map(g => [g.name, g.span]), [['查', '1–0'], ['问 AI', '10–19'], ['写', '20–29']]);
  await until(() => t.kept('wm.workspace.w1').containers.map(c => c.id).join() === 'look,ai,write', 'it to be written');
}));
