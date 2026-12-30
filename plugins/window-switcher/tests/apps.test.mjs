import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KNOWN, add, book, drop, identify, parse, stored } from '../src/apps.ts';
import { containerOf, put, toOpen } from '../src/containers.ts';
import { fold } from '../src/text.ts';

const ref = (app, ...ids) => ({ app, ids });
const win = (id, app, appId, title = '') => ({ id, title, application: app, application_id: appId, focused: false });
const NONE = new Map();
let made = 0;
const newId = () => `new${++made}`;

test('the list has about forty apps; no name and no id is in two of its rows', () => {
  assert.ok(KNOWN.length >= 40, String(KNOWN.length));
  const names = KNOWN.flatMap(a => a.names.map(fold)), ids = KNOWN.flatMap(a => [...a.mac, ...a.windows].map(id => id.toLowerCase()));
  for (const list of [names, ids, KNOWN.map(a => a.id)]) assert.deepEqual(list.filter((v, i) => list.indexOf(v) !== i), []);
  for (const { id, names, mac, windows } of KNOWN) {
    assert.ok(names.length && mac.length, id);
    // A program by its file, a packaged app by its family name.
    for (const w of windows) assert.match(w, /^[\w-]+\.exe$|^[\w.-]+_[a-z0-9]{13}$/i, id);
  }
});

test('an id says which system it is from; a program on Windows goes by its file, wherever it is installed', () => {
  assert.deepEqual(identify('com.tencent.xinWeChat'), { system: 'mac', key: 'com.tencent.xinwechat' });
  assert.deepEqual(identify('com.baidu.BaiduNetdisk-mac'), { system: 'mac', key: 'com.baidu.baidunetdisk-mac' });
  assert.deepEqual(identify('weixin-1a2b3c4d'), { system: 'windows', key: 'weixin.exe' });
  assert.deepEqual(identify('Microsoft.WindowsTerminal_8wekyb3d8bbwe!App'), { system: 'windows', key: 'microsoft.windowsterminal_8wekyb3d8bbwe' });
  assert.deepEqual(identify('-1a2b3c4d'), { system: 'windows', key: '-1a2b3c4d' }, 'a file name without a plain letter tells nothing');
});

test('微信 stored on a Mac is WeChat on Windows, and the other way round', () => {
  const { same } = book();
  const mac = ref('微信', 'com.tencent.xinWeChat');
  assert.ok(same(mac, ref('WeChat', 'weixin-1a2b3c4d')));
  assert.ok(same(mac, ref('Weixin', 'wechat-00000000')), 'the version before went by another file');
  assert.ok(same(ref('WeChat', 'weixin-1a2b3c4d'), mac));
  assert.ok(same(mac, ref('微信开发版', 'weixin-1a2b3c4d')), 'by its id alone');
  assert.ok(same(ref('微信'), ref('WeChat', 'unknown-1a2b3c4d')), 'by its name alone');
  assert.ok(!same(mac, ref('企业微信', 'wxwork-1a2b3c4d')));
  assert.ok(same(ref('终端', 'com.apple.Terminal'), ref('Windows Terminal', 'Microsoft.WindowsTerminal_8wekyb3d8bbwe!App')), 'what does the same on the other system');
});

test('two apps of one system are never taken for one: nothing changes on the computer a container was made on', () => {
  const { same } = book();
  assert.ok(!same(ref('Terminal', 'com.apple.Terminal'), ref('iTerm2', 'com.googlecode.iterm2')));
  assert.ok(!same(ref('Lark', 'lark-1a2b3c4d'), ref('Feishu', 'feishu-1a2b3c4d')));
  assert.ok(same(ref('Code', 'code-1a2b3c4d'), ref('Visual Studio Code', 'code-ffffffff')), 'the same program in another folder is one');
  assert.ok(!same(ref('Tool', 'launcher-1a2b3c4d'), ref('Game', 'launcher-ffffffff')), 'unless nobody knows it');
});

