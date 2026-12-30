import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as marks from '../src/recognize.ts';

const APP = 'com.google.chrome';
const mark = (id, title, more = {}) => ({ id, win: `old-${id}`, app: APP, doc: '', title: title && `#${title}`, only: false, open: true, seen: 1000, ...more });
const win = (id, title, more = {}) => ({ id, app: APP, doc: '', title: title && `#${title}`, standard: true, ...more });
const pairs = (known, windows, how = 'back') => Object.fromEntries(marks.match(known, windows.map(w => ({ how, ...w }))));

test('the same id in the same run is the same window; an id given out again to another app is not', () => {
  assert.deepEqual(pairs([mark('1', 'A', { win: 'w1' }), mark('2', 'A')], [win('w1', 'something else')]), { w1: '1' });
  assert.deepEqual(pairs([mark('1', 'A', { win: 'w1', app: 'other' })], [win('w1', 'A')]), {});
});

test('the same document, or the same title, where both are there exactly once', () => {
  assert.deepEqual(pairs([mark('1', 'a.txt', { doc: 'D1' }), mark('2', 'b.txt', { doc: 'D2' })], [win('x', 'b.txt (edited)', { doc: 'D2' }), win('y', 'other', { doc: 'D1' })]), { x: '2', y: '1' });
  assert.deepEqual(pairs([mark('1', 'Docs'), mark('2', 'Mail')], [win('x', 'Mail'), win('y', 'Docs'), win('z', 'News')]), { x: '2', y: '1' });
});

test('two windows with one title never change places: none is recognized', () => {
  assert.deepEqual(pairs([mark('1', 'New Tab'), mark('2', 'New Tab')], [win('x', 'New Tab'), win('y', 'New Tab')]), {});
  assert.deepEqual(pairs([mark('1', 'New Tab')], [win('x', 'New Tab'), win('y', 'New Tab')]), {}, 'nor where there was one before');
  assert.deepEqual(pairs([mark('1', 'New Tab'), mark('2', 'New Tab')], [win('x', 'New Tab')]), {}, 'nor where there is one now');
  assert.deepEqual(pairs([mark('1', 'a', { doc: 'D' }), mark('2', 'b', { doc: 'D' })], [win('x', 'a', { doc: 'D' })]), { x: '1' }, 'the title tells two views of one document apart');
});

test('the same name of two documents is two windows', () => {
  assert.deepEqual(pairs([mark('1', 'README.md', { doc: 'D1' })], [win('x', 'README.md', { doc: 'D2' }), win('y', 'z')]), {});
});

test('the only window of an app before is its only window now', () => {
  assert.deepEqual(pairs([mark('1', 'Monday', { only: true })], [win('x', 'Tuesday')]), { x: '1' });
  assert.deepEqual(pairs([mark('1', 'Monday')], [win('x', 'Tuesday')]), {}, 'it had others before');
  assert.deepEqual(pairs([mark('1', 'Monday', { only: true })], [win('x', 'Tuesday'), win('y', 'Wednesday')]), {});
  assert.deepEqual(pairs([mark('1', 'Monday', { only: true })], [win('x', 'Tuesday'), win('d', 'Save?', { standard: false })]), { x: '1' }, 'a dialog is no window of its own');
});

test('windows that come one after the other are counted with those that are known already', () => {
  const known = [mark('1', 'Monday', { only: true }), mark('2', 'x', { app: 'other' })];
  assert.deepEqual(Object.fromEntries(marks.match(known, [{ ...win('y', 'Tuesday'), how: 'back' }], { standard: new Map([[APP, 2]]) })), {}, 'the app has another window');
  assert.deepEqual(Object.fromEntries(marks.match(known, [{ ...win('y', 'Monday'), how: 'back' }], { taken: new Set(['1']) })), {}, 'the mark is of a window that is there');
});

test('a window opened while the app runs is only known by its document', () => {
  const known = [mark('1', 'New Tab', { open: false }), mark('2', 'a.txt', { open: false, doc: 'D' })];
  assert.deepEqual(pairs(known, [win('x', 'New Tab'), win('y', 'a.txt', { doc: 'D' })], 'new'), { y: '2' });
});

