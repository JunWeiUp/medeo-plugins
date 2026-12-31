// One group on the page "Workspaces" (feature 31): which windows go into it, how many, what is opened with it, and that it can be brought back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, plugin, sleep, until, win } from './host.mjs';
import { USE } from './launching.mjs';
import { WRITING, saved } from './preview-scenes.mjs';
import { at, box, editing, edit, last } from './editing.mjs';

const inside = (t, i) => t.side().groups[i].rows.map(r => r.id);
test('by the title: first which windows that takes, and one that was put elsewhere by hand is not among them (B19, add. 9.5)', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  const ask = async text => { t.fromHome({ type: 'preview', app: 'vscode', text, into: 'look' }); await until(() => last(t, 'preview')?.text === text, 'an answer'); return last(t, 'preview').windows; };
  await editing(t, 'w1'); assert.deepEqual([await ask('readme'), await ask('没有'), await ask('app')], [['VS Code README — medeo-docs'], [], []], 'the longer words of the other group count');
  t.fromSide({ type: 'assign', id: 'vs2', container: 'ai' }); await until(() => inside(t, 0).includes('vs2'), 'it by hand'); assert.deepEqual(await ask('README'), []);
  edit(t, { what: 'take', app: 'vscode', title: 'README' }, 'look'); await until(() => box(t, 'look').takes.length === 2, 'the rule'); assert.deepEqual([box(t, 'look').takes[1].title, inside(t, 0).includes('vs2')], ['README', true]);
  const tag = box(t, 'ai').takes.find(k => k.window); assert.deepEqual([tag.name, tag.title], ['VS Code', 'README — medeo-docs']); edit(t, { what: 'drop', key: tag.key }, 'ai'); await until(() => inside(t, 2).includes('vs2'), 'it to go where the rules say'); assert.equal(box(t, 'ai').takes.length, 2);
  edit(t, { what: 'take', app: 'vscode', title: '  ' }, 'look'); edit(t, { what: 'take' }, 'look'); await sleep(30); assert.equal(box(t, 'look').takes.length, 2, 'nothing is no rule');
}));
test('at most so many: the rest goes where it is said to (B2, table 5-1)', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  await editing(t, 'w1'); edit(t, { what: 'limit', capacity: 1, overflow: 'unassigned' }, 'look'); await until(() => inside(t, 2).length === 1, 'one of the two'); assert.ok(t.side().groups.find(g => g.kind === 'rest').rows.some(r => r.id === 'ch2'));
  edit(t, { what: 'limit', capacity: 1, overflow: 'stash' }, 'look'); await until(() => t.side().groups.find(g => g.kind === 'stash')?.rows.some(r => r.id === 'ch2'), 'the other one'); edit(t, { what: 'limit', capacity: 0, overflow: 'stack' }, 'look'); await sleep(30); assert.equal(box(t, 'look').capacity, 1);
  edit(t, { what: 'limit', capacity: null, overflow: 'stack' }, 'look'); await until(() => inside(t, 2).length === 2, 'both'); edit(t, { what: 'priority', priority: 'main' }, 'look'); await until(() => box(t, 'look').priority === 'main', 'the main one');
}));
test('files, folders and addresses that are opened with it: by which app, and which it cannot open (add. 9.6)', () => plugin({ storage: saved(USE, undefined, 'w1') }, async t => {
  await editing(t, 'w1'); assert.deepEqual([box(t, 'ai').can, box(t, 'write').can, box(t, 'look').can], [[], ['folder', 'file'], ['file', 'address']]);
  edit(t, { what: 'attach', target: { id: 't-1', kind: 'folder', name: 'medeo-docs' } }, 'write'); edit(t, { what: 'attach', target: { id: '', kind: 'folder' } }, 'write'); edit(t, { what: 'address', url: 'docs.example/a' }, 'look'); edit(t, { what: 'address', url: 'https://docs.example/a' }, 'look'); edit(t, { what: 'address', url: 'javascript:alert(1)' }, 'look');
  await until(() => box(t, 'look').opens.length && box(t, 'write').opens.length, 'both'); await sleep(30); assert.deepEqual([box(t, 'write').opens, box(t, 'look').opens], [[{ key: 'folder:t-1', kind: 'folder', name: 'medeo-docs', with: 'VS Code' }], [{ key: 'address:https://docs.example/a', kind: 'address', name: 'docs.example/a', with: 'Chrome' }]]);
  assert.deepEqual([t.kept('wm.files'), t.kept('wm.workspace.w1').containers[2].urls, JSON.stringify(t.kept('wm.workspace.w1')).includes('t-1')], [{ write: [{ id: 't-1', kind: 'folder', name: 'medeo-docs' }] }, ['https://docs.example/a'], false], 'files stay here, addresses go along');
  edit(t, { what: 'detach', key: 'folder:t-1' }, 'write'); edit(t, { what: 'detach', key: 'address:https://docs.example/a' }, 'look'); await until(() => !box(t, 'look').opens.length && !box(t, 'write').opens.length, 'both to go');
}));
test('a group is deleted: its windows are unassigned and stay where they are, and all of it comes back (add. 9.7)', () => {
  const layouts = { w1: { ai: [0, 0, 0, 30, 100], write: [0, 30, 0, 40, 100], look: [0, 70, 0, 30, 100] } }, device = { format: 1, device: { id: 'mac1', name: 'Mac', system: 'mac', seen: 1 }, configurations: [{ id: 'one', name: '只有一块屏', used: 1, displays: [], layouts }], screens: { one: ['u1'] } };
  return plugin({ storage: { ...saved(USE, undefined, 'w1'), 'wm.device': device, 'wm.files': { look: [{ id: 't-1', kind: 'file', name: '报价.pdf' }] } } }, async t => {
    await editing(t, 'w1'); t.fromSide({ type: 'assign', id: 'zs', container: 'look' }); await until(() => inside(t, 2).includes('zs'), 'one by hand'); const before = t.medeo.count('window_management.set_frames');
    edit(t, { what: 'remove' }, 'look'); await until(() => at(t).boxes.length === 2 && t.toastText() === '删掉了「查」', 'it to go'); const rest = t.side().groups.find(g => g.kind === 'rest').rows.map(r => r.id); assert.ok(['ch1', 'ch2', 'zs'].every(id => rest.includes(id)));
    assert.deepEqual([t.kept('wm.files'), t.medeo.count('window_management.set_frames') - before, t.kept('wm.device').configurations[0].layouts.w1.look], [{}, 0, undefined]);
    t.press('undo'); await until(() => at(t).boxes.length === 3 && t.kept('wm.files').look, 'it to come back'); assert.deepEqual([at(t).boxes.map(b => b.id), inside(t, 2).sort(), box(t, 'look').opens[0].name], [['ai', 'write', 'look'], ['ch1', 'ch2', 'zs'], '报价.pdf']); assert.deepEqual(t.kept('wm.device').configurations[0].layouts.w1.look, [0, 70, 0, 30, 100]);
  });
});
test('windows that were out of sight and belong to the workspace now are there again; no other one is', () => plugin({ storage: saved(USE, [{ ...WRITING, containers: WRITING.containers.slice(0, 2) }], null) }, async t => {
  await until(() => t.side()?.launch, 'the workspaces'); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.medeo.windows.find(w => w.id === 'ch1').parked, 'the others to be hidden'); await editing(t, 'w1');
  edit(t, { what: 'take', kind: 'browse' }, 'ai'); await until(() => !t.medeo.windows.find(w => w.id === 'ch1').parked && !t.medeo.windows.find(w => w.id === 'ch2').parked, 'them'); assert.ok(t.medeo.windows.find(w => w.id === 'wx').parked);
}));
test('apps of this computer by a few letters, also those that do not run; one nobody else knows is written down by its name', () => plugin({ storage: saved(USE, undefined, 'w1'), windows: [...DESK(), win('my', '我的小工具', '主窗口')], installed: ['Slack', '我的小工具', 'Google Chrome'] }, async t => {
  const seek = async text => { t.fromHome({ type: 'seek', text }); await until(() => last(t, 'sought')?.text === text, 'an answer'); return last(t, 'sought').apps; };
  await editing(t, 'w1'); assert.deepEqual((await seek('sl')).map(a => [a.id, a.name, a.icon]), [['slack', 'Slack', 'at:a-Slack'], ['calendar', '日历', 'com.apple.iCal']].slice(0, 1)); await until(() => t.seen.some(m => m.type === 'icons' && 'at:a-Slack' in m.icons), 'its icon');
  const [mine] = await seek('小工具'); assert.equal(mine.name, '我的小工具'); edit(t, { what: 'take', app: mine.id }, 'ai'); await until(() => box(t, 'ai').takes.some(k => k.name === '我的小工具'), 'it'); await until(() => t.kept('wm.apps')?.some(a => a.id === mine.id && a.names[0] === '我的小工具' && a.mac[0] === 'id.我的小工具'), 'its name');
  assert.deepEqual(await seek('zzzz'), []);
}));
