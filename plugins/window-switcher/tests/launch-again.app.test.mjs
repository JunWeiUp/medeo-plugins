// Launched again, stopped, or told not to open anything, in the whole plugin (feature 26, add. 8.1, 8.2, table 7-1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until, win } from './host.mjs';
import { boot, ends, launch, of, row, shown, started } from './launching.mjs';
import { VIDEO, WRITING } from './preview-scenes.mjs';

test('to and fro: what the user has closed today stays closed, until they ask for it (add. 8.2)', () => plugin(boot({}, [WRITING, VIDEO]), async t => {
  await shown(t); await launch(t); await ends(t); await sleep(400); t.medeo.shut(of(t, 'Obsidian').id); await until(() => t.side().missing_here === 1, 'its grey row'); t.medeo.changed([...t.medeo.windows, win('wx', '微信', '产品群'), win('md', 'Medeo', '短片')]); await sleep(400);
  t.fromSide({ type: 'workspace', id: 'w2' }); await until(() => t.side().workspace === 'w2', 'the other one'); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.side().workspace === 'w1', 'the first one'); await sleep(200); assert.equal(started(t).filter(a => a === 'Obsidian').length, 1);
  t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => started(t).filter(a => a === 'Obsidian').length === 2, 'it to be opened'); await ends(t); assert.equal(t.side().missing_here, 0);
}));
test('stopped: what is not open has a grey row that says so (table 7-3)', () => plugin(boot({ takes: { 'VS Code': 600 } }), async t => {
  await shown(t); await launch(t); await until(() => t.medeo.started?.length, 'the first app'); t.fromLaunch({ type: 'stop' }); await ends(t, '已停下。没打开的在侧栏里，点一下就打开'); const n = t.medeo.started.length; assert.ok(n < 5); await sleep(600); assert.equal(t.medeo.started.length, n);
  await until(() => t.rows().some(r => r.name === 'Chrome'), 'the rows'); assert.equal(t.rows().find(r => r.name === 'Chrome').state, 'tried'); t.fromSide({ type: 'pick', id: t.rows().find(r => r.name === 'Chrome').id }); await until(() => of(t, 'Google Chrome')?.frame.x === 280, 'it to be opened, and to go to its place');
}));
test('the workspace has it so: what is not open stays closed (table 7-1)', () => plugin(boot({}, [{ ...WRITING, openMissing: false }]), async t => {
  await shown(t); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.toastText() === '「写方案」里没有打开的窗口', 'the line'); assert.deepEqual([t.medeo.started, t.shows('launch')], [undefined, false]); assert.deepEqual(t.rows().map(r => r.state), [...Array(5).fill('missing'), undefined], 'each has a grey row');
}));
