// Titles stay on this computer (R5, SM21): the user does all there is to do with windows, and nothing of a title is in what the account gets, but
// for the words the user has written into a rule. (`medeo` is also what the app itself is called in the list of apps.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, plugin, sleep, until } from './host.mjs';
import { box, edit, editing } from './editing.mjs';
import { saved } from './preview-scenes.mjs';

test('saved, dragged, put aside, learned, edited: no title goes to the account', () => plugin({ storage: saved({ sides: { u1: { group: 'app', range: 'all', pinned: true } } }, []), account: { state: { last_synced_at: 5 } } }, async t => {
  await until(() => t.side(), 'the sidebar'); t.fromSide({ type: 'save' }); await until(() => t.sheet()?.kind === 'save', 'the dialog'); t.fromSheet({ type: 'save', name: '写方案', names: t.sheet().groups.map(g => g.name) }); await until(() => t.side().workspace, 'the workspace');
  const id = t.side().workspace, [first, second] = t.side().groups; t.fromSide({ type: 'assign', id: second.rows[0].id, container: first.id }); await until(() => /以后分配到/.test(t.toastText() ?? ''), 'the row'); t.fromSide({ type: 'assign', id: 'wx', container: 'stash' }); await until(() => /放进了暂存/.test(t.toastText()), 'the stash');
  await t.find(); await t.type('hyjy'); t.fromPanel({ type: 'pick', id: t.results()[0] }); await sleep(50); await editing(t, id); edit(t, { what: 'take', app: 'vscode', title: 'README' }, first.id); await until(() => box(t, first.id).takes.some(k => k.title === 'README'), 'the rule');
  await until(() => JSON.stringify([...(t.medeo.account.collections?.workspaces ?? [])]).includes('README'), 'the account to have it'); await sleep(200);
  const sent = JSON.stringify(t.medeo.args('storage.sync_put')), parts = new Set(DESK().flatMap(w => [w.title, ...w.title.split(/ [—-] /)]).map(s => s.trim()).filter(s => s.length > 1 && !['README', 'Google Chrome', 'Obsidian', 'medeo'].includes(s)));
  assert.ok(sent.length > 500 && parts.size > 10); assert.deepEqual([...parts].filter(p => sent.includes(p)), []);
}));
