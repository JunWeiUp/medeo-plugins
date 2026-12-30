import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIZE, cardHeight, covers, displayAt, grouped, keepOrder, place, placeBeside, rowsOf, sections, single, wrap } from '../src/model.ts';
import { search } from '../src/search.ts';

const win = (id, app, title, more = {}) => ({
  id, title, application: app, application_id: `id.${app}`, application_path: `/Applications/${app}.app`, bundle_id: `id.${app}`,
  frame: { x: 0, y: 0, width: 800, height: 600 }, display_id: '1', minimized: false, fullscreen: false, hidden: false, focused: false, ...more,
});
const screen = (id, x, width = 1000, height = 800) => ({ id, uuid: id, name: id, primary: id === '1', scale: 2, frame: { x, y: 0, width, height }, visible_frame: { x, y: 30, width, height: height - 30 } });
// The main display in the middle, one on each side.
const SCREENS = [screen('1', 0), screen('2', 1000), screen('3', -2560, 2560, 1440)];

test('a row says what is unusual about its window, and only that', () => {
  const rows = rowsOf([
    win('a', 'Chrome', 'Docs', { focused: true }), win('b', 'Chrome', ''), win('c', 'Notes', 'x', { minimized: true, hidden: true }),
    win('d', 'Mail', 'y', { hidden: true }), win('e', 'Code', 'z', { display_id: '3' }), win('f', 'Code', 'q', { display_id: '2' }), win('g', 'Code', 'r', { display_id: '' }),
  ], SCREENS, '1');
  assert.deepEqual(rows.map(r => [r.title, r.state, r.screen, r.current]), [
    ['Docs', '', 0, true], ['Chrome', '', 0, false], ['x', 'minimized', 0, false], ['y', 'hidden', 0, false],
    ['z', '', 1, false], ['q', '', 3, false], ['r', '', 0, false],
  ], 'displays count from the left; a window without a title goes by its app');
  assert.ok(rowsOf([win('e', 'Code', 'z', { display_id: '9' })], [SCREENS[0]], '1').every(r => r.screen === 0), 'one display needs no number');
});

test('the pointer is on exactly one display, also where two of them meet', () => {
  const at = (x, y) => displayAt(SCREENS, { x, y })?.id;
  assert.deepEqual([at(500, 400), at(999.9, 0), at(1000, 0), at(1999, 799), at(-0.1, 10), at(0, 10), at(-2560, 1439)], ['1', '1', '2', '2', '3', '1', '3']);
  // Below the shorter displays there is nothing: the nearest one counts.
  assert.deepEqual([at(500, 801), at(1500, 5000), at(2000, 100)], ['1', '2', '2']);
  assert.equal(displayAt([], { x: 0, y: 0 }), undefined);
});

test('windows of one app stand together, most recent app first', () => {
  const rows = rowsOf([win('a', 'Chrome', '1'), win('b', 'Code', '2'), win('c', 'Chrome', '3')], [SCREENS[0]], '1');
  assert.deepEqual(grouped(rows).map(g => g.map(r => r.id)), [['a', 'c'], ['b']]);
});

test('containers come first, by number and also when empty; a row whose container is gone is not lost', () => {
  const boxes = [1, 4].map(slot => ({ id: `c${slot}`, slot, name: `n${slot}`, key: '', blocked: false, rules: [] }));
  const of = { a: 'c4', d: 'gone' };
  const rows = rowsOf([win('a', 'Chrome', '1'), win('b', 'Code', '2'), win('c', 'Chrome', '3'), win('d', 'Code', '4')], [SCREENS[0]], '1', w => of[w.id]);
  const drawn = sections(rows, boxes);
  assert.deepEqual(drawn.map(s => [s.box?.slot, s.rows.map(r => r.id)]), [[1, []], [4, ['a']], [undefined, ['b', 'd']], [undefined, ['c']]]);
  assert.deepEqual(drawn.map(single), [false, true, false, false]);
  assert.equal(cardHeight('edge', rows, boxes), SIZE.pad * 2 + 4 * SIZE.row + SIZE.head + 3 * SIZE.gap, 'a container with one window has no heading of its own');
  const two = rows.map(r => r.id === 'c' ? { ...r, box: 'c4' } : r);
  assert.equal(cardHeight('edge', two, boxes), SIZE.pad * 2 + 4 * SIZE.row + 2 * SIZE.head + 2 * SIZE.gap);
});

test('a list on screen keeps its order; closed windows go, new ones come last', () => {
  const now = [win('new', 'Mail', 'n'), win('c', 'Code', '3'), win('a', 'Code', '1')];
  assert.deepEqual(keepOrder(['a', 'b', 'c'], now).map(w => w.id), ['a', 'c', 'new']);
  assert.deepEqual([wrap(-1, 3), wrap(3, 3), wrap(4, 3), wrap(1, 0)], [2, 0, 1, 0]);
});

