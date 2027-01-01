// "Save as Workspace": which windows go together, what a group is called and what it takes (B18, WF-3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { book } from '../src/data/catalog.ts';
import { snapshot, usage } from '../src/data/snapshot.ts';
import { SCREEN, win } from './fake.mjs';

const known = book(), W = (id, app, x, width, y = 40, height = 940, more = {}) => win(id, app, id, { frame: { x, y, width, height }, ...more });
const shot = (windows, screens = [SCREEN('1')], locale = 'zh-CN') => snapshot(windows, { screens, book: known, locale });
const said = drafts => drafts.map(d => [d.name, d.side, d.windows.map(w => w.id).join()]);
/** WF-3: two AIs above each other at the left, the editor over the notes in the middle, the browser at the right. */
const WF3 = [W('vs', 'VS Code', 450, 600, 40, 940, { focused: true }), W('gpt', 'ChatGPT', 0, 450, 40, 460), W('cl', 'Claude', 0, 450, 500, 480), W('ob', 'Obsidian', 460, 580, 50, 900), W('ch1', 'Google Chrome', 1050, 450), W('ch2', 'Google Chrome', 1050, 450)];

test('three areas, three groups: next to each other they are apart, above each other or behind they are together (SM13, WF-3)', () => {
  const drafts = shot(WF3);
  assert.deepEqual(said(drafts), [['问 AI', 'left', 'gpt,cl'], ['写', 'middle', 'vs,ob'], ['查', 'right', 'ch1,ch2']]);
  assert.deepEqual(drafts.map(d => d.rules), [[{ app: 'chatgpt' }, { app: 'claude' }], [{ app: 'vscode' }, { app: 'obsidian' }], [{ category: 'browse' }]], 'browsers as a kind, others by themselves');
  assert.deepEqual([drafts.map(d => d.priority), drafts.every(d => !d.own.size)], [['side', 'main', 'side'], true]);
  assert.deepEqual(drafts[0].region.area.map(n => Math.round(n * 100)), [0, 0, 30, 100]);
  assert.deepEqual([...drafts[0].parts], [['gpt', [0, 0, 100, 48.94]], ['cl', [0, 48.94, 100, 51.06]]], 'each keeps its half');
  assert.deepEqual([...drafts[2].parts], []);
});
test('one large window with a narrow one in front of it are two groups', () => { assert.deepEqual(said(shot([W('gpt', 'ChatGPT', 1000, 500), W('vs', 'VS Code', 0, 1500)])), [['写', 'all', 'vs'], ['问 AI', 'right', 'gpt']]); });
test('everything in the same place, as on a small display: by what it is for (add. 14.1); of one kind it stays one', () => {
  const drafts = shot(['VS Code', 'Google Chrome', 'ChatGPT', 'Obsidian', 'Notey'].map((app, i) => W(`w${i}`, app, 0, 1500)));
  assert.deepEqual(said(drafts), [['写', 'all', 'w0,w3'], ['查', 'all', 'w1'], ['问 AI', 'all', 'w2'], ['Notey', 'all', 'w4']]);
  assert.deepEqual(said(shot([W('a', 'VS Code', 0, 1500), W('b', 'Obsidian', 0, 1500)])), [['写', 'all', 'a,b']]);
  assert.deepEqual(said(shot([W('a', '微信', 200, 700)])), [['聊', 'all', 'a']].map(d => [d[0], 'left', d[2]]), 'a single one can be saved as well');
});
test('an app with windows in two groups: its rule is where most of them are, the other windows are named one by one', () => {
  const drafts = shot([W('c1', 'Google Chrome', 0, 500), W('v', 'VS Code', 500, 500), W('c2', 'Google Chrome', 1000, 500), W('c3', 'Google Chrome', 1000, 500)]);
  assert.deepEqual(drafts.map(d => [d.name, d.rules, [...d.own]]), [['查', [], ['c1']], ['写', [{ app: 'vscode' }], []], ['Chrome', [{ app: 'chrome' }], []]]);
});
test('several displays: which one is said, and on each what is next to each other', () => {
  const screens = [SCREEN('1'), SCREEN('2', 1500, 2560, 1440), SCREEN('3', 4060)], drafts = shot([W('v', 'VS Code', 1500, 2560, 40, 1400), W('g', 'ChatGPT', 0, 750), W('w', '微信', 750, 750), W('c', 'Google Chrome', 4060, 1500)], screens);
  assert.deepEqual(drafts.map(d => [d.name, d.display, d.side, d.region.display]), [['问 AI', 'left', 'left', 'u1'], ['聊', 'left', 'right', 'u1'], ['写', 'middle', 'all', 'u2'], ['查', 'right', 'all', 'u3']]);
});
test('no kind is known, or none is a main one: it is called after its app, and the one in use is the main one', () => {
  const drafts = shot([W('w', '微信', 0, 700, 40, 940, { focused: true }), W('x', 'Foo', 700, 800)]);
  assert.deepEqual(drafts.map(d => [d.name, d.priority, d.rules[0].app.slice(0, 2)]), [['聊', 'main', 'we'], ['Foo', 'side', 'x-']]);
  assert.deepEqual(shot([W('a', 'Google Chrome', 0, 700), W('b', 'Safari', 800, 700)]).map(d => d.name), ['查', 'Safari 浏览器']);
});
test('no more groups than a workspace has room for, and no window gets lost', () => {
  const screens = Array.from({ length: 14 }, (_, i) => SCREEN(String(i), i * 1500)), drafts = shot(screens.map((_, i) => W(`w${i}`, 'VS Code', i * 1500, 1500)), screens);
  assert.deepEqual([drafts.length, drafts.flatMap(d => d.windows).length], [12, 14]);
});
test('three side-by-side columns stay three columns on portrait displays too, while stacked full-width rows split vertically', () => {
  const arranged = (width, height) => [
    W('vs1', 'VS Code', Math.round(width * 0.30), Math.round(width * 0.40), 40, height - 40, { focused: true }),
    W('gpt', 'ChatGPT', 0, Math.round(width * 0.30), 40, Math.round((height - 40) * 0.49)),
    W('cl', 'Claude', 0, Math.round(width * 0.30), 40 + Math.round((height - 40) * 0.50), Math.round((height - 40) * 0.50)),
    W('ob', 'Obsidian', Math.round(width * 0.31), Math.round(width * 0.38), 50, height - 80),
    W('ch1', 'Google Chrome', Math.round(width * 0.70), Math.round(width * 0.30), 40, height - 40),
    W('ch2', 'Google Chrome', Math.round(width * 0.70), Math.round(width * 0.30), 40, height - 40),
  ];
  for (const [w, h] of [[1440, 900], [1080, 1920], [1280, 2377]]) {
    const drafts = shot(arranged(w, h), [SCREEN('1', 0, w, h)]);
    assert.deepEqual(said(drafts), [['问 AI', 'left', 'gpt,cl'], ['写', 'middle', 'vs1,ob'], ['查', 'right', 'ch1,ch2']], `${w}x${h}`);
  }
  const stacked = [W('a', 'ChatGPT', 0, 1080, 40, 600), W('b', 'VS Code', 0, 1080, 660, 600, { focused: true }), W('c', 'Google Chrome', 0, 1080, 1280, 600)];
  assert.deepEqual(said(shot(stacked, [SCREEN('1', 0, 1080, 1920)])), [['问 AI', 'top', 'a'], ['写', 'middle', 'b'], ['查', 'bottom', 'c']]);
});
test('hardly used is what came a short while ago and was in front for a moment only; what was there at the start is not', () => {
  let clock = 0; const use = usage(() => clock), windows = (...ids) => ids.map((id, i) => ({ id, focused: i === 0 }));
  use.look(windows('a', 'b')); clock = 5 * 60_000; use.look(windows('t', 'a', 'b')); clock += 20_000; use.look(windows('a', 't', 'b'));
  assert.deepEqual(['a', 'b', 't'].map(id => use.brief(id, 600_000, 60_000)), [false, false, true]);
  use.look(windows('t', 'a', 'b')); clock += 50_000; assert.equal(use.brief('t', 600_000, 60_000), false, 'it is in front now, and that counts');
  use.look(windows('n', 't')); clock += 11 * 60_000; use.look(windows('t', 'n')); assert.equal(use.brief('n', 600_000, 60_000), false);
});
