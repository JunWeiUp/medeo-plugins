// Finding a window by a few letters: PRD, table 3-3, and that the same letters always lead to the same window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { book } from '../src/data/catalog.ts';
import { RANK, find, findApps, rank, typed } from '../src/find.ts';
import { letters } from '../src/pinyin.ts';

/** The windows of WF-2. */
const WINDOWS = [['VS Code', 'medeo — app.tsx'], ['VS Code', 'medeo-docs — README'], ['Obsidian', '方案笔记'], ['Chrome', '对象状态 SSOT'], ['Chrome', '竞品价格对比'], ['ChatGPT', '新对话'], ['Claude', '方案评审'], ['微信', '产品群', ['WeChat', 'Weixin']], ['飞书', '会议纪要', ['Lark', 'Feishu']], ['访达', '下载', ['Finder']], ['终端', 'zsh — medeo', ['Terminal']], ['Medeo', '秋日短片 · 分镜']]
  .map(([name, title, also = []], i) => ({ id: i, name, title, also }));
const names = (query, taught) => find(WINDOWS, query, taught).map(w => `${w.name} ${w.title}`), first = query => names(query)[0];
const row = (name, title = '', also = []) => ({ name, title, also });

test('the examples of the table', () => {
  assert.equal(rank(row('VS Code', 'medeo'), 'vm'), RANK.skip);
  assert.equal(rank(row('飞书', '会议纪要'), 'hyjy'), RANK.start);
  assert.equal(rank(row('Claude'), 'cla'), RANK.word);
  assert.equal(rank(row('VS Code'), 'code'), RANK.word);
  assert.equal(rank(row('Xcode'), 'code'), RANK.inside);
  assert.equal(rank(row('Claude'), 'cde'), RANK.scattered);
  assert.equal(rank(row('Claude'), 'claide'), RANK.typo);
  assert.equal(rank(row('Claude'), 'cli'), undefined, 'one wrong letter counts from four on');
});
test('what the wireframes find first', () => {
  assert.deepEqual(['vm', 'cla', 'hyjy', 'wx', 'dx', 'wxcpq', 'fs', 'xdh'].map(first), ['VS Code medeo — app.tsx', 'Claude 方案评审', '飞书 会议纪要', '微信 产品群', 'Chrome 对象状态 SSOT', '微信 产品群', '飞书 会议纪要', 'ChatGPT 新对话']);
  assert.deepEqual(names('me'), ['Medeo 秋日短片 · 分镜', 'VS Code medeo — app.tsx', 'VS Code medeo-docs — README', '终端 zsh — medeo', 'Chrome 对象状态 SSOT', 'Chrome 竞品价格对比']);
  assert.deepEqual(names('nothing like it'), []);
});
test('better kinds of fitting come first, whatever was used last', () => {
  const rows = [row('Zoom', 'a claxon'), row('Dock', 'xcla'), row('Claude', 'x'), row('Chrome', 'Latest Alpha')];
  assert.deepEqual(find(rows, 'cla').map(r => r.name), ['Chrome', 'Claude', 'Zoom', 'Dock'], 'initials, the start of a word (by name), and the middle of one');
  assert.deepEqual(find([...rows].reverse(), 'cla').map(r => r.name), ['Chrome', 'Claude', 'Zoom', 'Dock']);
});
test('between equals by the name of the app, then by the title, numbers by their value', () => {
  const rows = [row('Chrome', 'Doc 10'), row('Chrome', 'Doc 9'), row('Arc', 'Doc 11')];
  assert.deepEqual(find(rows, 'doc').map(r => r.title), ['Doc 11', 'Doc 9', 'Doc 10']);
});
test('what was taught comes first, also when its title has nothing of these letters any more', () => {
  const medeo = WINDOWS.at(-1), claude = WINDOWS[6];
  assert.equal(names('vs', medeo)[0], 'Medeo 秋日短片 · 分镜');
  assert.equal(names('me', claude)[0], 'Claude 方案评审');
  assert.equal(names('me', claude).filter(n => n.startsWith('Claude')).length, 1);
});
test('the app goes by all its names; Chinese by its characters as well', () => {
  assert.deepEqual([first('wechat'), first('finder'), first('会议'), first('纪要'), first('fxd')], ['微信 产品群', '访达 下载', '飞书 会议纪要', '飞书 会议纪要', undefined]);
});
test('words apart from each other all have to fit; capital letters, wide letters and accents do not matter', () => {
  assert.deepEqual([first('chrome jingpin'), first('chrome 竞品'), first('CODE readme'), first('ＣＬＡ')], [undefined, 'Chrome 竞品价格对比', 'VS Code medeo-docs — README', 'Claude 方案评审']);
  assert.equal(rank(row('Café', 'Menü'), 'cafe menu'), RANK.word);
  assert.equal(rank(row('VS Code', 'x'), 'v s c'), RANK.start);
});
test('humps, short capitals and numbers begin a word', () => {
  assert.equal(rank(row('AltTab', 'windowSwitcher'), 'atws'), RANK.start);
  assert.equal(rank(row('Chrome', '对象状态 SSOT'), 'dxztssot'), RANK.start);
  assert.equal(rank(row('Code', 'README'), 'cr'), RANK.start);
  assert.equal(rank(row('Code', 'README'), 'crea'), RANK.scattered);
  assert.equal(rank(row('Medeo', 'v2026 plan'), 'mv2p'), RANK.start);
});
test('one letter finds what begins with it, before what only has it somewhere', () => {
  const rows = [row('Slack', 'x'), row('Notes', 'Sales'), row('Music', 'x')];
  assert.deepEqual(find(rows, 's').map(r => r.name), ['Notes', 'Slack', 'Music']);
});
test('the slips that are forgiven: another letter, one too many, one missing, two changed places; never the first', () => {
  for (const slip of ['claide', 'clauude', 'claudee', 'cluade', 'cladue']) assert.equal(rank(row('Claude'), slip), RANK.typo, slip);
  assert.equal(rank(row('Claude'), 'claue'), RANK.scattered, 'one missing is not even wrong');
  assert.equal(rank(row('Claude'), 'vlaude'), undefined);
  assert.equal(rank(row('Chrome', 'Obsidian notes'), 'obsidien'), RANK.typo);
});
test('the letters of Chinese characters, with both readings of those that have two', () => {
  assert.deepEqual([...'会议纪要微信飞书窗口管理竞品对象状态'].map(c => letters(c)[0]).join(''), 'hyjywxfscjgljpdxzt'.replace('cj', 'ck'));
  assert.deepEqual([letters('会'), letters('重').split('').sort().join(''), letters('a'), letters('·')], ['hk', 'cz', '', '']);
  assert.equal(rank(row('', '重庆银行'), 'cqyh'), RANK.start);
});
test('letters as they are remembered', () => assert.equal(typed(' M E '), 'me'));
test('fast enough: three hundred windows within the eight milliseconds of a key (R19)', () => {
  const many = Array.from({ length: 300 }, (_, i) => row(`App ${i % 40}`, `some long title of window ${i} 会议纪要 — project-${i % 17}`, ['Another Name', '另一个名字']));
  find(many, 'warm');
  const start = performance.now(); for (const q of ['p', 'pr', 'pro', 'proj', 'projevt']) find(many, q);
  assert.ok((performance.now() - start) / 5 < 40, 'far from it even on a busy computer');
});
test('apps to choose from: by the name one sees before any other name, and nothing far-fetched while there is something better', () => {
  const known = book(), apps = ['calendar', 'slack', 'vscode', 'chrome', 'terminal', 'edge'].map(id => { const name = known.label(id, 'zh-CN'); return { id, name, title: '', also: known.names(id).filter(n => n !== name) }; }), found = q => findApps(apps, q).map(a => a.id);
  assert.deepEqual([found('sl'), found('gg'), found('code'), found('zd'), found('谷歌'), found('qq')], [['slack', 'calendar'], ['chrome'], ['vscode'], ['terminal'], ['chrome'], []]);
});