test('a container made on a Mac takes the windows of the same app on Windows, and opens it there', () => {
  const containers = [{ id: 'c1', slot: 1, name: '聊天', rules: [{ app: '微信', ids: ['com.tencent.xinWeChat'] }] }, { id: 'c2', slot: 2, name: 'Dev', rules: [{ app: 'Code', ids: ['com.microsoft.VSCode'], title: 'medeo' }] }];
  const of = window => containerOf(window, containers, NONE)?.slot;
  assert.equal(of(win('a', 'WeChat', 'weixin-1a2b3c4d')), 1);
  assert.equal(of(win('b', 'Visual Studio Code', 'code-1a2b3c4d', 'x.ts - medeo - Visual Studio Code')), 2);
  assert.equal(of(win('c', 'Visual Studio Code', 'code-1a2b3c4d', 'other')), undefined, 'the title still has to fit');
  const installed = [{ id: '1', title: 'Notepad', bundle_id: '' }, { id: '7', title: 'Weixin', bundle_id: 'weixin', application_id: 'weixin-1a2b3c4d' }];
  assert.equal(toOpen(containers[0], [], installed)?.app?.id, '7');
  assert.equal(toOpen(containers[0], [win('a', 'WeChat', 'weixin-1a2b3c4d')], installed), undefined, 'it has a window already');
});

test('a rule that names the app itself comes before one that means it on the other system', () => {
  const containers = [{ id: 'c1', slot: 1, name: 'x', rules: [{ app: '微信', ids: ['com.tencent.xinWeChat'] }] }, { id: 'c2', slot: 2, name: 'y', rules: [{ app: 'WeChat', ids: ['weixin-1a2b3c4d'] }] }];
  assert.equal(containerOf(win('a', 'WeChat', 'weixin-1a2b3c4d'), containers, NONE)?.slot, 2);
  assert.equal(containerOf(win('a', '微信', 'com.tencent.xinWeChat'), containers, NONE)?.slot, 1);
});

test('putting it somewhere on the other system moves it, instead of asking for it twice', () => {
  const start = { containers: [{ id: 'c1', slot: 1, name: 'x', rules: [{ app: '微信', ids: ['com.tencent.xinWeChat'] }] }], pins: NONE };
  const wechat = win('a', 'WeChat', 'weixin-1a2b3c4d');
  assert.deepEqual(put(start, wechat, 1, undefined, newId).containers[0].rules, [{ app: '微信', ids: ['com.tencent.xinWeChat', 'weixin-1a2b3c4d'] }]);
  assert.deepEqual(put(start, wechat, 2, undefined, newId).containers.map(c => c.rules.length), [0, 1]);
});

test('what the user adds counts like the list, also between two apps of one system', () => {
  const iterm = win('a', 'My Shell', 'dev.shell'), before = ref('My Shell', 'dev.shell'), there = ref('Werkzeug', 'werkzeug-1a2b3c4d');
  assert.ok(!book().same(before, there));
  let own = add([], iterm, ' Werkzeug ', newId);
  assert.deepEqual(own.map(({ names, mac, windows }) => ({ names, mac, windows })), [{ names: ['My Shell', 'Werkzeug'], mac: ['dev.shell'], windows: [] }]);
  assert.ok(typeof own[0].id === 'string' && own[0].id);
  assert.ok(book(own).same(before, there));
  // Once more for the same app joins the entry; so does its counterpart seen on the other system.
  own = add(own, iterm, 'Shell 2', newId);
  own = add(own, win('b', 'Werkzeug', 'werkzeug-1a2b3c4d'), 'My Shell', newId);
  assert.deepEqual(own.map(({ names, mac, windows }) => ({ names, mac, windows })), [{ names: ['My Shell', 'Werkzeug', 'Shell 2'], mac: ['dev.shell'], windows: ['werkzeug.exe'] }]);
  assert.equal(add(own, iterm, '  ', newId), own, 'no name');
  assert.equal(add(own, iterm, 'my shell', newId), own, 'nothing new');
  assert.deepEqual(drop(own, own[0].id), []);
  assert.ok(book(add([], win('c', 'Terminal', 'com.apple.Terminal'), 'iTerm2', newId)).same(ref('Terminal', 'com.apple.Terminal'), ref('iTerm2', 'com.googlecode.iterm2')), 'the user says so');
});

test('what the user added comes back the same, with fields a later version may have written', () => {
  const own = [{ id: 'a1', names: ['A', 'B'], mac: ['m'], windows: [], role: 'later' }];
  assert.deepEqual(parse(JSON.parse(JSON.stringify(stored(own)))), own);
  assert.equal(stored(own).version, 2);
  assert.equal(parse({ version: 2 }), undefined, 'not what we wrote');
  assert.deepEqual(parse({ version: 2, apps: [null, { id: '' }, { id: 'x', names: [] }, { id: 'y', names: ['One', 3, ' '], mac: 'no' }, { id: 'y', names: ['again'] }] }), [{ id: 'y', names: ['One'], mac: [], windows: [] }]);
});
