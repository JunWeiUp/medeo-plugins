import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { traits } from '../src/quirks.ts';

const win = (application_id, title = '', class_name = '') => ({ application: 'x', application_id, title, class_name });

test('the list is a plain file: every entry names its apps, does something, and says where that is known from', async () => {
  const { version, quirks } = JSON.parse(await readFile(new URL('../src/quirks.json', import.meta.url), 'utf8')), known = ['apps', 'float', 'main', 'exact', 'again', 'loose', 'leave', 'why'];
  assert.equal(version, 1);
  for (const q of quirks) {
    assert.ok(q.apps.length && q.why, JSON.stringify(q));
    assert.deepEqual(Object.keys(q).filter(k => !known.includes(k)), []);
    assert.ok(Object.keys(q).length > 2);
  }
});

test('a small window over everything else is no window of its browser, whatever language it is in', () => {
  for (const [app, title] of [['com.google.Chrome', 'Picture in Picture'], ['chrome-1a2b3c4d', 'Picture in picture'], ['com.google.Chrome', '画中画'], ['org.mozilla.firefox', 'Picture-in-Picture'], ['firefox-1a2b3c4d', '子母畫面']]) assert.ok(traits(win(app, title)).float, title);
  assert.ok(!traits(win('com.google.Chrome', 'Picture in picture – Wikipedia')).float);
  assert.ok(!traits(win('com.example.app', '画中画')).float, 'only where it is known to be one');
});

test('of Office on Windows only the windows with a document count, not its panels or the picture it starts with', () => {
  assert.deepEqual([win('excel-1a2b3c4d', 'a', 'XLMAIN'), win('excel-1a2b3c4d', '', 'MsoSplash'), win('winword-1a2b3c4d', '', 'MsoCommandBar'), win('winword-1a2b3c4d', 'b', 'OpusApp')].map(w => !!traits(w).float), [false, true, true, false]);
  assert.ok(!traits(win('excel-1a2b3c4d', 'a')).float, 'an older Medeo does not tell the class');
  assert.ok(!traits(win('com.microsoft.Excel', 'a')).float);
});

test('programs that run for many apps need the exact title; windows of the system stay where they are', () => {
  assert.ok(traits(win('javaw-1a2b3c4d')).exact && traits(win('mmc-1a2b3c4d')).exact && !traits(win('com.apple.Notes')).exact);
  assert.ok(traits(win('taskmgr-1a2b3c4d')).leave && !traits(win('notepad-1a2b3c4d')).leave);
  assert.ok(traits(win('com.googlecode.iterm2')).loose > 12);
});
