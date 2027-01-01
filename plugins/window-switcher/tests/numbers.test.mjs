// Going to a window by its number, by itself: on a clock a test moves on, with a display that is only known after a while.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_NUMBERS_MS } from '../src/defaults.ts';
import { numbers } from '../src/numbers.ts';

/** `known`: when it is known which display the pointer is on; `open`: its sidebar is there. */
function world({ known = 0, display = 'u1', open = false } = {}) {
  const w = { clock: 0, jobs: [], slid: [], went: [], released: [], failed: [] };
  const after = (ms, run) => { const job = { at: w.clock + ms, run }; w.jobs.push(job); return () => { w.jobs = w.jobs.filter(j => j !== job); }; };
  w.keys = numbers({
    display: () => new Promise(done => after(known, () => done(display ?? undefined))), numbers: d => new Map([['a', '1'], ['b', '2'], [`only on ${d}`, '12']]), after, draw: () => {}, go: id => w.went.push([w.clock, id]), failed: e => w.failed.push(e.message),
    side: { isOpen: () => open, slide: async (d, why) => { w.slid.push([w.clock, d, why]); }, release: d => w.released.push(d) },
  });
  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  w.wait = async ms => { for (const end = w.clock + ms; ;) { await settle(); const next = w.jobs.filter(j => j.at <= end).sort((a, b) => a.at - b.at)[0]; if (!next) { w.clock = end; return; } w.clock = next.at; w.jobs = w.jobs.filter(j => j !== next); next.run(); } };
  return w;
}

test('the sidebar comes when the key was held long enough, however long it took to know where: that time is not added', async () => {
  for (const [known, held, at] of [[20, 0, HOLD_NUMBERS_MS], [200, 0, HOLD_NUMBERS_MS], [450, 0, 450], [20, HOLD_NUMBERS_MS, 20]]) {
    const w = world({ known }); w.keys.alone(true, held); await w.wait(1000); assert.deepEqual(w.slid, [[at, 'u1', 'keys']], `known after ${known}, held for ${held}`); w.keys.alone(false); assert.deepEqual(w.released, ['u1']);
  }
});
test('one that is there shows its numbers as soon as it is known; the key was only touched: nothing comes, also not later', async () => {
  const there = world({ known: 30, open: true }); there.keys.alone(true); await there.wait(1000); assert.deepEqual(there.slid, [[30, 'u1', 'keys']]);
  const touched = world({ known: 30 }); touched.keys.alone(true); await touched.wait(10); touched.keys.alone(false); await touched.wait(1000); assert.deepEqual([touched.slid, touched.released], [[], []]);
});
test('typed and let go before it is known: the switch comes with the answer, without a sidebar; after Esc, or for a number nobody has, nothing does', async () => {
  const typed = async (digits, by) => { const w = world({ known: 100 }); w.keys.start(digits[0]); for (const d of digits.slice(1)) w.keys.key(d); w.keys.end(by); await w.wait(1000); assert.deepEqual(w.slid, []); return w.went; };
  assert.deepEqual([await typed('2', 'release'), await typed('12', 'release'), await typed('2', 'escape'), await typed('7', 'release')], [[[100, 'b']], [[100, 'only on u1']], [], []]);
});
test('no display is known at all: nothing happens, and the next time it is asked again', async () => {
  const w = world({ display: null }); w.keys.alone(true); await w.wait(1000); w.keys.alone(false); w.keys.start('1'); w.keys.end('release'); await w.wait(1000); assert.deepEqual([w.slid, w.went, w.released, w.failed], [[], [], [], []]);
});
