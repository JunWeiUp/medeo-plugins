// Every recording is played again. What it is about is in its `expect`; some things hold for each of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { traits } from '../src/quirks.ts';
import { replay } from './replay.mjs';

const folder = new URL('./recordings/', import.meta.url);
const files = (await readdir(folder)).filter(name => name.endsWith('.json'));
test('there is something to play', () => assert.ok(files.length >= 3));

for (const file of files) test(`played again: ${file.slice(0, -5)}`, async () => {
  const recording = JSON.parse(await readFile(new URL(file, folder), 'utf8'));
  assert.equal(recording.version, 1);
  const { acts, times, unsure, places } = await replay(recording);
  const seen = new Map(), counts = new Map();
  // When each window came, and whether its app was there before.
  const came = new Map(), here = new Map();
  for (const { at, windows = [], gone = [], restart } of recording.events) {
    if (restart) here.clear();
    for (const id of gone) here.delete(id);
    for (const w of windows) { if (!here.has(w.id)) came.set(w.id, { at, alone: ![...here.values()].some(o => o.application_id === w.application_id && o.role !== 'dialog' && !traits(o).float) || [...came.values()].some(c => c.app === w.application_id && c.alone && at - c.at < 15_000), app: w.application_id }); here.set(w.id, w); seen.set(w.id, w); }
  }
  for (const [at, what, ids] of acts) for (const id of ids.split(' ')) {
    const w = seen.get(id), since = came.get(id);
    assert.ok(!traits(w).float && w.role !== 'dialog' || what === 'hide', `${id} is no window to work in`);
    if (what === 'place') {
      const moment = times.some(t => at >= t && at - t < 3000), back = since.alone && at - since.at <= 62_000;
      assert.ok(moment || back, `${id} was moved at ${at} for no reason`);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  if (recording.expect) assert.deepEqual({ acts, unsure, places }, recording.expect);
});
