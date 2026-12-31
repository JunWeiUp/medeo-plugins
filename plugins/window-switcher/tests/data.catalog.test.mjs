// Which app is which on either system, what a title says, and how a shortcut is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACKAGED, book, identify, newer, ownId, register, setApp, settingOf } from '../src/data/catalog.ts';
import { chordName, chordOf, isChord, tidyChord } from '../src/data/chords.ts';
import { qualifierOf, sameQualifier, shown, stem, unread } from '../src/data/titles.ts';

const known = book(), win = (application, application_id, title = '', more = {}) => ({ application, application_id, title, ...more });

test('the list: every app has names, ids and a kind; no id is in two of them; a download page is an https address', () => {
  const ids = new Map(), kinds = new Set(PACKAGED.categories.map(c => c.id));
  assert.ok(PACKAGED.apps.length >= 60 && PACKAGED.categories.length >= 10);
  for (const a of PACKAGED.apps) {
    assert.ok(a.names.en && a.mac.length + a.windows.length > 0 && (!a.category || kinds.has(a.category)), a.id);
    for (const id of [...a.mac.map(i => `mac:${i.toLowerCase()}`), ...a.windows.map(i => `windows:${i.toLowerCase()}`)]) { assert.ok(!ids.has(id), `${id} in ${a.id} and ${ids.get(id)}`); ids.set(id, a.id); }
    for (const url of Object.values(a.get ?? {})) assert.match(url, /^https:\/\//, a.id);
  }
  for (const c of PACKAGED.categories) for (const l of ['en', 'zh-CN', 'zh-TW']) assert.ok(c.name[l], `${c.id} ${l}`);
  assert.ok(PACKAGED.windows.every(w => known.app(w.app)));
});
test('微信 on a Mac and WeChat on Windows are one app, whatever they are called; a name alone is enough where the id is new', () => {
  const ids = [win('微信', 'com.tencent.xinWeChat'), win('WeChat', 'weixin-0123abcd'), win('微信', 'something.else')].map(w => known.ofWindow(w));
  assert.deepEqual(ids, ['wechat', 'wechat', 'wechat']);
  assert.deepEqual([identify('com.Apple.Safari'), identify('chrome-0123abcd'), identify('MSTeams_8wekyb3d8bbwe!MSTeams')], [{ system: 'mac', key: 'com.apple.safari' }, { system: 'windows', key: 'chrome.exe' }, { system: 'windows', key: 'msteams_8wekyb3d8bbwe' }]);
  assert.deepEqual([known.label('wechat', 'zh-CN'), known.label('wechat', 'en'), known.label('wechat', 'zh-HK')], ['微信', 'WeChat', known.label('wechat', 'zh')]);
});
test('an app the list does not have goes by its name, the same on every device; the user can say more about it', () => {
  const acme = win('Acme Notes', 'com.acme.notes'), id = known.ofWindow(acme);
  assert.deepEqual([id, known.ofWindow(win('ACME notes', 'acmenotes-0123abcd')), known.app(id)], [ownId('Acme Notes'), id, undefined]);
  const { settings } = register([], known, { name: 'Acme Notes', id: 'com.acme.notes' }), mine = book(settings);
  assert.deepEqual([settings, mine.ofWindow(win('Acme Notizen', 'com.acme.notes')), mine.label(id, 'en')], [[{ id, names: ['Acme Notes'], mac: ['com.acme.notes'], show: true, move: true, pauseKeys: false }], id, 'Acme Notes']);
  assert.equal(register(settings, mine, { name: 'Acme Notes', id: 'com.acme.notes' }).settings, settings, 'nothing twice');
  // "On this computer 微信 is that program": the user's word comes before the list.
  assert.equal(book([{ ...settingOf([], 'wechat'), windows: ['MyChat.exe'] }]).ofWindow(win('MyChat', 'mychat-0123abcd')), 'wechat');
  // A switch that is back at what it is for any app leaves nothing behind.
  const off = setApp([], 'chrome', { show: false });
  assert.deepEqual([off.length, setApp(off, 'chrome', { show: true })], [1, []]);
});
test('a newer list from Medeo is taken only when it is newer and can be read', () => {
  const next = { ...structuredClone(PACKAGED), sequence: PACKAGED.sequence + 1 };
  assert.equal(newer(next)?.sequence, next.sequence);
  for (const bad of [null, PACKAGED, { ...next, schema: 2 }, { ...next, apps: [] }, { ...next, apps: [{ id: 'x' }] }, { ...next, apps: [{ ...next.apps[0], get: { mac: 'http://a.b' } }] }]) assert.equal(newer(bad), undefined);
});
test('small windows over everything, panels of Office: what the list says of them; everything else is as the system says', () => {
  assert.equal(known.treat(win('Google Chrome', 'com.google.Chrome', '画中画')), 'ignore');
  assert.deepEqual(['XLMAIN', 'MsoSplash', ''].map(class_name => known.treat(win('Excel', 'excel-0123abcd', 'x', { class_name }))), ['window', 'ignore', undefined]);
  assert.equal(known.treat(win('Acme', 'a.b', '画中画')), undefined);
  assert.deepEqual([known.traits('java-0123abcd').exact, known.traits('com.google.Chrome').again > 0, known.traits('a.b')], [true, true, {}]);
});

test('a title in a row: without the name of the app, which the row has anyway, and without the number of unread', () => {
  const names = ['Google Chrome', 'Chrome'];
  assert.deepEqual([shown('Docs - Google Chrome', names), shown('(3) Inbox - Google Chrome', names), shown('Google Chrome', names), shown('a - b', names), shown('Notes - Obsidian v1.8.4', ['Obsidian'])], ['Docs', 'Inbox', '', 'a - b', 'Notes']);
  assert.deepEqual([unread('(3) Inbox'), unread('[12] x'), unread('(99+) x'), unread('(x) y'), unread('1984')], [3, 12, 99, undefined, undefined]);
});
test('what of a title is the same tomorrow, and the project, account or document in it', () => {
  assert.equal(stem('(3) Chat ● - Slack', ['Slack']), stem('Chat - Slack', ['Slack']));
  const of = (id, title, system = 'mac') => qualifierOf(title, known.names(id), known.title(id, system));
  assert.deepEqual([of('vscode', 'app.tsx — medeo'), of('vscode', 'app.tsx - medeo - Visual Studio Code', 'windows'), of('vscode', 'Welcome')], [{ kind: 'project', text: 'medeo' }, { kind: 'project', text: 'medeo' }, { kind: 'document', text: 'Welcome' }]);
  assert.deepEqual([of('webstorm', 'medeo – app.ts'), of('chrome', 'Docs - Google Chrome')], [{ kind: 'project', text: 'medeo' }, undefined]);
  assert.ok(sameQualifier({ kind: 'project', text: 'Medeo' }, { kind: 'project', text: 'medeo ' }) && !sameQualifier(undefined, undefined));
});

test('a shortcut as it is pressed, as Medeo takes it, and as it is read', () => {
  const press = (code, held = {}) => ({ code, key: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...held });
  assert.equal(chordOf(press('Digit1', { ctrlKey: true, altKey: true })), 'Control+Alt+1');
  assert.deepEqual([chordOf(press('KeyA')), chordOf(press('KeyA', { shiftKey: true })), chordOf(press('MetaLeft', { metaKey: true })), chordOf(press('Backquote', { metaKey: true }))], [undefined, undefined, undefined, 'Command+`']);
  assert.deepEqual([tidyChord('Alt+Control+1'), isChord('Shift+1'), isChord('Control+?'), isChord('A')], ['Control+Alt+1', false, false, false]);
  assert.deepEqual([chordName('Control+Alt+Shift+Command+1', false), chordName('Command+Control+1', true), chordName('Control+Space', false, '空格'), chordName('Command+`', false)], ['⌃⌥⇧⌘1', 'Ctrl+Win+1', '⌃空格', '⌘`']);
});
test('what stands for an app on the other system: the one the user has chosen; for browsers and terminals any of them; else only the app itself (B28, B30)', () => {
  const mac = book(), pc = book([{ id: 'xcode', show: true, move: true, pauseKeys: false, instead: { windows: 'vscode' } }, { id: 'notes', show: true, move: true, pauseKeys: false, instead: { windows: '' } }], undefined, 'windows');
  assert.deepEqual([mac.kindOnly('safari'), pc.kindOnly('safari'), pc.kindOnly('iterm'), pc.kindOnly('chrome'), pc.kindOnly('xcode'), pc.kindOnly('mail')], [undefined, 'browse', 'terminal', undefined, undefined, undefined]);
  assert.deepEqual([pc.means('safari', 'edge'), pc.means('safari', 'terminal'), pc.means('xcode', 'vscode'), pc.means('xcode', 'obsidian'), pc.means('notes', ''), mac.means('safari', 'chrome'), mac.means('xcode', 'vscode'), mac.means('xcode', 'xcode')], [true, false, true, false, true, false, false, true]);
  // One the user has chosen something for is not any browser any more.
  const own = book([{ id: 'safari', show: true, move: true, pauseKeys: false, instead: { windows: 'firefox' } }], undefined, 'windows'); assert.deepEqual([own.kindOnly('safari'), own.means('safari', 'edge'), own.means('safari', 'firefox')], [undefined, false, true]);
});
test('one app with another name on each system', () => { const mac = book(), pc = book([], undefined, 'windows'); assert.deepEqual([mac.label('files', 'zh-CN'), pc.label('files', 'zh-CN'), pc.label('files', 'zh-TW'), pc.label('files', 'fr'), pc.label('chrome', 'zh-CN')], ['访达', '文件资源管理器', '檔案總管', 'File Explorer', 'Chrome']); });
