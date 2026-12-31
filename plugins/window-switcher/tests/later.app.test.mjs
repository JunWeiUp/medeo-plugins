// After the first start, in the whole plugin: the one hint (feature 11), the permission withdrawn and given again (9), and turning it off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { USE, boot, launch, shown, started } from './launching.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const step = t => t.home()?.step, chords = t => t.medeo.watch?.chords.map(c => c.keys) ?? [];

test('the first window chosen in the sidebar: which letters lead there as well, once (WF-1, B12)', () => plugin({ storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first'] } } }, async t => {
  await t.slide(); t.fromSide({ type: 'pick', id: 'ch1' }); await until(() => t.toastText(), 'the hint'); assert.deepEqual([t.toastText(), t.toast().buttons], ['也可以按住 Fn，敲 dx 切到这里', []]);
  assert.equal(t.medeo.watch.holds.find(h => h.id === 'hold').alone_ms, 0, 'whether there is an Fn is found out'); await until(() => t.toast().buttons.length, 'another key to be offered'); assert.equal(t.toast().buttons[0].label, 'Fn 没反应？改用右边的 ⌥');
  t.press('no-fn'); await until(() => t.medeo.watch.holds.find(h => h.id === 'hold')?.key === 'RightAlt', 'the other key'); await until(() => t.toastText() === '也可以按住 右 ⌥，敲 dx 切到这里', 'the hint with it');
  const said = t.seen.filter(m => m.to === 'toast' && m.type === 'say').length; await t.slide(); t.fromSide({ type: 'pick', id: 'ob' }); await sleep(100); assert.equal(t.seen.filter(m => m.to === 'toast' && m.type === 'say').length, said, 'only once');
}));
test('another program hears of keys first, and Fn was not felt: the hint says which one (the user, 2026-12-31)', () => plugin({ others: ['微信输入法', 'Rectangle'], storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first'] } } }, async t => {
  await t.slide(); t.fromSide({ type: 'pick', id: 'ch1' }); await until(() => t.toast()?.buttons.length, 'another key to be offered'); assert.deepEqual([t.toastText(), t.toast().buttons[0].label], ['也可以按住 Fn，敲 dx 切到这里。「微信输入法」可能先拿到 Fn', 'Fn 没反应？改用右边的 ⌥']);
  t.press('no-fn'); await until(() => t.toastText() === '也可以按住 右 ⌥，敲 dx 切到这里', 'the hint with the other key');
}));
test('whoever has pressed Fn by then is offered nothing else', () => plugin({ storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'first'] } } }, async t => {
  await t.slide(); t.fromSide({ type: 'pick', id: 'fs' }); await until(() => t.toastText() === '也可以按住 Fn，敲 hy 切到这里', 'the hint'); t.medeo.keys.alone('hold', true); t.medeo.keys.alone('hold', false); await sleep(3200);
  assert.deepEqual(t.toast().buttons, []); assert.equal(t.medeo.watch.holds.find(h => h.id === 'hold').alone_ms, undefined);
}));

test('the permission is withdrawn: the sidebar says so by itself and nothing else is left; given again, everything goes on (SM19, B31, WF-5)', () => plugin({ storage: { ...saved({ sides: { u1: { group: 'none', range: 'all', pinned: false } } }), 'wm.ignore': [{ id: 'a', app: 'chrome', title: '竞品' }] } }, async t => {
  await t.slide(); assert.equal(t.rows().length, 11); t.fromSide({ type: 'leave' }); t.medeo.pointer = { ...t.medeo.pointer, x: 900 }; await until(() => !t.shows('side-1'), 'the sidebar to go');
  t.medeo.trusted = false; t.medeo.keys.state({ state: 'off', reason: 'permission' }); t.medeo.signal('windows'); await until(() => t.shows('side-1') && t.side().mode === 'denied', 'the sidebar'); assert.deepEqual(t.side().groups, []);
  void t.command('settings'); await until(() => t.view()?.denied, 'the settings to say it too');
  const asked = t.medeo.count('window_management.keys'); t.medeo.trusted = true; t.medeo.keyState = { state: 'on' }; t.medeo.signal('permissions'); await until(() => t.side().mode === 'list' && t.medeo.count('window_management.keys') > asked, 'it to go on');
  assert.deepEqual([t.rows().length, t.side().group, t.view().denied, t.view().ignored.length], [11, 'none', undefined, 1]);
}));
test('turned off: hidden windows are back, the keys are the system\'s, nothing is watched; on again it is as before (B32, R17)', () => plugin({ storage: { ...saved({ sides: { u1: { group: 'app', range: 'all', pinned: true } } }, [WRITING, VIDEO]) } }, async t => {
  t.medeo.keys.press('space-w2'); await until(() => t.medeo.windows.some(w => w.parked), 'the workspace'); void t.command('settings'); await until(() => t.view(), 'the settings');
  t.fromHome({ type: 'off' }); await until(() => step(t) === 'intro' && !t.shows('side-1') && !t.medeo.windows.some(w => w.parked), 'it to be off'); assert.deepEqual([t.medeo.watch, t.medeo.edges.edges, t.kept('wm.here').on], [{ chords: [], holds: [], pause_in: [] }, [], false]);
  const listed = t.medeo.count('window_management.list'); t.medeo.front('ob'); t.medeo.edge(); await sleep(400); assert.equal(t.medeo.count('window_management.list'), listed, 'nothing is read any more');
  t.fromHome({ type: 'on' }); await until(() => t.shows('side-1') && chords(t)[0] === 'Command+Tab', 'it to be on again'); assert.deepEqual([t.kept('wm.now').workspace, t.side().workspaces.map(w => w.name)], ['w2', ['写方案', '剪视频']]);
}));
test('turned off while a workspace is on its way: none of its windows is hidden after all, no other app is opened, and nothing is said (R17)', async () => {
  const off = async t => { t.fromHome({ type: 'off' }); await until(() => step(t) === 'intro', 'it to be off'); }, hidden = t => t.medeo.windows.filter(w => w.parked).map(w => w.id);
  await plugin({ storage: saved(USE, [WRITING, VIDEO]) }, async t => { await until(() => t.side(), 'the sidebar'); t.fromSide({ type: 'workspace', id: 'w2' }); await off(t); await sleep(500); assert.deepEqual([hidden(t), t.shows('launch')], [[], false]); });
  await plugin(boot({ takes: { 'VS Code': 300 }, launchMs: 60 }), async t => {
    await shown(t); await launch(t); await until(() => started(t).length, 'the first app'); await off(t); const opened = started(t).length; await sleep(1200); assert.deepEqual([hidden(t), t.shows('launch'), t.shows('toast'), started(t).length], [[], false, false, opened]);
    t.fromHome({ type: 'on' }); await until(() => t.shows('side-1'), 'it to be on again'); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => hidden(t).includes('fd'), 'the others to go out of sight');
  });
});
test('withdrawn while Medeo was not running: it says so then, also to whoever has never seen the introduction to its end', async () => {
  const medeo = await plugin({ storage: { 'wm.here': { on: true, takeover: true, told: [] } } }, async t => { await until(() => t.kept('wm.here').told.includes('first'), 'it to be remembered that it could see windows'); });
  await plugin({ storage: medeo.storage, trusted: false }, async t => { await t.slide(); assert.equal(t.side().mode, 'denied'); });
});
