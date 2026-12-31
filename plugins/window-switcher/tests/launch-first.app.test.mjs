// What goes along with a launch, in the whole plugin: files and addresses, and the layout before the first one on a computer (feature 26, WF-6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { boot, USE, ends, group, launch, of, shown } from './launching.mjs';
import { WRITING, saved } from './preview-scenes.mjs';

test('files and addresses of a group are opened with its app, once (table 7-1, add. 9.6)', () => {
  const [ai, write, look] = WRITING.containers, spaces = [{ ...WRITING, containers: [ai, write, { ...look, urls: ['https://docs.example/a'] }] }];
  return plugin({ ...boot({}, spaces), storage: { ...saved(USE, spaces, null), 'wm.files': { write: [{ id: 't-1', kind: 'folder', name: 'medeo-docs' }] } } }, async t => {
    await shown(t); await launch(t); await ends(t); assert.deepEqual(t.medeo.started.filter(([, targets]) => targets.length), [['VS Code', ['t-1'], false], ['Google Chrome', ['https://docs.example/a'], false]]); const n = t.medeo.started.length;
    t.fromSide({ type: 'workspace', id: 'w1' }); await sleep(500); assert.equal(t.medeo.started.length, n, 'not a second time');
  });
});
test('never laid out on this computer: where its groups go is shown first, and it is launched when the user agrees (WF-6, B28, add. 14.11)', () => plugin(boot({}, undefined, { laid: [] }), async t => {
  await shown(t); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.sheet()?.kind === 'layout', 'the layout'); assert.deepEqual([t.sheet().first, t.medeo.started], [true, undefined]);
  t.fromSheet({ type: 'cancel' }); await until(() => !t.shows('sheet'), 'it to go'); await sleep(60); assert.deepEqual([t.medeo.started, t.kept('wm.now')?.workspace ?? null], [undefined, null], 'nothing has happened');
  t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.sheet()?.kind === 'layout', 'the layout'); t.fromSheet({ type: 'layout', regions: t.sheet().suggested }); await until(() => t.launch(), 'it to be launched'); await ends(t); assert.deepEqual(t.kept('wm.here').laid, ['w1']);
}));
