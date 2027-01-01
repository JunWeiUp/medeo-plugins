// Workspaces that go along with the account, in the whole plugin (feature 34): what another device changes counts here from the next launch on, or
// when windows go back to their places, and never at once (R14, SM23).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN, plugin, sleep, until } from './host.mjs';
import { at, editing } from './editing.mjs';
import { USE } from './launching.mjs';
import { saved } from './preview-scenes.mjs';

const account = () => ({ state: { last_synced_at: 5 } }), records = t => t.medeo.account.collections?.workspaces, inside = (t, name) => t.side().groups.find(g => g.name === name)?.rows.map(r => r.id) ?? [], touched = t => ['set_frames', 'hide', 'show'].reduce((n, m) => n + t.medeo.count(`window_management.${m}`), 0);
/** Another device has changed this, and the account says so. */
const elsewhere = (t, changes) => { for (const [id, fields] of Object.entries(changes)) if (fields) records(t).set(id, { ...records(t).get(id), ...fields }); else records(t).delete(id); t.medeo.signal('sync'); };
const ready = async t => { await until(() => t.side(), 'the sidebar'); await until(() => records(t)?.has('w-w1') && records(t).has('c-look'), 'the account to have it'); await sleep(50); };
const TO_AI = { 'c-look': { name: '资料', rules: [] }, 'c-ai': { rules: [{ app: 'chatgpt' }, { app: 'claude' }, { app: 'chrome' }] } };
test('a rule that was changed elsewhere: names are new at once, no window is touched, and the next launch uses it (SM23, B29)', () => plugin({ storage: saved(USE, undefined, 'w1'), account: account() }, async t => {
  await ready(t); const before = touched(t), front = t.medeo.windows[0].id; elsewhere(t, TO_AI); await until(() => t.kept('wm.workspace.w1').containers[0].rules.length === 3, 'it to arrive'); await until(() => t.side().groups.some(g => g.name === '资料'), 'the name'); await sleep(100);
  assert.deepEqual([inside(t, '资料'), inside(t, '问 AI'), touched(t) - before, t.medeo.windows[0].id], [['ch1', 'ch2'], ['gpt', 'cl'], 0, front]);
  t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => inside(t, '问 AI').includes('ch1') && !inside(t, '资料').length, 'the new rule');
}));
test('it also counts when windows go back to their places, as after a display was unplugged (R14)', () => plugin({ storage: { ...saved(USE, undefined, 'w1') }, account: account(), screens: [SCREEN('1'), SCREEN('2', 1500)] }, async t => {
  await ready(t); elsewhere(t, TO_AI); await until(() => t.kept('wm.workspace.w1').containers[0].rules.length === 3, 'it to arrive'); assert.ok(inside(t, '资料').includes('ch1')); t.medeo.screens = [SCREEN('1')]; t.medeo.signal('displays'); await until(() => inside(t, '问 AI').includes('ch1'), 'the new rule');
}));
test('what is changed here meanwhile does not bring it in: a row that is dragged goes where it is put, and nothing else changes', () => plugin({ storage: saved(USE, undefined, 'w1'), account: account() }, async t => {
  await ready(t); elsewhere(t, TO_AI); await until(() => t.side().groups.some(g => g.name === '资料'), 'it to arrive'); t.fromSide({ type: 'assign', id: 'zs', container: 'write' }); await until(() => inside(t, '写').includes('zs'), 'the row'); assert.deepEqual(inside(t, '资料'), ['ch1', 'ch2']);
}));
test('deleted elsewhere while it is in use here: it stays until the user leaves it, and can be brought back (add. 11.6)', () => plugin({ storage: saved(USE, undefined, 'w1'), account: account() }, async t => {
  await ready(t); const before = touched(t); elsewhere(t, { 'w-w1': { trashed: Date.now() } }); await until(() => t.kept('wm.workspace.w1').trashed, 'it to arrive'); await sleep(100); assert.deepEqual([t.side().workspace, t.side().workspaces.map(w => w.name), inside(t, '问 AI').length, touched(t) - before], ['w1', ['写方案', '剪视频'], 2, 0]);
  await editing(t, 'w2'); assert.deepEqual([t.view().spaces.list.map(w => w.name), t.view().spaces.gone.map(g => g.name)], [['剪视频'], ['写方案']]);
  t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.toastText() === '「写方案」在另一台电脑上删掉了', 'the line'); await until(() => !t.side().workspace && t.side().workspaces.length === 1, 'it to go'); t.press('restore'); await until(() => t.side().workspaces.map(w => w.name).join() === '剪视频,写方案', 'it to be back');
}));
test('gone for good elsewhere while it is in use here: what was put into it by hand stays there until it is left', () => plugin({ storage: saved(USE, undefined, 'w1'), account: account() }, async t => {
  await ready(t); t.fromSide({ type: 'assign', id: 'zs', container: 'look' }); await until(() => inside(t, '查').includes('zs'), 'one by hand'); await sleep(2100); elsewhere(t, { 'w-w1': undefined, 'c-ai': undefined, 'c-write': undefined, 'c-look': undefined }); await until(() => !t.medeo.storage.has('wm.workspace.w1'), 'it to arrive'); await sleep(100);
  assert.deepEqual([t.side().workspace, inside(t, '查')], ['w1', ['ch1', 'ch2', 'zs']]); t.fromSide({ type: 'workspace', id: 'w2' }); await until(() => t.side().workspace === 'w2' && t.side().workspaces.length === 1, 'it to be left');
}));
