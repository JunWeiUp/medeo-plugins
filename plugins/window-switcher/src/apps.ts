// One app on two systems. A container made on a Mac knows 微信 as com.tencent.xinWeChat; on Windows the same app
// is Weixin.exe. This list says that they are one, and the user can add to it. Plain functions over plain data.
import { fold, isObject, tidy } from './text.ts';

export interface App {
  id: string;
  /** What it is called, in every language and on both systems. */
  names: string[];
  /** Bundle ids. */
  mac: string[];
  /** The file of a program (`Weixin.exe`), or the family name of a packaged app (`MSTeams_8wekyb3d8bbwe`). */
  windows: string[];
  /** What a later version has written: kept, not understood. */
  [more: string]: unknown;
}
export interface Stored { version: 2; apps: App[] }
/** An app as a rule or a window has it. */
export interface Ref { app: string; ids: readonly string[] }

const app = (id: string, names: string[], mac: string[], windows: string[] = []): App => ({ id, names, mac, windows });
/** Every id here was looked up: bundle ids in the app itself or its Homebrew cask, files in Scoop's manifests and
 * Microsoft's documentation, family names in winget's manifests. An app without one goes by its name. */
export const KNOWN: readonly App[] = [
  // Browsers
  app('chrome', ['Google Chrome', 'Chrome', '谷歌浏览器'], ['com.google.Chrome'], ['chrome.exe']),
  app('edge', ['Microsoft Edge'], ['com.microsoft.edgemac'], ['msedge.exe']),
  app('firefox', ['Firefox', 'Mozilla Firefox'], ['org.mozilla.firefox'], ['firefox.exe']),
  app('brave', ['Brave Browser', 'Brave'], ['com.brave.Browser'], ['brave.exe']),
  app('arc', ['Arc'], ['company.thebrowser.Browser']),
  // Code
  app('vscode', ['Visual Studio Code', 'VS Code', 'Code'], ['com.microsoft.VSCode'], ['Code.exe']),
  app('cursor', ['Cursor'], ['com.todesktop.230313mzl4w4u92'], ['Cursor.exe']),
  app('zed', ['Zed'], ['dev.zed.Zed'], ['zed.exe']),
  app('sublime-text', ['Sublime Text'], ['com.sublimetext.4', 'com.sublimetext.3'], ['sublime_text.exe']),
  app('intellij-idea', ['IntelliJ IDEA'], ['com.jetbrains.intellij'], ['idea64.exe']),
  app('pycharm', ['PyCharm'], ['com.jetbrains.pycharm'], ['pycharm64.exe']),
  app('webstorm', ['WebStorm'], ['com.jetbrains.WebStorm'], ['webstorm64.exe']),
  app('android-studio', ['Android Studio'], ['com.google.android.studio'], ['studio64.exe']),
  app('github-desktop', ['GitHub Desktop'], ['com.github.GitHubClient'], ['GitHubDesktop.exe']),
  app('postman', ['Postman'], ['com.postmanlabs.mac'], ['Postman.exe']),
  app('docker', ['Docker Desktop', 'Docker'], ['com.docker.docker', 'com.electron.dockerdesktop']),
  // What does the same on each system
  app('terminal', ['Terminal', '终端', '終端機', 'Windows Terminal', 'Windows 终端', 'iTerm2', 'iTerm'], ['com.apple.Terminal', 'com.googlecode.iterm2'], ['Microsoft.WindowsTerminal_8wekyb3d8bbwe', 'WindowsTerminal.exe']),
  app('files', ['Finder', '访达', 'Windows Explorer', 'File Explorer', '文件资源管理器', 'Windows 资源管理器', '檔案總管'], ['com.apple.finder'], ['explorer.exe']),
  // Assistants
  app('chatgpt', ['ChatGPT'], ['com.openai.codex'], ['OpenAI.Codex_2p2nqsd0c76g0', 'OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0', 'ChatGPT.exe']),
  app('claude', ['Claude'], ['com.anthropic.claudefordesktop'], ['Claude_pzs8sxrjxfjjc', 'claude.exe']),
  // Talking to people
  app('wechat', ['微信', 'WeChat', 'Weixin'], ['com.tencent.xinWeChat'], ['Weixin.exe', 'WeChat.exe']),
  app('wecom', ['企业微信', '企業微信', 'WeCom', 'WXWork'], ['com.tencent.WeWorkMac'], ['WXWork.exe']),
  app('qq', ['QQ'], ['com.tencent.qq'], ['QQ.exe']),
  app('feishu', ['飞书', '飛書', 'Feishu', 'Lark'], ['com.electron.lark', 'com.larksuite.larkApp'], ['Feishu.exe', 'Lark.exe']),
  app('dingtalk', ['钉钉', '釘釘', 'DingTalk'], ['com.alibaba.DingTalkMac'], ['DingTalk.exe']),
  app('tencent-meeting', ['腾讯会议', '騰訊會議', 'Tencent Meeting', 'TencentMeeting'], ['com.tencent.meeting']),
  app('slack', ['Slack'], ['com.tinyspeck.slackmacgap'], ['slack.exe', 'com.tinyspeck.slackdesktop_8yrtsj140pw4g']),
  app('discord', ['Discord'], ['com.hnc.Discord'], ['Discord.exe']),
  app('telegram', ['Telegram', 'Telegram Desktop'], ['ru.keepcoder.Telegram', 'com.tdesktop.Telegram'], ['Telegram.exe']),
  app('signal', ['Signal'], ['org.whispersystems.signal-desktop'], ['Signal.exe']),
  app('whatsapp', ['WhatsApp'], ['net.whatsapp.WhatsApp']),
  app('teams', ['Microsoft Teams'], ['com.microsoft.teams2'], ['MSTeams_8wekyb3d8bbwe', 'ms-teams.exe']),
  app('zoom', ['zoom.us', 'Zoom', 'Zoom Workplace', 'Zoom Meetings'], ['us.zoom.xos'], ['Zoom.exe']),
  // Documents
  app('outlook', ['Microsoft Outlook', 'Outlook'], ['com.microsoft.Outlook'], ['OUTLOOK.EXE', 'Microsoft.OutlookForWindows_8wekyb3d8bbwe']),
  app('word', ['Microsoft Word', 'Word'], ['com.microsoft.Word'], ['WINWORD.EXE']),
  app('excel', ['Microsoft Excel', 'Excel'], ['com.microsoft.Excel'], ['EXCEL.EXE']),
  app('powerpoint', ['Microsoft PowerPoint', 'PowerPoint'], ['com.microsoft.Powerpoint'], ['POWERPNT.EXE']),
  app('onenote', ['Microsoft OneNote', 'OneNote'], ['com.microsoft.onenote.mac']),
  app('wps', ['WPS Office', 'WPS'], ['com.kingsoft.wpsoffice.mac', 'com.kingsoft.wpsoffice.mac.global'], ['wpsoffice.exe']),
  app('notion', ['Notion'], ['notion.id'], ['Notion.exe', 'com.notion.app.desktop.notion_87smfmv0eebam']),
  app('obsidian', ['Obsidian'], ['md.obsidian'], ['Obsidian.exe']),
  app('typora', ['Typora'], ['abnerworks.Typora'], ['Typora.exe']),
  app('figma', ['Figma'], ['com.figma.Desktop'], ['Figma.exe']),
  // The rest
  app('spotify', ['Spotify'], ['com.spotify.client'], ['Spotify.exe']),
  app('netease-music', ['网易云音乐', '網易雲音樂', 'NetEase Cloud Music', 'NeteaseMusic'], ['com.netease.163music'], ['cloudmusic.exe']),
  app('qq-music', ['QQ音乐', 'QQ音樂', 'QQMusic'], ['com.tencent.QQMusicMac'], ['QQMusic.exe']),
  app('baidu-netdisk', ['百度网盘', '百度網盤', 'BaiduNetdisk'], ['com.baidu.BaiduNetdisk-mac']),
  app('obs', ['OBS Studio', 'OBS'], ['com.obsproject.obs-studio'], ['obs64.exe']),
  app('vlc', ['VLC', 'VLC media player'], ['org.videolan.vlc'], ['vlc.exe']),
  app('1password', ['1Password'], ['com.1password.1password'], ['Agilebits.1Password_amwd9z03whsfe']),
];

