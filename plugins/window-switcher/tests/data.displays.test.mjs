// Where the containers of a workspace are, for every set of displays there was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as displays from '../src/data/displays.ts';
import { displays as parsed } from '../src/data/parse.ts';
import { fold, tidy } from '../src/text.ts';

const screen = (uuid, x, y, width, height, more = {}) => ({ id: `n-${uuid}`, uuid, name: `Display ${uuid}`, primary: x === 0 && y === 0, scale: 2, frame: { x, y, width, height }, visible_frame: { x, y: y + 40, width, height: height - 40 }, ...more });
const LAPTOP = screen('lap', 0, 0, 1500, 1000), WIDE = screen('wide', 1500, 0, 3000, 1640), SIDE = screen('side', -1000, 0, 1000, 1640);
const at = (display, ...area) => ({ display, area }), FULL = [0, 0, 1, 1], LEFT = [0, 0, 0.5, 1], RIGHT = [0.5, 0, 0.5, 1];
const space = (ids, main) => ({ id: 'w1', containers: ids.map(id => ({ id, priority: id === main ? 'main' : 'side' })) });
const put = (screens, changes, all = displays.NONE, now = 1, workspace = 'w1') => displays.put(all, screens, workspace, changes, now, n => `${n} 块屏`);
const of = (all, screens, ids, main) => displays.regionsFor(all, screens, space(ids, main));