test('the side panel hangs on the edge, in the middle, and always under the pointer', () => {
  const area = SCREENS[2].visible_frame, height = 400;
  const at = (side, y) => place('edge', side, height, area, y);
  const middle = at('left', 700);
  assert.equal(middle.x, -2560);
  assert.equal(middle.y + SIZE.shadow, Math.round(area.y + (area.height - height) / 2));
  assert.equal(at('right', 700).x + at('right', 700).width, 0);
  for (const side of ['left', 'right']) for (const y of [31, 45, 200, 500, 720, 900, 1300, 1420, 1439]) {
    const f = at(side, y), x = side === 'left' ? -2560 : -0.5;
    assert.ok(covers(f, { x, y }), `${side} ${y}: ${JSON.stringify(f)}`);
    assert.ok(f.y >= area.y && f.y + f.height <= area.y + area.height, `${side} ${y} stays on the display`);
  }
  const tall = place('edge', 'left', 5000, area, 100);
  assert.deepEqual([tall.y, tall.height], [area.y, area.height], 'a long list scrolls inside the display');
});

test('beside a window the panel is at its right edge, and never off the display', () => {
  const area = { x: 0, y: 30, width: 1500, height: 900 }, width = SIZE.inset + SIZE.edge + SIZE.shadow;
  const at = (x, y, w, h = 600, height = 300) => placeBeside({ x, y, width: w, height: h }, height, area);
  assert.deepEqual(at(100, 200, 900), { side: 'left', bounds: { x: 1000, y: 200 - SIZE.shadow, width, height: 300 + SIZE.shadow * 2 } });
  assert.deepEqual([at(100, 200, 1300).side, at(100, 200, 1300).bounds.x], ['right', 1400 - width], 'no room beside it: over it');
  assert.equal(at(0, 30, 1500).bounds.x, 1500 - width, 'a window as large as the display');
  assert.equal(at(700, 200, 1200).bounds.x, 1500 - width, 'a window half off the display');
  assert.equal(at(-900, 200, 800).bounds.x, 0, 'a window off to the left');
  for (const [y, height] of [[0, 300], [30, 300], [900, 300], [200, 5000]]) {
    const { bounds: f } = at(100, y, 900, 600, height);
    assert.ok(f.y >= area.y && f.y + f.height <= area.y + area.height, `${y} ${height}: ${JSON.stringify(f)}`);
  }
});

test('a centred list fits its rows and any display', () => {
  const rows = rowsOf(Array.from({ length: 30 }, (_, i) => win(String(i), 'Code', String(i))), [SCREENS[0]], '1');
  assert.equal(cardHeight('switch', rows), SIZE.pad * 2 + 14 * SIZE.tall);
  assert.equal(cardHeight('edge', rows), SIZE.pad * 2 + 30 * SIZE.row);
  assert.equal(cardHeight('edge', rows, [], [], true), SIZE.find + SIZE.pad * 2 + 30 * SIZE.row);
  assert.equal(cardHeight('edge', rows.slice(0, 3), [], [{ id: 't' }], true, true, true), SIZE.find + SIZE.pad * 2 + 3 * SIZE.row, 'what is found: neither headings nor workspaces');
  assert.equal(cardHeight('switch', []), SIZE.message);
  const f = place('switch', 'left', cardHeight('switch', rows.slice(0, 5)), SCREENS[0].visible_frame);
  assert.equal(f.x + f.width / 2, 500);
  const small = place('list', 'left', 900, { x: 0, y: 30, width: 400, height: 300 });
  assert.ok(small.width === 400 && small.y >= 30 && small.y + small.height <= 330, JSON.stringify(small));
});

test('search: every word counts, the better match first, then the more recent', () => {
  const windows = [
    win('1', 'Google Chrome', 'Release notes – medeo'), win('2', 'Visual Studio Code', 'worker.ts — medeo-plugins'),
    win('3', '微信', '产品群'), win('4', 'Notes', 'Chrome extensions'), win('5', 'Terminal', 'zsh'), win('6', 'Terminal', 'npm run chrome'),
  ];
  const found = query => search(windows, query).map(w => w.id);
  assert.deepEqual(found('terminal'), ['5', '6']);
  assert.deepEqual(found('vsc'), ['2'], 'initials');
  assert.deepEqual(found('chrome'), ['4', '1', '6'], 'start of a title, then words, app name before title');
  assert.deepEqual(found('chrome rel'), ['1']);
  assert.deepEqual(found('产品'), ['3']);
  assert.deepEqual(found('微'), ['3']);
  assert.deepEqual(found('nothing here'), []);
  assert.deepEqual(found('  ').length, 6);
  assert.deepEqual(found('TÉRMINAL zsh'), ['5'], 'case and accents do not matter');
});
