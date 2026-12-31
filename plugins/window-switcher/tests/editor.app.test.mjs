// The page "Workspaces" of the settings in the whole plugin (feature 31, figure 9 of the additions): names, drawings, keys and order, and what
// a group takes. What is opened with a group, and what is taken back, is in tests/editor-box.app.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { USE } from './launching.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';
import { at, box, editing, edit, last } from './editing.mjs';

const chord = (t, id) => t.medeo.watch.chords.find(c => c.id === id)?.keys;
test('from the menu of the sidebar to the page about this very workspace; the others are one click away', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  await editing(t, 'w2'); assert.deepEqual([t.home().tab, at(t).name, at(t).keys, t.view().spaces.list.map(w => w.name)], ['spaces', '剪视频', '⌃⌥2', ['写方案', '剪视频']]);
  t.fromHome({ type: 'space', id: 'w1' }); await until(() => at(t).id === 'w1', 'the other one');
  assert.deepEqual(at(t).boxes.map(b => [b.name, b.span, b.priority, b.takes.map(k => [k.name, k.title])]), [['问 AI', '1–0', 'side', [['ChatGPT', undefined], ['Claude', undefined]]], ['写', '10–19', 'main', [['VS Code', 'app.tsx'], ['Obsidian', undefined]]], ['查', '20–29', 'side', [['Chrome', undefined]]]]);
}));
test('a name, a drawing and whether missing apps are opened count at once, in the sidebar as well (B19)', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  await editing(t, 'w1'); edit(t, { what: 'name', text: '  写  周报 ' }); edit(t, { what: 'icon', icon: 'pen' }); edit(t, { what: 'open', on: false }); edit(t, { what: 'name', text: '资料' }, 'look'); edit(t, { what: 'icon', icon: 'globe' }, 'look');
  await until(() => t.side().workspaces[0].name === '写 周报' && t.side().groups[2].icon === 'globe', 'the sidebar'); assert.deepEqual([t.side().groups[2].name, t.side().workspaces[0].icon, at(t).open], ['资料', 'pen', false]);
  edit(t, { what: 'name', text: '   ' }); edit(t, { what: 'icon', icon: '<b>' }); await sleep(40); assert.deepEqual([at(t).name, at(t).icon], ['写 周报', 'pen'], 'not that'); await until(() => t.kept('wm.workspace.w1')?.name === '写 周报', 'it to be written');
}));
test('groups and workspaces are put into another order: with that the numbers and the keys go (B14, table 3-4)', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  await editing(t, 'w1'); edit(t, { what: 'move', before: 'ai' }, 'look'); await until(() => t.side().groups[0].id === 'look', 'the sidebar'); assert.deepEqual(at(t).boxes.map(b => [b.id, b.span]), [['look', '1–0'], ['ai', '10–19'], ['write', '20–29']]);
  assert.equal(chord(t, 'space-w1'), 'Control+Alt+1'); edit(t, { what: 'move', before: null }); await until(() => t.view().spaces.list[0].id === 'w2' && chord(t, 'space-w2') === 'Control+Alt+1', 'the other one to be the first'); assert.equal(at(t).keys, '⌃⌥2');
}));
test('a key of its own: what somebody has is refused, one of another workspace too, and the usual one comes back', () => plugin({ storage: saved(USE, undefined, 'w1'), refused: { 'Command+Space': { error: 'shortcut_system', by: 'spotlight' } } }, async t => {
  const press = async keys => { const before = last(t, 'pressed'); t.fromHome({ type: 'press', id: 'space-w1', keys }); await until(() => last(t, 'pressed') !== before, 'an answer'); return last(t, 'pressed'); };
  await editing(t, 'w1'); assert.equal(at(t).own, undefined);
  for (const [keys, error] of [['Command+Space', '⌘空格 「聚焦搜索」在用'], ['Control+Alt+2', '⌃⌥2 「剪视频」在用'], ['Alt+3', '⌥3 「数字快捷键」在用'], ['Command+Tab', '⌘Tab 「窗口切换器」在用']]) assert.equal((await press(keys)).error, error);
  assert.equal((await press('Control+Alt+W')).error, undefined); await until(() => at(t).keys === '⌃⌥W' && at(t).own && chord(t, 'space-w1') === 'Control+Alt+W', 'its own key'); assert.equal(chord(t, 'space-w2'), 'Control+Alt+2');
  assert.equal((await press('Control+Alt+7')).error, undefined, 'nobody has the seventh'); t.fromHome({ type: 'press', id: 'space-w1', keys: null }); await until(() => at(t).keys === '⌃⌥1' && !at(t).own, 'the usual one');
}));
test('a group is added with a name of its own, and there are at most twelve (R21)', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  await editing(t, 'w1'); edit(t, { what: 'add' }); await until(() => last(t, 'added'), 'it'); assert.deepEqual([at(t).boxes.at(-1).name, at(t).boxes.at(-1).id, t.view().spaces.full], ['新的一组 1', last(t, 'added').id, undefined]);
  for (let n = 2; n <= 9; n++) { edit(t, { what: 'add' }); await until(() => at(t).boxes.length === 3 + n, 'another one'); } assert.deepEqual([at(t).boxes.at(-1).name, t.view().spaces.full], ['新的一组 9', true]); edit(t, { what: 'add' }); await sleep(30); assert.equal(at(t).boxes.length, 12);
}));
test('what a group takes: an app goes over from another one, and back; a kind of app; what is not on the lists stays as it is (add. 9.3, 9.4)', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  await editing(t, 'w1'); edit(t, { what: 'take', app: 'chrome' }, 'ai'); await until(() => t.toastText() === '「Chrome」从「查」挪到了「问 AI」', 'the line'); assert.deepEqual([box(t, 'ai').takes.map(k => k.name), box(t, 'look').takes], [['ChatGPT', 'Claude', 'Chrome'], []]);
  await until(() => t.side().groups[0].rows.some(r => r.id === 'ch1'), 'its windows'); assert.equal(t.medeo.count('window_management.set_frames'), 0, 'and nothing moves (R12)');
  t.press('undo'); await until(() => box(t, 'look').takes.length === 1 && box(t, 'ai').takes.length === 2, 'it to go back');
  edit(t, { what: 'take', kind: 'terminal' }, 'write'); await until(() => t.side().groups[1].rows.some(r => r.id === 'zs'), 'the terminal'); assert.deepEqual(box(t, 'write').takes.at(-1), { key: 'rule:kind terminal:', icon: '', name: '终端', kind: true });
  edit(t, { what: 'drop', key: 'rule:kind terminal:' }, 'write'); await until(() => !t.side().groups[1].rows.some(r => r.id === 'zs'), 'it to go again');
}));