// ---------------------------------------------------------------- ids
type System = 'mac' | 'windows';
const file = (stem: string) => `${stem.toLowerCase().replace(/[^a-z0-9]/g, '')}.exe`;
/** Where an id of Medeo's is from, and what stays of it on another computer. For a program on Windows Medeo gives the letters
 * of its file and a number made from its folder (`weixin-1a2b3c4d`), for a packaged app `family!app`. */
export function identify(id: string): { system: System; key: string } {
  const packaged = id.indexOf('!'), program = /^([a-z0-9]{0,60})-[0-9a-f]{8}$/.exec(id);
  if (packaged > 0) return { system: 'windows', key: id.slice(0, packaged).toLowerCase() };
  if (program) return { system: 'windows', key: program[1] ? file(program[1]) : id };
  return { system: 'mac', key: id.toLowerCase() };
}
/** An id as it is written in a list, in the form of `identify`. */
export const appKey = (id: string) => listed(id);
const listed = (id: string) => /\.exe$/i.test(id) ? file(id.slice(0, -4)) : id.toLowerCase();

// ---------------------------------------------------------------- which are one
export interface Book {
  /** Both are the same app, as far as the list knows. Two different apps of one system never are, unless the user said so. */
  same(a: Ref, b: Ref): boolean;
  /** Everything it is called. */
  names(of: Ref): string[];
}
export function book(own: readonly App[] = []): Book {
  const index = new Map<string, Set<App>>();
  const enter = (key: string, row: App) => { (index.get(key) ?? index.set(key, new Set()).get(key)!).add(row); };
  for (const row of [...own, ...KNOWN]) {
    for (const name of row.names) enter(`name:${fold(name)}`, row);
    for (const id of row.mac) enter(`mac:${id.toLowerCase()}`, row);
    for (const id of row.windows) enter(`windows:${listed(id)}`, row);
  }
  const added = new Set(own);
  // Asked for every window and every rule each time the list is drawn: worked out once for each app.
  interface About { rows: Set<App>; mac: string[]; windows: string[] }
  const seen = new Map<string, About>();
  const about = ({ app, ids }: Ref): About => {
    const mark = [app, ...ids].join('\0'), known = seen.get(mark);
    if (known) return known;
    const found = ids.map(identify), of = (system: System) => found.filter(id => id.system === system).map(id => id.key);
    const rows = new Set([...found.map(({ system, key }) => `${system}:${key}`), `name:${fold(app)}`].flatMap(key => [...index.get(key) ?? []]));
    const result = { rows, mac: of('mac'), windows: of('windows') };
    if (seen.size > 2000) seen.clear();
    seen.set(mark, result);
    return result;
  };
  /** Each has an id of the same system, and it is another one. */
  const apart = (one: string[], two: string[]) => one.length > 0 && two.length > 0 && !one.some(key => two.includes(key));
  return {
    same(a, b) {
      const one = about(a), two = about(b), shared = [...one.rows].filter(row => two.rows.has(row));
      return shared.some(row => added.has(row)) || (shared.length > 0 && !apart(one.mac, two.mac) && !apart(one.windows, two.windows));
    },
    names: of => [...new Set([...about(of).rows].flatMap(row => row.names))],
  };
}
export const BUILT_IN = book();

