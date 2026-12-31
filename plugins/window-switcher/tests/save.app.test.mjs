// "Save as Workspace" in the whole plugin (feature 23, WF-3): the windows on screen become groups with names, and nothing has to be filled in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN, plugin, sleep, until, win } from './host.mjs';
import { ARRANGED, ZSH, saved } from './preview-scenes.mjs';

const at = (x, y, width, height) => ({ frame: { x, y, width, height } });
/** Two on the left above each other, two in the middle, two on the right, and a terminal that was opened a moment ago. */
const desk = (more = {}) => ({ windows: ARRANGED({ win, W: 1500, H: 980 }), storage: saved({}, []), ...more });
const late = async t => { await sleep(350); t.medeo.changed([...t.medeo.windows, ZSH({ win, W: 1500, H: 980 })]); await sleep(450); };
const ask = async t => { await t.slide(); assert.ok(t.side().save); t.fromSide({ type: 'save' }); await until(() => t.sheet()?.kind === 'save', 'the dialog'); };
const groups = t => t.side().groups.map(g => [g.name, g.span ?? '', g.rows.map(r => r.id).join()]);

test('what is on screen becomes a workspace: groups by where the windows are, with names; one that was only just opened is left out (SM13, B18, R1)', async () => {
  const medeo = await plugin(desk(), async t => {
    await late(t); await ask(t); await until(() => !t.shows('side-1'), 'the sidebar to make way');
    assert.deepEqual(t.sheet(), { kind: 'save', name: '工作区 1', groups: [{ name: '问 AI', where: '左边', apps: 'ChatGPT、Claude' }, { name: '写', where: '中间', apps: 'VS Code、Obsidian' }, { name: '查', where: '右边', apps: 'Chrome，2 个' }], left: ['终端'] });
    const { panel, focusable, hide_on_blur } = t.medeo.opened.get('sheet'); assert.deepEqual([panel, focusable, hide_on_blur], [true, true, false], 'it has the keyboard, to type the name');
    t.fromSheet({ type: 'save', name: ' 写方案 ', names: ['问 AI', '写', ''] }); await until(() => t.side()?.workspace && t.shows('side-1'), 'the sidebar by use');
    assert.deepEqual([t.side().group, t.side().workspaces.map(w => w.name), groups(t)], ['use', ['写方案'], [['问 AI', '1–0', 'gpt,cl'], ['写', '10–19', 'vs1,ob'], ['查', '20–29', 'ch1,ch2'], ['未分配', '', 'zs']]]);
    assert.ok(!t.shows('sheet')); assert.deepEqual([t.medeo.count('window_management.set_frames'), t.medeo.count('window_management.hide')], [0, 0], 'nothing moved and nothing went'); await until(() => t.kept('wm.now')?.workspace, 'it to be written');
    const [id] = t.kept('wm.index').workspaces, space = t.kept(`wm.workspace.${id}`);
    assert.deepEqual(space.containers.map(c => [c.name, c.priority, c.rules]), [['问 AI', 'side', [{ app: 'chatgpt' }, { app: 'claude' }]], ['写', 'main', [{ app: 'vscode' }, { app: 'obsidian' }]], ['查', 'side', [{ category: 'browse' }]]]);
    // Titles are of this computer only (R5).
    assert.ok(!/SSOT|app\.tsx|竞品|方案笔记|新对话/.test(JSON.stringify([space, t.kept('wm.apps')])));
    assert.deepEqual([t.kept('wm.here').sides.u1.group, t.kept('wm.here').laid], ['use', [id]]);
  });
  // A window of it that was closed and opened again somewhere else, and one of a kind that was there: each in its group.
  await plugin({ ...desk(), storage: medeo.storage, windows: [...medeo.windows.filter(w => w.id !== 'cl'), win('sf', 'Safari', '新标签页')] }, async t => { await t.slide(); assert.deepEqual(t.side().groups.map(g => g.rows.map(r => r.state === 'missing' ? `${r.name} ${r.title}` : r.id).join()), ['gpt,Claude 方案评审', 'vs1,ob', 'ch1,ch2,sf', 'zs']); });
});
test('Return is enough: the names that are there are good names, and the next one has the next number (SM32, R21)', () => plugin(desk(), async t => {
  await ask(t); t.fromSheet({ type: 'save', name: '', names: [] }); await until(() => t.side()?.workspaces.length === 1 && t.shows('side-1'), 'the first'); assert.deepEqual(t.side().workspaces.map(w => w.name), ['工作区 1']);
  await sleep(200); t.fromSide({ type: 'save' }); await until(() => t.sheet()?.name === '工作区 2', 'the second'); t.fromSheet({ type: 'cancel' }); await until(() => !t.shows('sheet'), 'it to go'); await sleep(60); assert.equal(t.kept('wm.index').workspaces.length, 1, 'nothing was saved');
}));
test('all in one place on a small screen: by what they are for, instead of one group of everything (add. 14.1)', () => plugin({ windows: ['VS Code', 'Google Chrome', '微信', 'ChatGPT'].map((app, i) => win(`w${i}`, app, `t${i}`, { focused: !i, ...at(0, 40, 1500, 940) })), storage: saved({}, []) }, async t => {
  await ask(t); assert.deepEqual(t.sheet().groups.map(g => [g.name, g.where]), [['写', '整块屏'], ['查', '整块屏'], ['聊', '整块屏'], ['问 AI', '整块屏']]);
}));
test('two displays: which one is said as well; the sidebar of each is by use from then on', () => plugin({ screens: [SCREEN('1'), SCREEN('2', 1500)], windows: [win('a', 'VS Code', 'x — medeo', { focused: true, ...at(0, 40, 1500, 940) }), win('b', 'Google Chrome', 'y', { display_id: '2', ...at(1500, 40, 750, 940) }), win('c', '微信', 'z', { display_id: '2', ...at(2250, 40, 750, 940) })], storage: saved({}, []) }, async t => {
  await ask(t); assert.deepEqual(t.sheet().groups.map(g => [g.name, g.where]), [['写', '左屏'], ['查', '右屏 左边'], ['聊', '右屏 右边']]);
  t.fromSheet({ type: 'save', name: '', names: [] }); await until(() => t.kept('wm.here').sides?.u2, 'it to be saved'); assert.deepEqual(Object.values(t.kept('wm.here').sides).map(s => s.group), ['use', 'use']);
}));
test('a command does the same; with nothing on screen, or with too many already, it says so', async () => {
  await plugin(desk(), async t => { void t.command('save-workspace'); await until(() => t.sheet(), 'the dialog'); });
  await plugin(desk({ windows: [win('a', 'VS Code', 'x', { minimized: true })] }), async t => { void t.command('save-workspace'); await until(() => t.toastText() === '屏幕上没有能存的窗口', 'the line'); assert.equal(t.sheet(), undefined); });
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, icon: '', order: i, hotkey: { mac: null, windows: null }, openMissing: true, containers: [] }));
  await plugin(desk({ storage: saved({}, many) }), async t => { void t.command('save-workspace'); await until(() => /最多存 20 个工作区/.test(t.toastText() ?? ''), 'the line'); });
});
test('an older Medeo that cannot arrange windows has no such button', () => plugin(desk({ able: {} }), async t => { await t.slide(); assert.equal(t.side().save, undefined); }));
