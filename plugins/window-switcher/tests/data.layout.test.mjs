// Where groups go as long as nobody has said so, and what the user does to that (src/data/layout.ts, B28, WF-6, figure 13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SMALLEST, alike, behind, dividers, drag, shareOf, sideOf, suggest, swap, take } from '../src/data/layout.ts';

const one = [{ key: 'lap', width: 1512, height: 920, primary: true }], two = [one[0], { key: 'big', width: 2560, height: 1400, primary: false }], three = [...two, { key: 'side', width: 1920, height: 1050, primary: false }];
const box = (id, priority = 'side') => ({ id, priority }), WRITING = [box('ai'), box('write', 'main'), box('look')], at = (display, ...area) => ({ display, area });
const short = regions => Object.fromEntries(Object.entries(regions).map(([id, r]) => [id, [r.display, ...r.area.map(n => Math.round(n * 100))].join(' ')]));

test('one display: the main group has two thirds, the next one the rest, the others are behind the main one (WF-6)', () => {
  const s = suggest(WRITING, one); assert.deepEqual(short(s), { ai: 'lap 67 0 33 100', write: 'lap 0 0 67 100', look: 'lap 0 0 67 100' }); assert.deepEqual([behind(WRITING, s), sideOf(s.write.area), shareOf(s.write.area), sideOf(s.ai.area), shareOf(s.ai.area)], [{ look: 'write' }, 'left', '2/3', 'right', '1/3']);
  assert.deepEqual(short(suggest(WRITING, [{ ...one[0], width: 2560, height: 1400 }])), { ai: 'lap 0 0 25 100', write: 'lap 25 0 50 100', look: 'lap 75 0 25 100' }, 'a wide one has room on both sides'); assert.deepEqual(short(suggest(WRITING, [{ ...one[0], width: 900, height: 1500 }])), { ai: 'lap 0 67 100 33', write: 'lap 0 0 100 67', look: 'lap 0 0 100 67' }, 'one that stands upright is divided from top to bottom');
  assert.deepEqual(short(suggest([box('a', 'stack')], one)), { a: 'lap 0 0 100 100' }); assert.deepEqual(suggest([], one), {});
});
test('several displays: the main group has the largest for itself, the others share the rest from left to right (figure 2-1)', () => {
  assert.deepEqual(short(suggest(WRITING, two)), { write: 'big 0 0 100 100', ai: 'lap 0 0 50 100', look: 'lap 50 0 50 100' }); assert.deepEqual(short(suggest(WRITING, three)), { write: 'big 0 0 100 100', ai: 'lap 0 0 100 100', look: 'side 0 0 100 100' });
  assert.equal(suggest([...WRITING, box('chat', 'stack')], two).chat.display, 'big', 'what may lie behind lies behind the main one');
});
test('the line between two is moved, and those behind go along; nothing becomes too small', () => {
  const s = suggest(WRITING, one), [line] = dividers(s); assert.deepEqual([dividers(s).length, line.across, Math.round(line.at * 100), line.from, line.to], [1, false, 67, 0, 1]);
  assert.deepEqual(short(drag(s, line, 0.5)), { ai: 'lap 50 0 50 100', write: 'lap 0 0 50 100', look: 'lap 0 0 50 100' }); assert.equal(Math.round(drag(s, line, 0.99).ai.area[2] * 100), SMALLEST * 100); assert.equal(Math.round(drag(s, line, -1).write.area[2] * 100), SMALLEST * 100);
  // Two above each other beside a third: one line between them, and one that all three touch.
  const t = { a: at('lap', 0, 0, 0.4, 0.5), b: at('lap', 0, 0.5, 0.4, 0.5), c: at('lap', 0.4, 0, 0.6, 1) }, lines = dividers(t); assert.deepEqual(lines.map(l => [l.across, l.at, l.from, l.to]), [[false, 0.4, 0, 1], [true, 0.5, 0, 0.4]]); assert.deepEqual(short(drag(t, lines[0], 0.6)), { a: 'lap 0 0 60 50', b: 'lap 0 50 60 50', c: 'lap 60 0 40 100' });
});
test('a little room between windows is a line as well, and it stays', () => {
  const s = { a: at('lap', 0.01, 0, 0.32, 1), b: at('lap', 0.338, 0, 0.65, 1) }, [line] = dividers(s); assert.ok(line.at > 0.33 && line.at < 0.338); const next = drag(s, line, line.at + 0.1); assert.deepEqual([next.a.area[2], next.b.area[0]].map(n => n.toFixed(3)), ['0.420', '0.438']); assert.equal((next.b.area[0] + next.b.area[2]).toFixed(3), '0.988', 'the other side stays where it is');
  assert.deepEqual(dividers({ a: at('lap', 0, 0, 0.3, 1), b: at('lap', 0.5, 0, 0.5, 1) }), [], 'far apart there is none');
});
test('dropped on another they change places, each with those behind it; one that lies behind goes behind the other', () => {
  const s = suggest(WRITING, one); assert.deepEqual(short(swap(WRITING, s, 'ai', 'write')), { ai: 'lap 0 0 67 100', write: 'lap 67 0 33 100', look: 'lap 67 0 33 100' }); assert.deepEqual(short(swap(WRITING, s, 'look', 'ai')), { ai: 'lap 67 0 33 100', write: 'lap 0 0 67 100', look: 'lap 67 0 33 100' }); assert.equal(swap(WRITING, s, 'ai', 'ai'), s);
});
test('the layout of another computer as a start: as many displays one to one, fewer here as suggested, more here with the main one on the largest (add. 13.2)', () => {
  const other = three.map(s => ({ ...s, key: `o-${s.key}` })), theirs = { ai: at('o-lap', 0, 0, 1, 1), write: at('o-big', 0, 0, 1, 1), look: at('o-side', 0, 0, 0.5, 1) };
  assert.deepEqual(short(take(WRITING, theirs, other, three)), { ai: 'lap 0 0 100 100', write: 'big 0 0 100 100', look: 'side 0 0 50 100' }); assert.ok(alike(take(WRITING, theirs, other, one), suggest(WRITING, one), WRITING));
  const single = { ai: at('o-lap', 0.6, 0, 0.4, 1), write: at('o-lap', 0, 0, 0.6, 1) }; assert.deepEqual(short(take(WRITING, single, [other[0]], two)), { ai: 'big 60 0 40 100', write: 'big 0 0 60 100', look: 'big 0 0 60 100' });
});
