import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as regions from '../src/regions.ts';

const screen = (uuid, x, y, width, height, more = {}) => ({ id: `n-${uuid}`, uuid, name: `Display ${uuid}`, primary: x === 0 && y === 0, scale: 2, frame: { x, y, width, height }, visible_frame: { x, y: y + 40, width, height: height - 40 }, ...more });
const LAPTOP = screen('lap', 0, 0, 1500, 1000), WIDE = screen('wide', 1500, 0, 3000, 1640), SIDE = screen('side', -1000, 0, 1000, 1640);
const at = (display, ...area) => ({ display, area });
const FULL = [0, 0, 1, 1], LEFT = [0, 0, 1 / 2, 1], RIGHT = [1 / 2, 0, 1 / 2, 1];
const with_ = (screens, changes, all = regions.NONE, now = 1) => regions.put(all, screens, changes, now);

test('an area is a part of the display: with another resolution it is the same part', () => {
  assert.deepEqual(regions.frameOf(at('lap', ...RIGHT), [LAPTOP]), { x: 750, y: 40, width: 750, height: 960 });
  const bigger = screen('lap', 0, 0, 2000, 1240);
  assert.deepEqual(regions.frameOf(at('lap', ...RIGHT), [bigger]), { x: 1000, y: 40, width: 1000, height: 1200 });
  assert.equal(regions.frameOf(at('gone', ...FULL), [LAPTOP]), undefined);
  // Neighbours touch, also where thirds do not come out even.
  const parts = ['left-third', 'center-third', 'right-third'].map(id => regions.frameOf(at('wide', ...regions.PRESETS.find(p => p.id === id).area), [LAPTOP, WIDE]));
  assert.deepEqual(parts.map(f => f.x + f.width), [parts[1].x, parts[2].x, 4500]);
});

test('halves, thirds, quarters and the whole display are there to choose from', () => {
  for (const id of ['full', 'left', 'right', 'top', 'bottom', 'left-third', 'center-third', 'right-third', 'left-two-thirds', 'right-two-thirds', 'top-left', 'top-right', 'bottom-left', 'bottom-right']) assert.ok(regions.PRESETS.some(p => p.id === id), id);
  assert.ok(regions.PRESETS.every(p => regions.isArea(p.area)));
});

test('where a window is, as a part of the display it is mostly on', () => {
  const region = regions.regionOf({ x: 1600, y: 40, width: 1500, height: 1600 }, [LAPTOP, WIDE]);
  assert.equal(region.display, 'wide');
  assert.deepEqual(region.area.map(n => Math.round(n * 1000)), [33, 0, 500, 1000]);
  const over = regions.regionOf({ x: -200, y: 500, width: 900, height: 900 }, [LAPTOP]);
  assert.ok(regions.isArea(over.area), 'what hangs over the edge is cut off');
  assert.equal(regions.regionOf({ x: 9000, y: 9000, width: 10, height: 10 }, [LAPTOP]), undefined);
});

test('a window that would not become smaller stays in view', () => {
  const v = LAPTOP.visible_frame;
  assert.deepEqual(regions.inside({ x: 1200, y: 700, width: 600, height: 500 }, v), { x: 900, y: 500, width: 600, height: 500 });
  assert.deepEqual(regions.inside({ x: 100, y: 100, width: 600, height: 500 }, v), { x: 100, y: 100, width: 600, height: 500 });
  assert.deepEqual(regions.inside({ x: 700, y: 100, width: 1800, height: 500 }, v), { x: 0, y: 100, width: 1800, height: 500 }, 'its start is what one needs to see');
});

test('every set of displays has its own layout, whatever order they are told in', () => {
  let all = with_([LAPTOP, WIDE], { a: at('wide', ...LEFT), b: at('lap', ...FULL) });
  all = with_([LAPTOP], { a: at('lap', ...LEFT) }, all, 2);
  const of = screens => regions.regionsFor(all, screens, ['a', 'b']);
  assert.deepEqual(of([WIDE, LAPTOP]), { regions: { a: at('wide', ...LEFT), b: at('lap', ...FULL) }, suggested: [] });
  assert.deepEqual(of([LAPTOP]).regions.a, at('lap', ...LEFT));
  // Another place or resolution of the same displays is the same set.
  assert.deepEqual(of([screen('lap', 3000, 0, 1000, 700), screen('wide', 0, 0, 3000, 1640)]).suggested, []);
  assert.equal(all.layouts.length, 2);
});

