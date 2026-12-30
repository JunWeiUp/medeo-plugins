import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../src/search.ts';
import { NONE, parse, recall, remember } from '../src/choices.ts';

const win = (id, app, title, appId = `id.${app}`) => ({ id, title, application: app, application_id: appId });

test('initials come first: vsc is VS Code, whatever has these letters in its title', () => {
  const windows = [win('1', 'Google Chrome', 'vsc shortcuts – Search'), win('2', 'Notes', 'vscode notes'), win('3', 'Code', 'worker.ts', 'com.microsoft.VSCode'), win('4', 'Terminal', 'vsc')];
  const found = query => search(windows, query).map(w => w.id);
  assert.equal(found('vsc')[0], '3', 'also where the system calls it just Code');
  assert.equal(found('vs')[0], '3');
  assert.equal(found('gc')[0], '1');
  assert.equal(found('vscode shortcuts').length, 0, 'every word counts');
  assert.equal(search([windows[1], win('5', 'Visual Studio Code', 'x', 'code-1a2b3c4d')], 'VSC')[0].id, '5');
});

test('an app is found by the name it has on the other system or in the other language', () => {
  const windows = [win('1', 'Notes', 'x'), win('2', 'WeChat', '产品群', 'com.tencent.xinWeChat')];
  for (const query of ['微信', 'wechat', 'weixin']) assert.deepEqual(search(windows, query).map(w => w.id), ['2'], query);
});

test('a letter counts where it begins a word, also when it is in an earlier word already', () => {
  const windows = [win('1', 'Alpha', 'the beta of it'), win('2', 'Beta Test', 'one'), win('3', 'Gamma', 'about beta')];
  const found = query => search(windows, query).map(w => w.id);
  assert.deepEqual(found('beta t'), ['2', '1', '3']);
  // The same in a title; and inside words only, it still counts for less.
  assert.deepEqual(search([win('a', 'X', 'better letters'), win('b', 'X', 'letters tea')], 't').map(w => w.id), ['b', 'a']);
  assert.deepEqual(search([win('a', 'X', 'aaa'), win('b', 'X', 'b a')], 'aa').map(w => w.id), ['a'], 'found over itself as well, and it ends');
});

test('the same letters again lead where they led the last time', () => {
  const windows = [win('a', 'Chrome', 'Docs one'), win('b', 'Chrome', 'Docs two'), win('c', 'Notes', 'Docs')];
  const print = title => `#${title}`, found = list => search(list, 'docs');
  let all = remember(NONE, 'Docs ', 'id.Chrome', print('Docs two'));
  // In this run the window itself is known.
  assert.equal(recall(all, 'docs', found(windows), print, 'a'), 'a');
  // After a restart windows have other ids: by the title it had, then by the app.
  assert.equal(recall(all, 'DOCS', found(windows), print), 'b');
  assert.equal(recall(all, 'docs', found([windows[2], win('x', 'Chrome', 'Docs three')]), print), 'x');
  assert.equal(recall(all, 'docs', found([windows[2]]), print), undefined, 'its app is gone');
  assert.equal(recall(all, 'doc', found(windows), print), undefined, 'only the same letters');
  all = remember(all, 'docs', 'id.Notes', print('Docs'));
  assert.equal(recall(all, 'docs', found(windows), print), 'c', 'the last word counts');
  assert.equal(all.choices.length, 1);
});

test('a choice survives an update that moves the program to another folder', () => {
  const all = remember(NONE, 'sl', 'slack-1a2b3c4d', '#x');
  assert.equal(recall(all, 'sl', [win('n', 'Slack', 'general', 'slack-ffffffff')], () => '#y'), 'n');
});

test('what is remembered stays small, and has no title in it', () => {
  let all = { ...NONE, salt: 's' };
  for (let i = 0; i < 400; i++) all = remember(all, `${i} ${'词'.repeat(200)}`, 'x'.repeat(160), 'f'.repeat(16));
  assert.ok(new TextEncoder().encode(JSON.stringify(all)).length < 60_000, 'one value may have 64 KB');
  assert.ok(all.choices[0].text.startsWith('399'), 'the oldest go');
  assert.deepEqual(parse(JSON.parse(JSON.stringify(all))), all);
  assert.equal(parse({ version: 2, choices: 1 }), undefined);
  assert.deepEqual(parse({ version: 2, salt: 's', choices: [null, { text: 'a' }, { text: 'a', app: 'b', print: 'c' }] }), { version: 2, salt: 's', choices: [{ text: 'a', app: 'b', print: 'c' }] });
});
