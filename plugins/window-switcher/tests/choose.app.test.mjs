// On another system (feature 36, B28, B30, WF-6 step 3, figure 12 of the additions): the same app, or any of its kind; where there is none the
// user says once which one is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until, win } from './host.mjs';
import { box, edit, editing } from './editing.mjs';
import { USE, ends, launch, left, row, started } from './launching.mjs';
import { WRITING, saved } from './preview-scenes.mjs';

const [ai, write, look] = WRITING.containers, xcode = [{ app: 'xcode' }], DRAW = [{ ...WRITING, containers: [ai, { ...write, rules: xcode }, { ...look, rules: [{ app: 'safari' }] }] }];
const APPS = ['ChatGPT', 'Claude', 'VS Code', 'Obsidian', 'Edge', 'Slack'], pc = (more = {}, spaces = DRAW, now = null) => ({ system: 'windows', storage: saved(USE, spaces, now), windows: [win('fd', '访达', '下载', { focused: true })], bare: [], installed: APPS, opens: { Edge: ['新标签页 - Edge'], 'VS Code': ['app.tsx — medeo'] }, ...more });
const inside = (t, name) => t.side().groups.find(g => g.name === name)?.rows.map(r => r.name) ?? [], chosen = t => t.kept('wm.apps')?.find(a => a.id === 'xcode')?.instead, ready = t => until(() => t.side()?.launch, 'the workspaces');
test('a workspace of a Mac is launched on Windows: the same apps, any browser for one there is none of, and what is not installed can be downloaded (WF-6, SM22)', () => plugin(pc({ installed: APPS.filter(a => a !== 'Obsidian') }, [{ ...WRITING, containers: [ai, write, DRAW[0].containers[2]] }]), async t => {
  await ready(t); await launch(t); await left(t); assert.deepEqual([started(t).sort(), t.launch().rows.map(r => [r.name, r.stage, r.actions])], [['ChatGPT', 'Claude', 'Edge', 'VS Code'], [['Obsidian', 'absent', ['get', 'skip']]]]);
  t.fromLaunch({ type: 'later' }); await until(() => inside(t, '查').join() === 'Edge', 'the browser in its group');
}));
test('one there is none of on this system: everything else is opened first, and then the user chooses, those of the same kind first (add. 12.1, 12.2)', () => plugin(pc(), async t => {
  await ready(t); await launch(t); await left(t); assert.deepEqual([row(t, 'Xcode').stage, row(t, 'Xcode').actions], ['strange', ['choose', 'skip']]); t.fromLaunch({ type: 'press', id: row(t, 'Xcode').id, what: 'choose' }); await until(() => t.sheet()?.kind === 'choose', 'the choice');
  const v = t.sheet(); assert.deepEqual([v.app, v.system, v.of, v.same.map(a => a.id).sort(), v.others.some(a => a.id === 'slack'), v.now], ['Xcode', 'windows', '编辑器和笔记', ['obsidian', 'vscode'], true, undefined]);
  t.fromSheet({ type: 'seek', text: 'vs' }); await until(() => t.sheet().query === 'vs', 'the search'); assert.deepEqual([t.sheet().same.map(a => a.id), t.sheet().others], [['vscode'], []]); t.fromSheet({ type: 'use', app: 'nobody' }); await sleep(20); assert.equal(chosen(t), undefined, 'only what is there');
  t.fromSheet({ type: 'use', app: 'vscode' }); await until(() => !t.shows('sheet') && started(t).includes('VS Code'), 'it to be opened'); await ends(t); await until(() => inside(t, '写').join() === 'VS Code', 'its group'); assert.deepEqual(chosen(t), { windows: 'vscode' });
  // Nobody is asked again (add. 12.3).
  t.medeo.shut(t.medeo.windows.find(w => w.application === 'VS Code').id); await sleep(50); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => started(t).filter(a => a === 'VS Code').length === 2, 'it once more'); assert.ok(!t.shows('sheet'));
}));
test('it is not needed here: no row waits for it, and nobody asks again (add. 12.4)', () => plugin(pc(), async t => {
  await ready(t); await launch(t); await left(t); t.fromLaunch({ type: 'press', id: row(t, 'Xcode').id, what: 'choose' }); await until(() => t.sheet()?.kind === 'choose', 'the choice'); t.fromSheet({ type: 'use', app: '' }); await ends(t); await until(() => !t.rows().some(r => r.name === 'Xcode'), 'the row to go'); assert.deepEqual(chosen(t), { windows: '' });
  t.fromSide({ type: 'workspace', id: 'w1' }); await sleep(400); assert.ok(!t.shows('launch') && !t.shows('sheet'));
}));
test('from its grey row in the sidebar; put off it changes nothing', () => plugin(pc({ windows: [win('gpt', 'ChatGPT', '新对话', { focused: true })] }, DRAW, 'w1'), async t => {
  await until(() => t.rows().some(r => r.name === 'Xcode' && r.state === 'strange'), 'the row'); const id = t.rows().find(r => r.name === 'Xcode').id; t.fromSide({ type: 'pick', id }); await until(() => t.sheet()?.kind === 'choose', 'the choice'); t.fromSheet({ type: 'cancel' }); await until(() => !t.shows('sheet'), 'it to go'); assert.deepEqual([chosen(t), t.medeo.started], [undefined, undefined]);
  t.fromSide({ type: 'pick', id }); await until(() => t.sheet()?.kind === 'choose', 'the choice'); t.fromSheet({ type: 'use', app: 'slack' }); await until(() => inside(t, '写').join() === 'Slack' && !t.rows().some(r => r.state === 'missing' && r.name === 'Slack'), 'another one in its place'); assert.deepEqual(started(t), ['Slack']);
}));
test('what was chosen is said in the group and can be changed there; on the Mac nothing is other than before (add. 12.3, 12.5)', async () => {
  const kept = [{ id: 'xcode', show: true, move: true, pauseKeys: false, names: {}, builtin: true, instead: { windows: 'slack' } }];
  await plugin(pc({ storage: { ...saved(USE, DRAW, 'w1'), 'wm.apps': kept } }), async t => {
    await editing(t, 'w1'); await until(() => box(t, 'write').takes[0].here === '这里用 Slack', 'the one'); assert.deepEqual([box(t, 'write').takes[0].choose, box(t, 'look').takes[0].here, box(t, 'look').takes[0].choose], [true, '这里用任何一个浏览器', undefined]);
    edit(t, { what: 'choose', key: 'rule:xcode:' }, 'write'); await until(() => t.sheet()?.kind === 'choose', 'the choice'); assert.equal(t.sheet().now, 'slack'); t.fromSheet({ type: 'use', app: 'obsidian' }); await until(() => box(t, 'write').takes[0].here === '这里用 Obsidian', 'the other one');
  });
  await plugin({ storage: { ...saved(USE, DRAW, 'w1'), 'wm.apps': kept }, windows: [win('xc', 'Xcode', 'medeo.xcodeproj', { focused: true }), win('sl', 'Slack', '产品')] }, async t => { await editing(t, 'w1'); assert.deepEqual([box(t, 'write').takes[0].here, inside(t, '写')], [undefined, ['Xcode']]); });
});
