// The layouts of other computers (feature 37, table 5-3, figure 13 of the additions): they can be looked at and copied, and never changed from here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN, plugin, until, win } from './host.mjs';
import { USE } from './launching.mjs';
import { office } from './office.mjs';
import { ARRANGED, VIDEO, WRITING, saved } from './preview-scenes.mjs';
import * as displays from '../src/data/displays.ts';
import { take } from '../src/data/layout.ts';

const LAPTOP = SCREEN('1', 0, 1500, 980, { name: '内建视网膜显示器' }), records = t => t.medeo.account.collections.workspaces, frame = (t, id) => t.medeo.windows.find(w => w.id === id).frame;
const open = async (t, id = 'w1') => { await until(() => t.side()?.workspace === id, 'the workspace'); t.fromSide({ type: 'layout' }); await until(() => t.sheet()?.kind === 'layout', 'the layout'); };
const here = (now = 'w1', more = {}) => ({ screens: [LAPTOP], windows: ARRANGED({ win, W: 1500, H: 980 }), storage: saved({ ...USE, laid: ['w1', 'w2'] }, undefined, now), account: office([WRITING, VIDEO]), ...more });
test('each set of displays of the other computer that has a layout for this workspace, the one used last first', () => plugin(here(), async t => {
  await until(() => records(t).size > 8, 'the account'); await open(t); await until(() => { t.fromSheet({ type: 'set-name', name: '家里' }); return t.sheet().others; }, 'the others'); const [{ device, sets }] = t.sheet().others; assert.deepEqual([device, sets.map(s => [s.name, s.shapes.length]), t.sheet().others.length], ['办公室的 Mac', [['三块屏', 3], ['只有笔记本', 1]], 1]);
  assert.deepEqual([sets[0].regions.write, sets[1].regions.ai], [{ display: '1', area: [0, 0, 1, 1] }, { display: '0', area: [0.6, 0, 0.4, 1] }]); assert.ok(!JSON.stringify(t.sheet().others).includes('u1'));
}));
test('copied it is a layout of this computer, and the other one keeps its own (R4)', () => plugin(here(), async t => {
  await until(() => records(t).has('y-mac1-lap'), 'the account'); await open(t); await until(() => { t.fromSheet({ type: 'set-name', name: '家里' }); return t.sheet().others; }, 'the others'); const theirs = structuredClone([...records(t)].filter(([id]) => id.startsWith('y-mac1'))), v = t.sheet(), set = v.others[0].sets[1];
  t.fromSheet({ type: 'layout', regions: take(v.boxes, set.regions, set.shapes, v.shapes) }); // The sidebar is pinned: 1220 of 1500 are left, and three fifths of them are for the main group.
  await until(() => frame(t, 'vs1').width === 732 && frame(t, 'gpt').x === 1012, 'its windows'); const mine = t.kept('wm.device'); assert.deepEqual(mine.configurations.find(c => c.name === '家里').layouts.w1.ai, [0, 60, 0, 40, 100]);
  await until(() => [...records(t).keys()].some(id => id.startsWith(`y-${mine.device.id}-`) && records(t).get(id).r_w1), 'it to be on the account as ours'); assert.deepEqual([...records(t)].filter(([id]) => id.startsWith('y-mac1')), theirs);
}));
test('a workspace nobody has laid out elsewhere, or no other computer: nothing to look at', async () => {
  await plugin(here('w2', { windows: [win('md', 'Medeo', '秋日短片 · 分镜', { focused: true })] }), async t => { await until(() => records(t).size > 8, 'the account'); await open(t, 'w2'); assert.equal(t.sheet().others, undefined); });
  await plugin(here('w1', { account: undefined }), async t => { await open(t); assert.equal(t.sheet().others, undefined); });
});
test('what of a layout makes no sense is left out', () => {
  const c = { id: 'x', name: 'x', used: 1, displays: [{ x: 0, y: 0, width: 100, height: 50, primary: true }], layouts: { w1: { a: [0, 0, 0, 50, 100], b: [3, 0, 0, 50, 100], c: null }, w2: { a: null } } };
  assert.deepEqual(displays.elsewhere(c, 'w1'), { shapes: [{ key: '0', width: 100, height: 50, primary: true }], regions: { a: { display: '0', area: [0, 0, 0.5, 1] } } }); assert.deepEqual([displays.elsewhere(c, 'w2'), displays.elsewhere(c, 'w3')], [undefined, undefined]);
});
