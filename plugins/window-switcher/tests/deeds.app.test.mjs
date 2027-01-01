// What the user does to windows from the sidebar, in the whole plugin: closing and the like (feature 19), and what is not to be seen any
// more (20).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, plugin, sleep, until, win } from './host.mjs';
import { saved } from './preview-scenes.mjs';

const front = t => t.medeo.windows.find(w => w.focused)?.id, acts = t => t.medeo.args('window_management.act').map(({ action, ids, application_ids }) => [action, ...(ids ?? application_ids)]);
const leave = t => { t.medeo.pointer = { ...t.medeo.pointer, x: 900 }; t.fromSide({ type: 'leave' }); };

test('closing, minimizing, hiding and quitting from a row; what was minimized or hidden says so, and a click brings it back (B3, CTX3, add. 3.3)', () => plugin({}, async t => {
  await t.slide(); assert.deepEqual(t.side().deeds, ['close', 'minimize', 'hide', 'quit']);
  t.fromSide({ type: 'do', id: 'ch1', deed: 'close' }); await until(() => !t.row('ch1'), 'the row to go'); assert.ok(t.shows('side-1') && t.row('ch2'));
  t.fromSide({ type: 'do', id: 'cl', deed: 'minimize' }); await until(() => t.row('cl').state === 'minimized', 'it to be minimized'); t.fromSide({ type: 'do', id: 'vs2', deed: 'hide' }); await until(() => t.row('vs1').state === 'hidden' && t.row('vs2').state === 'hidden', 'the app to be hidden');
  t.fromSide({ type: 'do', id: 'wx', deed: 'quit' }); await until(() => !t.row('wx'), 'the app to quit'); assert.deepEqual(acts(t), [['close', 'ch1'], ['minimize', 'cl'], ['hide_application', 'com.microsoft.VSCode'], ['quit_application', 'com.tencent.xinWeChat']]);
  t.fromSide({ type: 'pick', id: 'vs2' }); await until(() => front(t) === 'vs2' && !t.medeo.windows[0].hidden, 'it to come back'); assert.deepEqual(t.activated(), ['vs2']);
}));
test('an app that asks whether to save has come forward, and the sidebar gets out of its way (B3, add. 3.2)', () => plugin({ asks: new Set(['vs2']) }, async t => {
  await t.slide(); t.fromSide({ type: 'do', id: 'vs2', deed: 'close' }); await until(() => front(t) === 'vs2' && !t.shows('side-1'), 'the question'); assert.ok(t.medeo.windows.some(w => w.id === 'vs2')); assert.equal(t.toast(), undefined);
}));
test('what did not work is said, by the name of the window', () => plugin({ fail: { 'act:cl': 'window_not_closed', 'act:wx': 'application_busy' } }, async t => {
  await t.slide(); t.fromSide({ type: 'do', id: 'cl', deed: 'close' }); await until(() => t.toastText() === '「Claude 方案评审」没有关掉', 'the line'); t.fromSide({ type: 'do', id: 'wx', deed: 'close' }); await until(() => t.toastText() === '微信 没有响应' && t.row('wx').state === 'stuck', 'the other line');
}));

test('an app that is not to be shown is in no list, has no number, and comes back with one click (B15, SM5, CTX20)', async () => {
  const windows = [...DESK(), win('wx2', '微信', '家人')], medeo = await plugin({ windows }, async t => {
    await t.slide(); t.fromSide({ type: 'ignore', id: 'wx' }); await until(() => !t.row('wx') && !t.row('wx2'), 'both rows to go'); await until(() => t.toastText() === '「微信」不再显示', 'the line'); t.press('undo'); await until(() => t.row('wx') && t.row('wx2'), 'both rows'); await sleep(30);
    t.fromSide({ type: 'ignore', id: 'wx2' }); await until(() => !t.row('wx'), 'both rows to go'); leave(t); await until(() => !t.shows('side-1'), 'the sidebar to go');
    await t.find(); assert.ok(!t.results().some(id => id.startsWith('wx'))); await t.type('wx'); assert.ok(!t.results().some(id => id.startsWith('wx'))); t.fromPanel({ type: 'cancel' }); await until(() => !t.shows('panel-1'), 'the search to go');
    t.medeo.keys.start('switch', 'Tab'); await until(() => t.shows('panel-1'), 'the switcher'); assert.equal(t.results().length, 11); t.medeo.keys.end('escape'); await until(() => t.kept('wm.apps')?.length, 'it to be written');
  });
  assert.deepEqual(medeo.storage.get('wm.apps').map(a => [a.id, a.show]), [['wechat', false]]);
  await plugin({ windows, storage: medeo.storage }, async t => { await t.slide(); assert.ok(!t.row('wx')); t.medeo.badges = { 微信: '4' }; t.medeo.bare = ['微信']; t.medeo.changed(DESK().filter(w => w.id !== 'wx')); await sleep(60); await t.find(); assert.ok(!t.results().includes('app:com.tencent.xinWeChat'), 'nor as an app without a window'); });
});
test('windows with some words in the title are left out everywhere, their app stays (CTX21)', () => plugin({ storage: { ...saved({}, []), 'wm.ignore': [{ id: 'a', app: 'chrome', title: '竞品' }] } }, async t => { await t.slide(); assert.deepEqual([!!t.row('ch1'), t.row('ch2')], [true, undefined]); await t.find(); assert.ok(!t.results().includes('ch2')); }));
