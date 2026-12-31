// The settings in the whole plugin (feature 17): five pages, and what becomes of what the user does there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, plugin, sleep, until, win } from './host.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const here = (more = {}, spaces = []) => ({ storage: saved({ told: ['intro', 'first', 'letters', 'hidden'], ...more }, spaces) });
const settings = async t => { void t.command('settings'); await until(() => t.shows('home') && t.view(), 'the settings'); };
const chord = (t, id) => t.medeo.watch.chords.find(c => c.id === id)?.keys, row = (t, id) => t.view().keys.rows.find(r => r.id === id), pressed = t => t.seen.filter(m => m.to === 'home' && m.type === 'pressed').at(-1);
/** Clicks on Change, presses keys, and ends it once they are good, as the page does. */
async function press(t, id, keys) { const before = pressed(t); t.fromHome({ type: 'record', on: true }); await until(() => t.medeo.watch.chords.length === 0, 'the keys to be free'); t.fromHome({ type: 'press', id, keys }); await until(() => pressed(t) !== before, 'an answer'); const answer = pressed(t); if (!answer.error) t.fromHome({ type: 'record', on: false }); return answer; }

test('⌘Tab is given back and taken again, at once (B17, SM4)', () => plugin(here(), async t => {
  await settings(t); assert.deepEqual([t.view().keys.takeover, row(t, 'switch').keys, t.view().keys.free], [true, '⌘Tab', { switch: '⌥Tab', app: '⌥`' }]);
  t.fromHome({ type: 'set', what: 'takeover', on: false }); await until(() => chord(t, 'switch') === 'Alt+Tab' && !t.view().keys.takeover, 'it to be given back'); assert.deepEqual([chord(t, 'app'), row(t, 'app').keys, t.medeo.watch.chords.some(c => c.over_system)], ['Alt+`', '⌥`', false]);
  t.fromHome({ type: 'set', what: 'takeover', on: true }); await until(() => chord(t, 'switch') === 'Command+Tab', 'it to be ours'); await until(() => t.kept('wm.here').takeover === true, 'it to be written');
}));
test('the other switches: putting windows back, full screens, the trackpad (B25, B1, R16)', async () => {
  await plugin(here(), async t => {
    await settings(t); assert.deepEqual([t.view().reposition, t.view().edge], [true, { fullscreen: false, trackpad: false }]);
    t.fromHome({ type: 'set', what: 'reposition', on: false }); await until(() => t.view().reposition === false, 'it to be off'); await t.slide(); assert.deepEqual(t.side().chip, { kind: 'still' }); t.fromSide({ type: 'chip', what: 'reposition' }); await until(() => t.view().reposition && !t.side().chip, 'it to be on again');
    t.fromHome({ type: 'set', what: 'fullscreen', on: true }); t.fromHome({ type: 'set', what: 'trackpad', on: true }); await until(() => t.view().edge.fullscreen && t.view().edge.trackpad, 'both'); t.fromSide({ type: 'leave' }); t.medeo.pointer = { ...t.medeo.pointer, x: 900 }; await until(() => !t.shows('side-1'), 'the sidebar to go');
    assert.deepEqual([t.medeo.edges.in_fullscreen, t.medeo.edges.trackpad], [true, true]); t.medeo.edge(500, '1', 'trackpad'); await until(() => t.shows('side-1'), 'the sidebar, from the trackpad');
  });
  await plugin({ system: 'windows', ...here() }, async t => { await settings(t); assert.deepEqual([t.view().edge, t.view().keys.usual.switch, t.view().keys.holds.find.includes('Fn')], [{ fullscreen: false }, 'Alt+Tab', false]); });
});
test('a key is changed: while it is pressed none are ours, who has it already is said, and the usual one comes back (table 3-4, R11)', () => plugin({ ...here({ switchers: [{ id: 's1', name: '看稿', keys: 'Control+Alt+Tab', workspace: 'w1' }] }, [WRITING, VIDEO]), refused: { 'Command+Space': { error: 'shortcut_system', by: 'spotlight' }, 'Control+Alt+S': { error: 'shortcut_conflict', by: '截图' } } }, async t => {
  await settings(t);
  for (const [keys, error] of [['Command+Tab', '⌘Tab 「窗口切换器」在用'], ['Alt+Tab', '⌥Tab 要留着：关掉接管以后，靠它切换窗口'], ['Control+Alt+Tab', '⌃⌥Tab 「看稿」在用'], ['Alt+3', '⌥3 「数字快捷键」在用'], ['Control+Alt+5', '⌃⌥5 「切换工作区」在用'], ['Command+Space', '⌘空格 「聚焦搜索」在用'], ['Control+Alt+S', '⌃⌥S 「截图」在用']]) assert.equal((await press(t, 'find', keys)).error, error);
  await sleep(30); assert.deepEqual([chord(t, 'find'), t.kept('wm.here').keys ?? {}], [undefined, {}], 'nothing has changed, and none are ours yet');
  assert.deepEqual(await press(t, 'find', 'Alt+Control+F').then(({ error, keys, name }) => [error, keys, name]), [undefined, 'Control+Alt+F', '⌃⌥F']); await until(() => chord(t, 'find') === 'Control+Alt+F' && row(t, 'find').changed, 'the new keys');
  t.fromHome({ type: 'press', id: 'find', keys: null }); await until(() => chord(t, 'find') === 'Control+Space' && !row(t, 'find').changed, 'the usual ones');
}));
test('with ⌘Tab given back, new keys for the switcher take over again (figure 5)', () => plugin(here({ takeover: false }), async t => {
  await settings(t); await press(t, 'switch', 'Control+Alt+W'); await until(() => chord(t, 'switch') === 'Control+Alt+W' && t.view().keys.takeover, 'the new keys'); assert.equal(chord(t, 'app'), 'Command+`');
}));
test('a page that is gone while keys are pressed does not keep them for ever', () => plugin(here(), async t => { await settings(t); t.fromHome({ type: 'record', on: true }); await until(() => !t.medeo.watch.chords.length, 'the keys to be free'); t.fromHome({ type: 'record', on: false }); await until(() => t.medeo.watch.chords.length === 3, 'them to be ours again'); }));
test('what somebody else has is said at the key; the search goes by another one and says why (table 3-4)', async () => {
  await plugin({ ...here(), refused: { 'Command+Tab': { error: 'shortcut_conflict', by: 'AltTab 助手' }, 'Control+Space': { error: 'shortcut_system', by: 'input_source' } }, others: ['Contexts'] }, async t => {
    await settings(t); await until(() => row(t, 'find').instead, 'the other key'); assert.deepEqual([row(t, 'switch').by, row(t, 'find')], ['AltTab 助手', { id: 'find', keys: '⌃⇧空格', instead: '⌃空格' }]); assert.deepEqual(t.view().keys.others, ['Contexts']);
  });
  await plugin({ ...here(), refused: { 'Control+Space': { error: 'shortcut_conflict', by: 'Raycast' } } }, async t => { await until(() => t.toastText() === '⌃空格 被「Raycast」占用，打开搜索改用 ⌃⇧空格', 'the line'); await settings(t); assert.equal(row(t, 'find').instead_by, 'Raycast'); });
});
test('what is held, for typing, for numbers and for workspaces (CTX7, add. 5.4)', () => plugin(here({}, [WRITING]), async t => {
  await settings(t); const { holds } = t.view().keys; assert.deepEqual([holds.find, holds.numbers, holds.workspaces], [['Fn', 'LeftAlt', 'RightAlt', 'LeftCommand', 'RightCommand'], ['Alt', 'Control', 'Command'], ['Control+Alt', 'Control+Shift', 'Alt+Shift']]);
  t.fromHome({ type: 'hold', what: 'find', key: 'LeftAlt' }); t.fromHome({ type: 'hold', what: 'numbers', key: 'Command' }); t.fromHome({ type: 'hold', what: 'workspaces', key: 'Control+Shift' }); await until(() => chord(t, 'space-w1') === 'Control+Shift+1', 'the workspaces');
  assert.deepEqual(t.medeo.watch.holds, [{ id: 'hold', key: 'LeftAlt', starts: 'letter' }, { id: 'numbers', key: 'LeftCommand', starts: 'digit', alone_ms: 300 }, { id: 'numbers-2', key: 'RightCommand', starts: 'digit', alone_ms: 300 }]);
  for (const what of ['find', 'numbers', 'workspaces']) t.fromHome({ type: 'hold', what, key: null }); await until(() => !t.medeo.watch.holds.length && !chord(t, 'space-w1'), 'none of them'); t.fromHome({ type: 'hold', what: 'find', key: 'Q' }); await sleep(30); assert.equal(t.view().keys.find, null);
}));
test('a switcher is added with a name of its own, renamed, deleted and brought back (CTX5, B10, R21, add. 4.1, 4.2)', async () => {
  await plugin(here(), async t => { await settings(t); assert.deepEqual([t.view().keys.places, t.view().keys.suggest], [[], undefined], 'not without a workspace'); t.fromHome({ type: 'switcher', name: 'x', workspace: 'w1', container: null, keys: 'Control+Alt+Tab' }); await sleep(30); assert.deepEqual(t.view().keys.switchers, []); });
  await plugin(here({}, [WRITING, VIDEO]), async t => {
    await settings(t); assert.deepEqual([t.view().keys.places.map(p => p.name), t.view().keys.name, t.view().keys.suggest], [['写方案', '问 AI', '写', '查', '剪视频', '剪', '聊'], '切换器 1', { keys: 'Control+Alt+Tab', name: '⌃⌥Tab' }]);
    assert.equal((await press(t, 'new', 'Control+Space')).error, '⌃空格 「打开搜索」在用'); assert.equal((await press(t, 'new', 'Control+Alt+Tab')).error, undefined);
    t.fromHome({ type: 'switcher', name: ' ', workspace: 'w1', container: 'look', keys: 'Control+Alt+Tab' }); await until(() => t.view().keys.switchers.length, 'the switcher'); const [one] = t.view().keys.switchers; assert.deepEqual([one.name, one.only, one.keys, t.view().keys.name], ['切换器 1', '查', '⌃⌥Tab', '切换器 2']);
    await until(() => chord(t, `custom-${one.id}`) === 'Control+Alt+Tab', 'its keys'); t.medeo.keys.start(`custom-${one.id}`, 'Tab'); await until(() => t.shows('panel-1') && t.results().join() === 'ch1,ch2', 'its windows'); t.medeo.keys.end('escape'); await until(() => !t.shows('panel-1'), 'it to go');
    t.fromHome({ type: 'switcher', id: one.id, name: '资料', workspace: 'w1', container: null, keys: '' }); await until(() => t.view().keys.switchers[0].name === '资料', 'the new name'); assert.deepEqual([t.view().keys.switchers[0].only, t.view().keys.switchers[0].keys], ['写方案', '⌃⌥Tab']);
    t.fromHome({ type: 'switcher-gone', id: one.id }); await until(() => !t.view().keys.switchers.length, 'it to go'); await until(() => t.toastText() === '删掉了「资料」', 'the line'); t.press('undo'); await until(() => t.view().keys.switchers.length === 1, 'it to come back');
  });
});

