// The sidebar in the whole plugin (feature 10): it comes at the edge, lists every window, stays the same, and goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, SCREEN, plugin, sleep, until, win } from './host.mjs';

test('at the left edge it slides out from top to bottom, over the windows and without the keyboard; it goes when the pointer has left (B1, R8)', () => plugin({}, async t => {
  await t.slide();
  const { bounds, panel, focusable, hide_on_blur, entry } = t.medeo.opened.get('side-1');
  assert.deepEqual([bounds, panel, focusable, hide_on_blur, entry], [{ x: 0, y: 40, width: 304, height: 940 }, true, false, false, 'ui/side-1.html']);
  await sleep(900); assert.ok(t.shows('side-1'), 'the pointer is on it');
  t.medeo.pointer = { ...t.medeo.pointer, x: 700 }; t.fromSide({ type: 'leave' });
  await sleep(250); assert.ok(t.shows('side-1'), 'not at once');
  await until(() => !t.shows('side-1'), 'the sidebar to go');
  assert.deepEqual([t.last('side-1', 'out').type, t.activated(), t.medeo.windows[0].id], ['out', [], 'vs1'], 'nothing was switched');
}));
test('the pointer that crosses it on its way out does not keep its window: see-through, it would take every click there (the user, 2026-12-31)', async () => {
  for (const late of ['enter', 'leave']) await plugin({}, async t => {
    await t.slide(); t.fromSide({ type: 'pick', id: 'ch2' }); await until(() => t.last('side-1', 'out'), 'the sidebar to slide out');
    assert.ok(t.shows('side-1'), 'it still slides'); t.fromSide({ type: late });
    await until(() => !t.shows('side-1'), `its window to go, after ${late}`);
    await sleep(50); await t.slide(); assert.ok(t.rows().length, 'and it comes again');
  });
});
test('pinned it takes no more room than it shows: what is beside it can be clicked right at its edge', () => plugin({ storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'letters'], sides: { u1: { group: 'app', range: 'all', pinned: true } } } } }, async t => {
  const wide = () => t.medeo.opened.get('side-1')?.bounds.width; await until(() => t.shows('side-1') && t.side(), 'the sidebar'); assert.equal(wide(), 280);
  t.fromSide({ type: 'enter' }); t.fromSide({ type: 'pin', on: false }); await until(() => wide() === 304, 'room for its shadow, over the windows'); t.fromSide({ type: 'pin', on: true }); await until(() => wide() === 280, 'none again');
}));
test('gone before it came: it finds out by itself that the pointer is not there', () => plugin({}, async t => {
  t.medeo.pointer = { ...t.medeo.pointer, x: 900 }; t.medeo.edge();
  await until(() => t.shows('side-1'), 'the sidebar'); await until(() => !t.shows('side-1'), 'the sidebar to go');
}));
test('every window has a row, by app, with what is unusual about it in words; nothing is typed into it (WF-1)', () => plugin({ badges: { 微信: '3' }, windows: DESK().map(w => ({ ...w, ...({ cl: { minimized: true }, ob: { hidden: true }, zs: { reason: 'elevated', limits: ['move', 'close'] } })[w.id] })) }, async t => {
  await t.slide(); await until(() => t.row('wx').unread, 'the badge');
  assert.deepEqual(t.groups(), [['VS Code', 'vs1', 'vs2'], ['Obsidian', 'ob'], ['Chrome', 'ch1', 'ch2'], ['ChatGPT', 'gpt'], ['Claude', 'cl'], ['微信', 'wx'], ['飞书', 'fs'], ['访达', 'fd'], ['终端', 'zs'], ['Medeo', 'md']]);
  assert.deepEqual(t.rows().filter(r => r.current).map(r => r.id), ['vs1']);
  assert.deepEqual([t.row('cl').state, t.row('ob').state, t.row('zs').state, t.row('zs').why, t.row('wx').unread, t.row('ch1').title], ['minimized', 'hidden', 'unmanaged', 'elevated', '3', '对象状态 SSOT']);
  assert.deepEqual([t.side().group, t.side().pinned, 'query' in t.side()], ['app', false, false]);
}));
test('a click goes to exactly this window, a minimized one too, and the sidebar goes; the order is still the same (SM2, SM10, R10)', () => plugin({ windows: DESK().map(w => w.id === 'ch2' ? { ...w, minimized: true } : w) }, async t => {
  await t.slide(); const before = t.groups();
  t.fromSide({ type: 'pick', id: 'ch2' });
  await until(() => t.medeo.windows[0].id === 'ch2' && !t.shows('side-1'), 'the window');
  assert.deepEqual([t.activated(), t.medeo.windows[0].minimized], [['ch2'], false]);
  await sleep(50); await t.slide();
  assert.deepEqual([t.groups(), t.row('ch2').current], [before, true]);
}));
test('a new window comes last in its group, a new app last of all; the order is the same after everything was started again (add. 1.1)', async () => {
  const windows = [win('s1', 'Slack', '设计组'), win('v3', 'VS Code', 'new.ts — tools'), ...DESK()], order = [['VS Code', 'vs1', 'vs2', 'v3'], ['Obsidian', 'ob'], ['Chrome', 'ch1', 'ch2'], ['ChatGPT', 'gpt'], ['Claude', 'cl'], ['微信', 'wx'], ['飞书', 'fs'], ['访达', 'fd'], ['终端', 'zs'], ['Medeo', 'md'], ['Slack', 's1']];
  const medeo = await plugin({}, async t => { await t.slide(); t.medeo.changed(windows); await until(() => t.row('s1') && t.row('v3'), 'the new windows'); assert.deepEqual(t.groups(), order); await until(() => t.kept('wm.here').order?.app.length === 14, 'the order to be written'); });
  // The computer was started again: every window has another id, and they are used in another order.
  const again = medeo.windows.map(w => ({ ...w, id: `n-${w.id}`, focused: false })).reverse();
  await plugin({ storage: medeo.storage, windows: again }, async t => { await t.slide(); const now = order.map(([name, ...ids]) => [name, ...ids.map(id => `n-${id}`)]); await until(() => JSON.stringify(t.groups()) === JSON.stringify(now), 'the windows to be known again'); });
});
test('windows and apps come and go while it is open', () => plugin({}, async t => {
  await t.slide(); t.medeo.shut('gpt'); await until(() => !t.row('gpt'), 'the row to go');
  assert.ok(!t.side().groups.some(g => g.name === 'ChatGPT'));
  t.medeo.edit('fs', { title: '(2) 周会' }); await until(() => t.row('fs').title === '周会' && t.row('fs').unread === '2', 'the new title');
}));
test('the line at the edge is there while the sidebar is not; a full screen has neither, and an older Medeo is asked for neither (add. 6)', async () => {
  await plugin({ screens: [SCREEN('1'), SCREEN('2', 1500)] }, async t => {
    assert.deepEqual(t.medeo.edges, { edges: ['left'], delay_ms: 120, in_fullscreen: false, trackpad: false, line: ['1', '2'] });
    await t.slide(2); await until(() => t.medeo.edges.line.join() === '1', 'the line to go'); assert.deepEqual([t.shows('side-2'), t.shows('side-1')], [true, false]);
  });
  await plugin({ able: { arrange: true } }, async t => { assert.deepEqual(t.medeo.edges, { edges: ['left'], delay_ms: 120 }); await t.slide(); assert.equal(t.rows().length, 12); });
});
test('an app that does not answer is marked, and says so; one that cannot be gone to says that nothing has changed (R9)', () => plugin({ fail: { 'activate:fs': 'application_busy', 'activate:wx': 'window_not_focused' } }, async t => {
  await t.slide(); t.fromSide({ type: 'pick', id: 'fs' }); await until(() => t.toastText() === '飞书 没有响应', 'the line');
  await t.slide(); assert.equal(t.row('fs').state, 'stuck');
  t.fromSide({ type: 'pick', id: 'wx' }); await until(() => /微信 产品群.*回到原来的窗口/.test(t.toastText()), 'the line');
}));
test('displays come and go: each has a sidebar of its own', () => plugin({}, async t => {
  await t.slide(); t.medeo.screens = [SCREEN('1'), SCREEN('2', 1500)]; t.medeo.signal('displays');
  await until(() => t.medeo.edges.line.join() === '2', 'the other display'); await t.slide(2); assert.equal(t.medeo.opened.get('side-2').bounds.x, 1500);
  t.medeo.screens = [SCREEN('1')]; t.medeo.signal('displays'); await until(() => !t.shows('side-2') && t.shows('side-1'), 'the second one to go');
}));