test('an area is a part of the display: with another resolution it is the same part, and neighbours touch', () => {
  assert.deepEqual(displays.frameOf(at('lap', ...RIGHT), [LAPTOP]), { x: 750, y: 40, width: 750, height: 960 });
  assert.deepEqual(displays.frameOf(at('lap', ...RIGHT), [screen('lap', 0, 0, 2000, 1240)]), { x: 1000, y: 40, width: 1000, height: 1200 });
  assert.equal(displays.frameOf(at('gone', ...FULL), [LAPTOP]), undefined);
  // Also after they were stored: per cent with two decimals.
  const thirds = { a: at('wide', 0, 0, 1 / 3, 1), b: at('wide', 1 / 3, 0, 1 / 3, 1), c: at('wide', 2 / 3, 0, 1 / 3, 1) }, back = of(put([LAPTOP, WIDE], thirds), [LAPTOP, WIDE], ['a', 'b', 'c']).regions;
  const frames = ['a', 'b', 'c'].map(id => displays.frameOf(back[id], [LAPTOP, WIDE]));
  assert.deepEqual(frames.map(f => f.x + f.width), [frames[1].x, frames[2].x, 4500]);
});
test('a pinned sidebar keeps its part of the display for itself: everything else shares what is left', () => {
  const reserve = new Map([['lap', 300]]);
  assert.deepEqual(displays.frameOf(at('lap', ...LEFT), [LAPTOP], reserve), { x: 300, y: 40, width: 600, height: 960 });
  assert.deepEqual(displays.regionOf({ x: 300, y: 40, width: 600, height: 960 }, [LAPTOP], reserve), at('lap', ...LEFT));
  assert.deepEqual(displays.frameOf(at('wide', ...LEFT), [LAPTOP, WIDE], reserve).x, 1500, 'only there');
});
test('where a window is, and one that would not become smaller stays in view', () => {
  assert.equal(displays.regionOf({ x: 1600, y: 40, width: 1500, height: 1600 }, [LAPTOP, WIDE]).display, 'wide');
  assert.ok(displays.isArea(displays.regionOf({ x: -200, y: 500, width: 900, height: 900 }, [LAPTOP]).area));
  assert.equal(displays.regionOf({ x: 9000, y: 9000, width: 10, height: 10 }, [LAPTOP]), undefined);
  const v = LAPTOP.visible_frame;
  assert.deepEqual(displays.inside({ x: 1200, y: 700, width: 600, height: 500 }, v), { x: 900, y: 500, width: 600, height: 500 });
  assert.deepEqual(displays.inside({ x: 700, y: 100, width: 1800, height: 500 }, v), { x: 0, y: 100, width: 1800, height: 500 }, 'its start is what one needs to see');
});
test('every set of displays has a layout of its own, for each workspace; another resolution is the same set, another side is not', () => {
  let all = put([LAPTOP, WIDE], { a: at('wide', ...LEFT), b: at('lap', ...FULL) });
  all = put([LAPTOP], { a: at('lap', ...LEFT) }, all, 2); all = put([LAPTOP], { a: at('lap', ...RIGHT) }, all, 3, 'w2');
  assert.deepEqual([all.configurations.length, all.configurations.map(c => c.name)], [2, ['2 块屏', '1 块屏']].map((v, i) => i ? ['1 块屏', '2 块屏'] : v));
  assert.deepEqual(of(all, [WIDE, LAPTOP], ['a', 'b']), { regions: { a: at('wide', ...LEFT), b: at('lap', ...FULL) }, suggested: [] });
  assert.deepEqual(of(all, [LAPTOP], ['a']).regions.a, at('lap', ...LEFT));
  assert.deepEqual(of(all, [LAPTOP, screen('wide', 1500, 0, 2000, 1100)], ['a', 'b']).suggested, []);
  assert.deepEqual(of(all, [screen('wide', -3000, 0, 3000, 1640), LAPTOP], ['a', 'b']).suggested, ['a', 'b'], 'the wide one is on the other side now (PRD, table 5-1)');
});
test('displays that give the same id are told apart by where they are; one without an id goes by its name', () => {
  const twins = [screen('same', 0, 0, 1000, 800), screen('same', 1000, 0, 1000, 800)], none = screen('', 2000, 0, 1000, 800, { name: 'Beamer' });
  assert.deepEqual(displays.keysOf([none, twins[1], twins[0]]).map(k => k.key), ['same', 'same#2', 'name:Beamer']);
  assert.equal(displays.frameOf(at('same#2', ...FULL), twins).x, 1000);
});
test('displays nobody arranged yet: what fits stays, what lost its display goes together, and nothing is stored', () => {
  const all = put([SIDE, LAPTOP, WIDE], { ask: at('side', ...FULL), write: at('lap', ...FULL), look: at('wide', ...FULL) }), one = of(all, [LAPTOP], ['write', 'ask', 'look'], 'write');
  assert.deepEqual([one.suggested.sort(), one.regions.write], [['ask', 'look', 'write'], at('lap', 0, 0, 0.6, 1)]);
  const areas = Object.values(one.regions).map(r => r.area);
  for (const [i, a] of areas.entries()) for (const b of areas.slice(i + 1)) assert.ok(a[0] + a[2] <= b[0] + 1e-9 || b[0] + b[2] <= a[0] + 1e-9 || a[1] + a[3] <= b[1] + 1e-9 || b[1] + b[3] <= a[1] + 1e-9, 'none covers another');
  const halves = put([LAPTOP, WIDE], { a: at('wide', ...LEFT), b: at('wide', ...RIGHT), c: at('lap', ...FULL) }), other = screen('new', 1500, 0, 2000, 1200);
  assert.deepEqual(of(halves, [LAPTOP, other], ['a', 'b', 'c']).regions, { a: at('new', ...LEFT), b: at('new', ...RIGHT), c: at('lap', ...FULL) });
  assert.equal(all.configurations.length, 1);
  assert.deepEqual(of(displays.NONE, [LAPTOP], ['a']), { regions: {}, suggested: [] }, 'nothing moves that nobody arranged');
});
test('taken away here it stays away here, though it has a place on other displays; what is gone leaves nothing behind', () => {
  let all = put([LAPTOP, WIDE], { a: at('wide', ...LEFT) }); all = put([LAPTOP], { a: null }, all, 2);
  assert.deepEqual([of(all, [LAPTOP], ['a']).regions, !!of(all, [LAPTOP, WIDE], ['a']).regions.a], [{}, true]);
  assert.ok(displays.forgetContainer(all, 'w1', 'a').configurations.every(c => !('a' in c.layouts.w1)));
  assert.ok(displays.forgetWorkspace(all, 'w1').configurations.every(c => !('w1' in c.layouts)));
  assert.equal(displays.forgetWorkspace(all, 'other'), all);
});
test('what is stored comes back the same, the oldest go, and nonsense costs only itself', () => {
  const all = put([LAPTOP, WIDE], { a: at('wide', ...LEFT), b: null });
  assert.deepEqual(parsed(structuredClone(all)), all);
  assert.deepEqual([parsed(undefined), parsed({ configurations: [{ id: 'x', displays: [] }], screens: {} })], [displays.NONE, displays.NONE]);
  let many = displays.NONE; for (let i = 0; i < 40; i++) many = put([screen(`d${i}`, 0, 0, 1000, 800)], { a: at(`d${i}`, ...FULL) }, many, i);
  assert.ok(many.configurations.length <= 12 && many.screens[many.configurations[0].id][0] === 'd39');
});
test('text as it is compared and as it is kept', () => {
  assert.deepEqual([fold(' ＡＢＣ​ 中 '), tidy('  a \n b  ', 40), [...tidy('😀'.repeat(50), 40)].length], ['abc 中', 'a b', 40]);
});