test('every app has three switches, as in the sidebar, then those without a window (WF-5, B15, B16, B25)', () => plugin({ ...here(), bare: ['日历'] }, async t => {
  await settings(t); assert.deepEqual(t.view().apps.map(a => a.name), ['VS Code', 'Obsidian', 'Chrome', 'ChatGPT', 'Claude', '微信', '飞书', '访达', '终端', 'Medeo', '日历']); const wechat = () => t.view().apps.find(a => a.id === 'wechat');
  assert.deepEqual(wechat(), { id: 'wechat', name: '微信', icon: 'com.tencent.xinWeChat', show: true, move: true, pause: false }); t.fromHome({ type: 'app', id: 'wechat', what: 'move', on: false }); t.fromHome({ type: 'app', id: 'wechat', what: 'pause', on: true }); await until(() => t.medeo.watch.pause_in.join() === 'com.tencent.xinWeChat', 'the keys to know');
  t.fromHome({ type: 'app', id: 'wechat', what: 'show', on: false }); await t.slide(); await until(() => !t.row('wx') && !wechat().show, 'the row to go'); assert.deepEqual([wechat().move, wechat().pause, t.view().ignored], [false, true, [{ id: 'app:wechat', name: '微信', icon: 'com.tencent.xinWeChat', count: 1 }]]);
  t.fromHome({ type: 'listed', id: 'app:wechat' }); await until(() => t.row('wx') && wechat().show && !t.view().ignored.length, 'it to be shown again (SM5)'); await until(() => t.kept('wm.apps')[0].show === true, 'it to be written');
}));
test('the line about an app that is not shown leads to where it can be shown again (figure 3)', () => plugin(here(), async t => { await t.slide(); t.fromSide({ type: 'ignore', id: 'wx' }); await until(() => t.toast()?.buttons.length === 2, 'the line'); t.press('settings'); await until(() => t.home()?.tab === 'ignore' && t.view().ignored.length === 1, 'that page'); }));
test('windows by their title: first which ones, then they are gone from every list; listed again with one click (CTX21, add. 5.2, 5.3)', () => plugin({ ...here(), windows: [...DESK(), win('sl', 'Slack', '竞品讨论')] }, async t => {
  const preview = () => t.seen.filter(m => m.to === 'home' && m.type === 'preview').at(-1);
  await settings(t); t.fromHome({ type: 'preview', app: null, text: '竞品' }); await until(() => preview()?.windows.length === 2, 'both'); t.fromHome({ type: 'preview', app: 'chrome', text: ' 竞品 ' }); await until(() => preview().app === 'chrome', 'one'); assert.deepEqual(preview().windows, ['Chrome 竞品价格对比']);
  t.fromHome({ type: 'ignore', app: 'chrome', text: '竞品' }); t.fromHome({ type: 'ignore', app: 'chrome', text: '竞品' }); await until(() => t.view().ignored.length, 'the rule'); await sleep(30); const [rule, ...more] = t.view().ignored; assert.deepEqual([rule.name, rule.title, rule.count, more], ['Chrome', '竞品', 1, []]);
  await t.slide(); assert.deepEqual([t.row('ch2'), !!t.row('sl'), !!t.row('ch1')], [undefined, true, true]); t.fromHome({ type: 'listed', id: rule.id }); await until(() => t.row('ch2') && !t.view().ignored.length, 'it to be shown again');
}));
test('what was learned can be forgotten, and that taken back (B13, figure 5)', () => plugin({ storage: { ...here().storage, 'wm.learned': [{ text: 'sl', app: 'slack', at: 1 }, { text: 'hy', app: 'feishu', at: 2 }] } }, async t => {
  await settings(t); assert.deepEqual(t.view().learned, [{ text: 'hy', name: '飞书', icon: 'com.electron.lark', title: '会议纪要' }, { text: 'sl', name: 'Slack', icon: '' }]);
  t.fromHome({ type: 'forget', text: 'hy' }); await until(() => t.view().learned.length === 1 && t.toastText() === '忘掉了「hy」', 'it to go'); t.press('undo'); await until(() => t.view().learned.length === 2, 'it to come back');
}));
test('syncing is said, and followed; without it there is no such switch', async () => {
  await plugin({ ...here(), account: { state: { enabled: true, status: 'up_to_date', last_synced_at: 1_700_000_000_000 } } }, async t => {
    void t.command('sync'); await until(() => t.view()?.sync, 'the switch'); assert.deepEqual([t.home().tab ?? 'common', t.view().sync], ['common', { on: true, status: 'up_to_date', at: 1_700_000_000_000, refused: 0 }]);
    t.medeo.account.state = { ...t.medeo.account.state, enabled: false, status: 'off' }; t.fromHome({ type: 'sync' }); await until(() => t.view().sync.on === false, 'it to be off');
  });
  await plugin(here(), async t => { await settings(t); assert.equal(t.view().sync, undefined); });
});
test('a Medeo without the newer methods shows only what it can do', () => plugin({ ...here(), able: {} }, async t => { await settings(t); const { keys, reposition, edge, sync, apps } = t.view(); assert.deepEqual([keys, reposition, edge, sync, apps.length], [undefined, undefined, undefined, undefined, 10]); }));
test('an app nobody else knows keeps its name, also when it is not open', () => plugin({ ...here(), windows: [...DESK(), win('my', '我的小工具', '主窗口')] }, async t => {
  await t.slide(); t.fromSide({ type: 'ignore', id: 'my' }); await until(() => !t.row('my'), 'the row to go'); t.medeo.changed(DESK()); await settings(t); await until(() => t.view().ignored.length === 1, 'it to be listed'); assert.deepEqual([t.view().ignored[0].name, t.view().ignored[0].count], ['我的小工具', 0]);
}));
test('a key this keyboard cannot tell apart, or somebody has who gives no name, is said where it is chosen', () => plugin({ system: 'windows', ...here(), refused: { RightAlt: { error: 'not_supported' }, 'Control+Shift+Space': { error: 'shortcut_conflict' } } }, async t => {
  await settings(t); await until(() => row(t, 'find').instead, 'the other key'); assert.deepEqual([t.view().keys.no, row(t, 'find').instead_by], [{ find: '这个键盘认不出它，换一个键' }, '别的程序']);
}));