test('one closed long ago does not stand in the way of the one that was open', () => {
  assert.deepEqual(pairs([mark('1', 'Docs', { open: false }), mark('2', 'Docs')], [win('x', 'Docs'), win('y', 'q')]), { x: '2' });
  assert.deepEqual(pairs([mark('1', 'Docs', { open: false }), mark('2', '')], [win('x', 'Docs')]), {}, 'nor is it taken for one that had nothing to tell it by');
  assert.deepEqual(pairs([mark('1', 'Docs', { open: false })], [win('x', 'Docs')]), { x: '1' });
});

test('of many windows with random titles not one is taken for another', () => {
  let seed = 7;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let right = 0;
  for (let round = 0; round < 400; round++) {
    const titles = ['Docs', 'Mail', 'New Tab', 'News', ''], count = 1 + random(5);
    const before = Array.from({ length: count }, (_, i) => ({ who: i, title: titles[random(5)], doc: random(4) ? '' : `D${random(3)}` }));
    const known = before.map(b => mark(String(b.who), b.title, { doc: b.doc, only: count === 1 }));
    const now = before.filter(() => random(6)).map(b => ({ ...b })).sort(() => random(3) - 1);
    const found = marks.match(known, now.map((b, i) => win(`w${i}`, b.title, { doc: b.doc, how: 'back' })));
    for (const [id, to] of found) {
      const is = now[Number(id.slice(1))], twin = b => b.title === is.title && b.doc === is.doc;
      assert.ok(String(is.who) === to, `${JSON.stringify(before)} → ${JSON.stringify(now)}: ${id} was taken for ${to}`);
      assert.ok(before.filter(twin).length === 1); right++;
    }
  }
  assert.ok(right > 200, String(right));
});

test('what stays of a title: without the app, counters and the sign for unsaved changes', () => {
  const of = (title, ...names) => marks.stem(title, names);
  assert.equal(of('(3) Inbox - Gmail - Google Chrome', 'Google Chrome'), of('Inbox - Gmail - Google Chrome', 'Google Chrome'));
  assert.equal(of('● worker.ts - medeo - Visual Studio Code', 'Code', 'Visual Studio Code'), of('worker.ts - medeo', 'Code'));
  assert.equal(of('Notes', 'Notes'), 'notes', 'a title that is only the app is still something');
  assert.equal(of('', 'Notes'), '');
  assert.notEqual(of('Report 2025'), of('Report 2026'));
});

test('eight parts that each fit into one value; the oldest go, and there is no title in them', () => {
  const now = 100 * 86400_000, big = Array.from({ length: 400 }, (_, i) => mark(`${i}-${'x'.repeat(30)}`, 'Secret', { title: 'f'.repeat(16), doc: 'd'.repeat(32), app: 'a'.repeat(160), seen: now - i * 1000, before: { x: 1, y: 2, width: 3, height: 4 }, at: { x: 1, y: 2, width: 3, height: 4 }, pin: 'c'.repeat(36) }));
  const kept = marks.prune(big, now), parts = marks.split(kept, 'salt');
  assert.deepEqual([kept.length, parts.length], [marks.MAX_MARKS, 8]);
  for (const part of parts) assert.ok(JSON.stringify(part).length < 64 * 1024, String(JSON.stringify(part).length));
  assert.ok(kept.some(m => m.id.startsWith('0-')) && !kept.some(m => m.id.startsWith('399-')));
  const read = parts.map(p => marks.parse(JSON.parse(JSON.stringify(p))));
  assert.deepEqual(marks.join(read).marks.map(m => m.id).sort(), kept.map(m => m.id).sort());
  assert.equal(marks.join(read).salt, 'salt');
  assert.equal(marks.prune([mark('1', 'x', { seen: now - 31 * 86400_000 }), mark('2', 'x', { seen: now - 29 * 86400_000 })], now).length, 1, 'thirty days');
  assert.equal(marks.parse({ version: 2 }), undefined);
  assert.deepEqual(marks.parse({ version: 2, salt: 's', windows: [null, { id: 'a' }, mark('b', 'x')] }).windows.map(m => m.id), ['b']);
});
