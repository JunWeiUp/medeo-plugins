// What a launch asks the user, in the whole plugin (feature 27, WF-4): an app that is not installed, and windows nobody can tell apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until, win } from './host.mjs';
import { OPENS, boot, USE, group, launch, left, of, row, shown } from './launching.mjs';
import { WRITING, saved } from './preview-scenes.mjs';

test('one is not installed: its download page, and it is said only once (SM22, add. 14.7)', () => plugin(boot({ installed: ['VS Code', 'Google Chrome', 'ChatGPT', 'Claude', '访达'] }), async t => {
  await shown(t); await launch(t); await left(t); assert.deepEqual([row(t, 'Obsidian').stage, row(t, 'Obsidian').actions], ['absent', ['get', 'skip']]); t.fromLaunch({ type: 'press', id: row(t, 'Obsidian').id, what: 'get' }); await until(() => t.medeo.started.at(-1)[1][0] === 'https://obsidian.md/download', 'the page'); assert.equal(t.medeo.started.at(-1)[2], true); assert.ok(t.shows('launch'), 'the list stays');
  t.fromLaunch({ type: 'later' }); await until(() => !t.shows('launch'), 'it to go'); await sleep(100); assert.equal(group(t, '写').find(r => r.name === 'Obsidian').state, 'absent'); const n = t.medeo.started.length;
  t.fromSide({ type: 'workspace', id: 'w1' }); await sleep(400); assert.deepEqual([t.shows('launch'), t.medeo.started.length], [false, n], 'nobody is told a second time');
}));
test('nobody can tell which window it is: it is not moved, and asked about once (SM17, R6)', async () => {
  const twins = ['新标签页 - Google Chrome', '新标签页 - Google Chrome'];
  // Yesterday the user has put one of two that look the same into "写", where no rule would.
  const medeo = await plugin({ storage: saved(USE, [WRITING], 'w1'), windows: [win('v', 'VS Code', 'app.tsx — medeo', { focused: true }), ...twins.map((title, i) => win(`c${i}`, 'Google Chrome', title))] }, async t => { await until(() => t.side()?.workspace, 'the workspace'); await sleep(1300); t.fromSide({ type: 'assign', id: 'c0', container: 'write' }); await until(() => group(t, '写').some(r => r.id === 'c0'), 'it to be there'); await sleep(200); });
  await plugin({ ...boot({ opens: { ...OPENS, 'Google Chrome': twins } }), storage: { ...Object.fromEntries(medeo.storage), 'wm.now': { workspace: null, last: 'w1' } } }, async t => {
    await until(() => t.side()?.launch, 'the workspaces'); await sleep(300); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.launch()?.rows.some(r => r.stage === 'unsure'), 'the question'); await left(t); const asked = t.launch().rows.filter(r => r.stage === 'unsure'); assert.deepEqual(asked.map(r => [r.name, r.title, r.wanted, r.actions]), Array(2).fill(['Chrome', '新标签页', '新标签页', ['this']]));
    const at = id => t.medeo.windows.find(w => w.id === id).frame; assert.ok(asked.every(r => at(r.window).x === 100), 'neither was moved'); t.fromLaunch({ type: 'press', id: asked[1].id, what: 'this', window: asked[1].window }); await until(() => at(asked[1].window).x === 280, 'it to go to its place'); await until(() => group(t, '写').some(r => r.id === asked[1].window), 'its group'); await until(() => !t.shows('launch'), 'the list to go');
  });
});