// ---------------------------------------------------------------- what the user adds
export const MAX_APPS = 60;
const MAX_NAMES = 12, MAX_IDS = 16, LENGTH = 120;
const texts = (value: unknown, most: number) => [...new Set((Array.isArray(value) ? value : []).map(v => tidy(v, LENGTH)).filter(Boolean))].slice(0, most);
/** Undefined for what this version did not write: it is left alone then. */
export function parse(value: Record<string, unknown>): App[] | undefined {
  if (!Array.isArray(value.apps)) return undefined;
  const seen = new Set<string>(), out: App[] = [];
  for (const entry of value.apps) {
    if (!isObject(entry) || typeof entry.id !== 'string' || !entry.id || seen.has(entry.id)) continue;
    const names = texts(entry.names, MAX_NAMES);
    if (!names.length) continue;
    seen.add(entry.id);
    out.push({ ...entry, id: entry.id, names, mac: texts(entry.mac, MAX_IDS), windows: texts(entry.windows, MAX_IDS) });
  }
  return out.slice(0, MAX_APPS);
}
export const stored = (apps: App[]): Stored => ({ version: 2, apps });

/** The app of this window is also called `name`: on the other system, or in another language. */
export function add(own: App[], window: { application: string; application_id: string }, name: string, newId: () => string): App[] {
  const text = tidy(name, LENGTH), { system, key } = identify(window.application_id);
  if (!text) return own;
  // As it is written, where that can be told: `family!app` without the app.
  const id = system === 'mac' ? window.application_id : window.application_id.includes('!') ? window.application_id.split('!')[0] : key;
  const has = (row: App) => row[system].some(known => listed(known) === listed(id)) || [text, window.application].some(n => row.names.some(known => fold(known) === fold(n)));
  const there = own.find(has), row = there ?? { id: newId(), names: [], mac: [], windows: [] };
  const names = [...row.names];
  for (const n of [window.application, text]) if (n && !names.some(known => fold(known) === fold(n))) names.push(n);
  const ids = row[system].some(known => listed(known) === listed(id)) ? row[system] : [...row[system], id];
  if (there && names.length === there.names.length && ids === there[system]) return own;
  const next: App = { ...row, names: names.slice(0, MAX_NAMES), [system]: ids.slice(0, MAX_IDS) };
  return there ? own.map(r => r === there ? next : r) : [...own, next].slice(0, MAX_APPS);
}
export const drop = (own: App[], id: string): App[] => own.filter(row => row.id !== id);