test('two displays that give the same id are told apart by where they are; one without an id goes by its name', () => {
  const twins = [screen('same', 0, 0, 1000, 800), screen('same', 1000, 0, 1000, 800)], none = screen('', 2000, 0, 1000, 800, { name: 'Beamer' });
  assert.deepEqual(regions.keysOf([none, twins[1], twins[0]]).map(k => k.key), ['same', 'same#2', 'name:Beamer']);
  assert.equal(regions.frameOf(at('same#2', ...FULL), twins).x, 1000);
});

test('unknown displays: what fits stays, what lost its display is suggested another place, and nothing is stored', () => {
  const all = with_([SIDE, LAPTOP, WIDE], { ask: at('side', ...FULL), write: at('lap', ...FULL), look: at('wide', ...FULL) });
  const one = regions.regionsFor(all, [LAPTOP], ['write', 'ask', 'look'], new Set(['write']));
  assert.deepEqual(one.suggested.sort(), ['ask', 'look', 'write']);
  assert.deepEqual(one.regions.write, at('lap', 0, 0, 0.6, 1), 'the main one is the large one');
  const areas = Object.values(one.regions).map(r => r.area);
  for (const [i, a] of areas.entries()) for (const b of areas.slice(i + 1)) assert.ok(a[0] + a[2] <= b[0] + 1e-9 || b[0] + b[2] <= a[0] + 1e-9 || a[1] + a[3] <= b[1] + 1e-9 || b[1] + b[3] <= a[1] + 1e-9, 'none covers another');
  // A display takes the place of one that is gone, with everything that was on it.
  const halves = with_([LAPTOP, WIDE], { a: at('wide', ...LEFT), b: at('wide', ...RIGHT), c: at('lap', ...FULL) });
  const other = screen('new', 1500, 0, 2000, 1200);
  assert.deepEqual(regions.regionsFor(halves, [LAPTOP, other], ['a', 'b', 'c']).regions, { a: at('new', ...LEFT), b: at('new', ...RIGHT), c: at('lap', ...FULL) });
  // Only what is shown together shares a display.
  assert.deepEqual(regions.regionsFor(all, [LAPTOP], ['ask']).regions, { ask: at('lap', ...FULL) });
  assert.equal(all.layouts.length, 1);
});

test('a container without a place anywhere gets no suggestion: nothing moves that nobody arranged', () => {
  assert.deepEqual(regions.regionsFor(regions.NONE, [LAPTOP], ['a']), { regions: {}, suggested: [] });
});

test('taken away here it stays away here, though it has a place on other displays', () => {
  let all = with_([LAPTOP, WIDE], { a: at('wide', ...LEFT) });
  all = with_([LAPTOP], { a: null }, all, 2);
  assert.deepEqual(regions.regionsFor(all, [LAPTOP], ['a']), { regions: {}, suggested: [] });
  assert.ok(regions.regionsFor(all, [LAPTOP, WIDE], ['a']).regions.a);
  assert.deepEqual(regions.forget(all, 'a').layouts.map(l => Object.keys(l.regions)), [[], []]);
});

test('what is stored comes back the same; nonsense does no harm; what is not ours is left alone', () => {
  const all = { ...with_([LAPTOP], { a: at('lap', ...LEFT), b: null }), current: 'w1', paused: true, leave: ['com.x'], later: 1 };
  assert.deepEqual(regions.parse(JSON.parse(JSON.stringify(all))), all);
  assert.equal(regions.parse({ version: 2 }), undefined);
  const parsed = regions.parse({ version: 2, layouts: [null, { displays: [] }, { displays: ['x'], regions: { a: { display: 'x', area: [0, 0, 2, 1] }, b: { display: 'x', area: [0, 0, 1, 1] }, c: 4 } }], leave: [1, 'a'], current: 7 });
  assert.deepEqual(parsed, { version: 2, layouts: [{ displays: ['x'], regions: { b: at('x', ...FULL) }, used: 0 }], current: null, paused: false, leave: ['a'] });
  let many = regions.NONE;
  for (let i = 0; i < 40; i++) many = with_([screen(`d${i}`, 0, 0, 1000, 800)], { a: at(`d${i}`, ...FULL) }, many, i);
  assert.ok(many.layouts.length <= 24 && many.layouts.some(l => l.displays[0] === 'd39'), 'the ones not used for longest go');
});
