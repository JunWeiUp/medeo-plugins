// The line at the bottom of the display: when it comes, when it goes, and what its buttons do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOAST_ACTION_MS, TOAST_MS } from '../src/defaults.ts';
import { format, pieces, plain, strong } from '../src/i18n.ts';
import { ABOVE, FADE, MARGIN, boundsOf, toaster } from '../src/toast.ts';

const AREA = { x: 0, y: 40, width: 1500, height: 900 };
/** Time that a test lets pass, and a page that answers as the real one does. */
function world({ page = true } = {}) {
  const w = { clock: 0, jobs: [], bounds: [], posts: [], visible: false, made: 0, failed: [] };
  const ports = {
    now: () => w.clock, area: async () => w.area === undefined ? AREA : w.area, failed: e => w.failed.push(e.message), hide: async () => { w.visible = false; },
    open: async bounds => { if (w.refuse) throw new Error('window_limit'); w.bounds.push(bounds); w.visible = true; if (!w.made++ && page) queueMicrotask(() => w.toast.heard({ from: 'toast', type: 'hello' })); },
    post: m => { w.posts.push(m); if (m.type === 'say' && page) queueMicrotask(() => w.toast.heard({ from: 'toast', type: 'size', n: m.n, width: 300, height: 88 })); },
    after: (ms, run) => { const job = { at: w.clock + ms, run }; w.jobs.push(job); return () => { w.jobs = w.jobs.filter(j => j !== job); }; },
  };
  w.toast = toaster(ports);
  w.settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  w.wait = async ms => { for (const end = w.clock + ms; ;) { await w.settle(); const next = w.jobs.filter(j => j.at <= end).sort((a, b) => a.at - b.at)[0]; if (!next) { w.clock = end; return; } w.clock = next.at; w.jobs = w.jobs.filter(j => j !== next); next.run(); } };
  w.said = () => w.posts.filter(p => p.type === 'say').map(p => p.text); w.last = () => w.posts.at(-1);
  return w;
}

test('it comes in the middle above the bottom, stays a while, fades, and only then its window goes', async () => {
  const w = world();
  void w.toast.say({ text: 'one' }); await w.settle();
  assert.deepEqual(w.bounds.at(-1), { x: 600, y: 940 - 88 - ABOVE + MARGIN, width: 300, height: 88 });
  assert.equal(w.last().type, 'in');
  await w.wait(TOAST_MS - 1); assert.equal(w.toast.showing(), 'one');
  await w.wait(1); assert.deepEqual([w.last().type, w.visible], ['out', true]);
  await w.wait(FADE); assert.equal(w.visible, false);
});
test('with something to press it stays longer, has two buttons at most, and runs what was pressed once', async () => {
  const w = world(), done = [], actions = ['undo', 'settings', 'third'].map(id => ({ id, label: id, run: () => done.push(id) }));
  await w.toast.say({ text: 'moved', actions }); await w.settle();
  assert.deepEqual(w.posts.find(p => p.type === 'say').buttons.map(b => b.id), ['undo', 'settings']);
  await w.wait(TOAST_ACTION_MS - 100); assert.equal(w.toast.showing(), 'moved');
  const press = { from: 'toast', type: 'press', n: 1, id: 'undo' };
  await w.toast.heard(press); await w.toast.heard(press);
  assert.deepEqual([done, w.toast.showing()], [['undo'], undefined]);
  await w.wait(FADE); assert.equal(w.visible, false);
});
test('the pointer on it stops the time, and it stays a moment after that', async () => {
  const w = world(); await w.toast.say({ text: 'one' }); await w.settle();
  await w.wait(TOAST_MS - 200); await w.toast.heard({ from: 'toast', type: 'over', n: 1, over: true });
  await w.wait(60_000); assert.equal(w.toast.showing(), 'one');
  await w.toast.heard({ from: 'toast', type: 'over', n: 1, over: false });
  await w.wait(1400); assert.equal(w.toast.showing(), 'one');
  await w.wait(200); assert.equal(w.toast.showing(), undefined);
});
test('something new takes its place at once, also while the old one fades; what comes late from the old one counts no more', async () => {
  const w = world(), done = [], gone = [];
  await w.toast.say({ text: 'one', actions: [{ id: 'undo', label: 'Undo', run: () => done.push('one') }], gone: () => gone.push('one') }); await w.settle();
  await w.toast.say({ text: 'two', gone: () => gone.push('two') }); await w.settle();
  await w.toast.heard({ from: 'toast', type: 'press', n: 1, id: 'undo' });
  assert.deepEqual([done, w.toast.showing()], [[], 'two']);
  await w.wait(TOAST_MS); await w.toast.say({ text: 'three' }); await w.wait(FADE + 10);
  assert.deepEqual([w.visible, w.toast.showing(), w.made > 1 && w.said(), gone], [true, 'three', ['one', 'two', 'three'], ['two']]);
});
test('no display, or no room for another window: nothing is shown, and the next one is tried again', async () => {
  const w = world(); w.area = null; await w.toast.say({ text: 'one' }); assert.deepEqual([w.bounds, w.toast.showing()], [[], undefined]);
  delete w.area; w.refuse = true; await w.toast.say({ text: 'two' }); assert.deepEqual([w.failed, w.toast.showing()], [['window_limit'], undefined]);
  w.refuse = false; await w.toast.say({ text: 'three' }); await w.settle(); assert.equal(w.last().type, 'in');
});
test('one that cannot be shown takes the one before away with it: nobody else would', async () => {
  const w = world(); void w.toast.say({ text: 'one' }); await w.settle(); assert.ok(w.visible); w.area = null; await w.toast.say({ text: 'two' }); await w.wait(FADE); assert.deepEqual([w.visible, w.toast.showing()], [false, undefined]);
});
test('a long text is no wider than the display', () => assert.deepEqual(boundsOf({ x: -500, y: 0, width: 400, height: 300 }, { width: 900, height: 120 }), { x: -500, y: 300 - 120 - ABOVE + MARGIN, width: 400, height: 120 }));

test('texts: values, another word for one, and parts that stand out', () => {
  const strings = { 'x': '{n} windows of {app}', 'x.one': '1 window of {app}', 'l': 'type {letters}' };
  assert.deepEqual([format(strings, 'x', { n: 2, app: 'A' }), format(strings, 'x', { n: 1, app: 'A' }), format(strings, 'none')], ['2 windows of A', '1 window of A', '']);
  const text = format(strings, 'l', { letters: strong('me') });
  assert.deepEqual([pieces(text), plain(text)], [[{ text: 'type ', strong: false }, { text: 'me', strong: true }], 'type me']);
});
