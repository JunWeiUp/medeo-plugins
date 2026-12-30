import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as targets from '../src/targets.ts';
import * as ws from '../src/workspaces.ts';
import { first } from '../src/containers.ts';

const file = (id, name = `${id}.txt`, kind = 'file') => ({ id, kind, name });

test('an address as it is typed, or nothing where Medeo would not open it', () => {
  assert.equal(targets.address(' https://example.com/a?b=c '), 'https://example.com/a?b=c');
  assert.equal(targets.address('example.com/doc'), 'https://example.com/doc');
  assert.equal(targets.address('localhost:5173'), 'https://localhost:5173/');
  assert.equal(targets.address('obsidian://open?vault=Notes&file=Plan'), 'obsidian://open?vault=Notes&file=Plan');
  assert.ok(targets.address('vscode://file/Users/me/x.ts') && targets.address('slack://open'));
  for (const bad of ['', 'plan', 'file:///etc/hosts', 'javascript:alert(1.2)', 'mailto:me@example.com', 'ftp://example.com', 'https://me:secret@example.com', 'https://', 'x-apple.systempreferences:com.apple', `https://example.com/${'x'.repeat(2100)}`, 'https://exa mple.com', 'data:text/html,hi']) assert.equal(targets.address(bad), undefined, bad);
});

test('what is attached to a container: files on this computer and addresses, eight at most', () => {
  let files = targets.add(targets.NONE, 'c1', file('f1'));
  files = targets.add(files, 'c1', file('f2', 'project', 'folder'));
  files = targets.add(files, 'c1', file('f1', 'again.txt'));
  const extras = { c1: { urls: ['https://example.com/doc', 'javascript:alert(1)', 7] } };
  assert.deepEqual(targets.itemsOf('c1', files, extras), [
    { kind: 'file', name: 'f1.txt', target: 'f1' }, { kind: 'folder', name: 'project', target: 'f2' }, { kind: 'address', name: 'example.com/doc', target: 'https://example.com/doc' },
  ], 'the same file once, and only what can be opened');
  for (let i = 0; i < 20; i++) files = targets.add(files, 'c1', file(`g${i}`));
  assert.equal(targets.itemsOf('c1', files, extras).length, targets.MOST);
  assert.deepEqual(targets.itemsOf('c2', files, extras), []);
  assert.deepEqual(targets.drop(targets.add(targets.NONE, 'c1', file('f1')), 'c1', 'f1').files, {});
  assert.deepEqual(targets.forget(files, 'c1').files, {});
  assert.equal(targets.forget(files, 'c2'), files);
});

test('files are stored without a path; nonsense does no harm; what is not ours is left alone', () => {
  const files = targets.add(targets.NONE, 'c1', { ...file('f1'), path: '/Users/me/f1.txt' });
  assert.deepEqual(files, { version: 2, files: { c1: [file('f1')] } });
  assert.deepEqual(targets.parse(JSON.parse(JSON.stringify({ ...files, later: 1 }))), { ...files, later: 1 });
  assert.equal(targets.parse({ version: 2 }), undefined);
  assert.deepEqual(targets.parse({ version: 2, files: { a: 1, b: [null, { id: 'x', kind: 'app', name: 'x' }, file('ok')] } }).files, { b: [file('ok')] });
});

test('addresses belong to the container and go along with the workspaces', () => {
  let all = ws.setUrls({ version: 2, workspaces: [], extras: { c1: { role: 'main' } } }, 'c1', ['https://a.example']);
  assert.deepEqual(all.extras.c1, { role: 'main', urls: ['https://a.example'] });
  assert.deepEqual(ws.setUrls(all, 'c1', []).extras.c1, { role: 'main' });
});

test('with something to open, the first installed app of the container is the one, also when it has windows', () => {
  const box = (...rules) => ({ id: 'c', slot: 1, name: 'x', rules }), rule = (app, title) => ({ app, ids: [`id.${app}`], ...(title ? { title } : {}) });
  const installed = [{ id: '1', title: 'Code', bundle_id: 'id.Code' }, { id: '2', title: 'Mail', bundle_id: 'id.Mail' }];
  assert.deepEqual([first(box(rule('Code', 'medeo'), rule('Mail')), installed)?.app?.id, first(box(rule('Gone'), rule('Mail')), installed)?.app?.id], ['1', '2']);
  assert.deepEqual(first(box(rule('Gone')), installed), { name: 'Gone' });
  assert.equal(first(box(), installed), undefined);
});

test('waiting for a window: fifteen seconds, longer while something happens, a minute at most', () => {
  const wait = targets.patience(0);
  assert.deepEqual([wait.over(14_999), wait.over(15_000)], [false, true]);
  const busy = targets.patience(0);
  for (let t = 10_000; t <= 100_000; t += 10_000) busy.heard(t);
  assert.deepEqual([busy.over(59_999), busy.over(60_000)], [false, true]);
});
