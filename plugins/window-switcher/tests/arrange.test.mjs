import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batches, plan } from '../src/arrange.ts';

const F = (x, y = 0, width = 500, height = 400) => ({ x, y, width, height });
const win = (id, app, more = {}) => ({ id, title: id, application: app, application_id: `id.${app}`, focused: false, minimized: false, hidden: false, fullscreen: false, parked: false, role: 'standard', frame: F(0), ...more });
/** `at`: the container of each window, in front unless `+` follows. */
const run = (windows, at, more = {}) => plan({
  windows, placed: new Map(windows.map(w => [w.id, { place: (at[w.id] ?? '').replace('+', ''), behind: (at[w.id] ?? '').endsWith('+') }])),
  containers: ['c1', 'c2'], main: new Set(), frames: new Map(), leave: () => false, unsure: new Set(), ...more,
});

test('the group is shown, everything else hidden, and one window gets the keyboard', () => {
  const windows = [win('n', 'Notes', { focused: true }), win('a', 'Chrome', { parked: true, hidden: true }), win('x', 'Code'), win('b', 'Chrome', { parked: true, hidden: true }), win('m', 'Mail')];
  assert.deepEqual(run(windows, { a: 'c1', b: 'c1', x: 'c2', m: 'c3' }), { place: [], show: ['a', 'b'], hide: ['n', 'm'], focus: 'a' });
  assert.equal(run(windows, { a: 'c1', x: 'c2' }, { main: new Set(['c2']) }).focus, 'x');
  assert.equal(run(windows, {}), undefined, 'none of its windows is open: nothing is hidden for nothing');
});

test('what the user minimized or hid is not touched, unless there is nothing else to go to', () => {
  const windows = [win('a', 'Chrome', { minimized: true }), win('x', 'Code'), win('m', 'Mail', { minimized: true }), win('h', 'Music', { hidden: true })];
  assert.deepEqual(run(windows, { a: 'c1', x: 'c2' }), { place: [], show: [], hide: [], focus: 'x' });
  assert.equal(run(windows, { a: 'c1' }).focus, 'a');
});

test('full screens, dialogs of an app that stays, and apps the user keeps for himself are left alone', () => {
  const windows = [win('a', 'Chrome'), win('d', 'Chrome', { role: 'dialog' }), win('f', 'Film', { fullscreen: true }), win('z', 'Zoom'), win('m', 'Mail'), win('e', 'Mail', { role: 'dialog' })];
  const { hide, place } = run(windows, { a: 'c1', d: 'c1', z: 'c2', f: 'c2' }, { leave: w => w.application === 'Zoom', frames: new Map([['c1', F(900)], ['c2', F(100)]]) });
  assert.deepEqual(hide, ['m', 'e'], 'the dialog goes with its app, so that the app goes as a whole');
  assert.deepEqual(place.map(p => p.id), ['a']);
  assert.deepEqual(run([win('a', 'Chrome'), win('z', 'Zoom')], { a: 'c1' }, { leave: w => w.application === 'Zoom' }).hide, []);
});

test('a dialog of an app whose other window stays is not hidden by itself', () => {
  const windows = [win('a', 'Chrome'), win('b', 'Chrome'), win('d', 'Chrome', { role: 'dialog' })];
  assert.deepEqual(run(windows, { a: 'c1' }).hide, ['b']);
});

test('windows go to the area of their container, unless they are there, or it is not clear which one they are', () => {
  const frames = new Map([['c1', F(900)]]);
  const windows = [win('a', 'Chrome'), win('b', 'Chrome', { frame: F(904, 3) }), win('u', 'Chrome'), win('p', 'Chrome', { parked: true }), win('x', 'Code')];
  assert.deepEqual(run(windows, { a: 'c1', b: 'c1', u: 'c1', p: 'c1+', x: 'c2' }, { frames, unsure: new Set(['u']) }).place, [{ id: 'a', from: F(0), to: F(900) }, { id: 'p', from: F(0), to: F(900) }]);
});

test('hidden windows of one app are asked for together, 64 at a time', () => {
  const windows = Array.from({ length: 150 }, (_, i) => win(String(i), `App${i % 5}`));
  const parts = batches(windows, windows.map(w => w.id));
  assert.ok(parts.every(p => p.length <= 64));
  assert.deepEqual(parts.flat().length, 150);
  for (let app = 0; app < 5; app++) assert.equal(parts.filter(p => p.some(id => Number(id) % 5 === app)).length, 1, 'or the app would not be hidden as a whole');
  assert.deepEqual(batches(Array.from({ length: 70 }, (_, i) => win(String(i), 'One')), Array.from({ length: 70 }, (_, i) => String(i))).map(p => p.length), [64, 6]);
});
