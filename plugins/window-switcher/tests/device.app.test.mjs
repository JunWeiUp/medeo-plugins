// On another computer of somebody who has workspaces already (feature 35, B27, WF-6 step 1, SM21): they are listed, and nothing on this
// computer is touched before the user says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { office } from './office.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const step = t => t.home()?.step, asked = t => t.medeo.calls.map(([n]) => n).filter(n => /^window_management\.(list|apps|edges|keys|set_frames|hide|show)$/.test(n)), page = t => until(() => t.shows('home') && step(t) === 'device', 'the page');
const pc = (more = {}) => ({ system: 'windows', name: '家里的笔记本', storage: {}, keepsRunning: false, startReason: 'command', account: office([WRITING, VIDEO]), ...more });
test('signed in on another computer: how many workspaces, from which one, and nothing is read or moved before the user says so (SM21)', () => plugin(pc(), async t => {
  void t.command('settings', { open: 'new_device' }); await page(t); assert.deepEqual(t.home().brought, { from: '办公室的 Mac', workspaces: [{ name: '写方案', icon: '', groups: 3 }, { name: '剪视频', icon: '', groups: 2 }] }); await sleep(300); assert.deepEqual(asked(t).filter(n => n !== 'window_management.keys'), []);
  t.fromHome({ type: 'later' }); await until(() => !t.shows('home'), 'it to go'); await sleep(50); assert.deepEqual([t.kept('wm.here')?.on, t.shows('side-1'), asked(t).filter(n => n !== 'window_management.keys')], [undefined, false, []]);
}));
test('turned on: the sidebar comes with both of them first, and launching one shows its layout for this computer before anything moves (WF-6, B28)', () => plugin(pc(), async t => {
  void t.command('settings', { open: 'new_device' }); await page(t); t.fromHome({ type: 'on' }); await until(() => t.shows('side-1') && t.side()?.launch, 'the sidebar'); assert.deepEqual([t.side().workspaces.map(w => [w.name, w.keys]), t.kept('wm.here').on], [[['写方案', 'Ctrl+Win+1'], ['剪视频', 'Ctrl+Win+2']], true]);
  t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.sheet()?.kind === 'layout', 'the layout'); assert.deepEqual([t.sheet().first, t.sheet().shapes.length, t.medeo.count('window_management.set_frames'), t.medeo.count('window_management.hide')], [true, 1, 0, 0]);
}));
test('from the menu it is the same page; without anything on the account, or where it was on before, there is none', async () => {
  await plugin(pc(), async t => { await sleep(100); void t.command('settings'); await page(t); });
  await plugin(pc({ account: office([]) }), async t => { void t.command('settings', { open: 'new_device' }); await until(() => step(t) === 'intro', 'the introduction'); });
  await plugin(pc({ storage: saved({ on: false }, []) }), async t => { void t.command('settings', { open: 'new_device' }); await until(() => step(t) === 'intro', 'the introduction'); });
  await plugin(pc({ storage: saved({}, []), keepsRunning: true, startReason: 'startup' }), async t => { void t.command('settings', { open: 'new_device' }); await until(() => t.home()?.type === 'settings', 'the settings'); });
});
test('nobody has asked: it comes by itself as a card, without the keyboard', () => plugin(pc({ keepsRunning: true, startReason: 'startup' }), async t => { await until(() => step(t) === 'device', 'the page'); assert.deepEqual([t.home().quiet, t.medeo.opened.get('home').focusable], [true, false]); }));
test('without a network what was there the last time counts; the account is slow: the introduction does not wait for ever (B27)', () => plugin(pc({ account: office([WRITING], { state: { last_synced_at: null } }) }), async t => { void t.command('settings', { open: 'new_device' }); await until(() => step(t) === 'intro', 'the introduction'); }));
