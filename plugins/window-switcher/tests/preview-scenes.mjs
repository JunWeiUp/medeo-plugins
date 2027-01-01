// States to look at, one for each screen of the wireframes: `medeo` changes the made-up Medeo before the plugin starts, `then` is what
// the user does after it.
import { office } from './office.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
const workspace = (id, name, order, containers) => ({ id, name, icon: '', order, hotkey: { mac: null, windows: null }, openMissing: true, containers: containers.map(([cid, title, rules], i) => ({ id: cid, name: title, icon: '', order: i + 1, priority: i === 1 ? 'main' : 'side', capacity: null, overflow: 'stack', rules, windows: [], urls: [] })) });
export const WRITING = workspace('w1', '写方案', 1, [['ai', '问 AI', [{ app: 'chatgpt' }, { app: 'claude' }]], ['write', '写', [{ app: 'vscode', title: 'app.tsx' }, { app: 'obsidian' }]], ['look', '查', [{ app: 'chrome' }]]]);
export const VIDEO = workspace('w2', '剪视频', 2, [['cut', '剪', [{ app: 'medeo' }]], ['chat', '聊', [{ app: 'wechat' }]]]);
/** `now`: the workspace that is shown. */
export const saved = (here = {}, spaces = [WRITING, VIDEO], now) => ({ ...(now ? { 'wm.now': { workspace: now, last: now } } : {}), 'wm.state': { format: 1, imported: { at: 1, containers: 0, workspaces: 0, skipped: { containers: 0, parts: [] }, ids: [] } }, 'wm.index': { format: 1, workspaces: spaces.map(s => s.id) }, ...Object.fromEntries(spaces.map(s => [`wm.workspace.${s.id}`, s])), 'wm.here': { on: true, takeover: true, told: ['intro', 'letters', 'hidden'], laid: spaces.map(s => s.id), ...here } });
/** The windows of WF-3, side by side: who asks, who writes, who looks things up; and the terminal that comes a moment later. */
export const ARRANGED = ({ win, W, H }) => {
  const x = Math.min(300, W * 0.2), w = (W - x) / 4, y = 50, h = H - 70, f = (left, top, wide, high) => ({ frame: { x: Math.round(x + left * w), y: Math.round(y + top * h), width: Math.round(wide * w) - 10, height: Math.round(high * h) - 10 } });
  return [win('vs1', 'VS Code', 'app.tsx — medeo', { focused: true, ...f(1, 0, 2, 1) }), win('gpt', 'ChatGPT', '新对话', f(0, 0, 1, 0.5)), win('cl', 'Claude', '方案评审', f(0, 0.5, 1, 0.5)), win('ch1', 'Google Chrome', '对象状态 SSOT - Google Chrome', f(3, 0, 1, 1)), win('ob', 'Obsidian', '方案笔记 - Obsidian', f(1, 0, 2, 1)), win('ch2', 'Google Chrome', '竞品价格对比 - Google Chrome', f(3, 0, 1, 1))];
};
export const ZSH = ({ win, W, H }) => win('zs', '终端', 'medeo — -zsh — 80×24', { frame: { x: Math.round(W * 0.42), y: Math.round(H * 0.5), width: 420, height: 260 } });
const pinned = (more = {}) => ({ sides: { u1: { group: 'app', range: 'all', pinned: true, ...more } } });
export const SCENES = {
  side: { then: async ({ fake }) => { await wait(300); fake.edge(); } },
  pinned: { medeo: { storage: saved(pinned(), []) } },
  use: { medeo: { storage: saved(pinned({ group: 'use' }), undefined, 'w1') } },
  /** WF-4: the computer was started, nothing is open yet, and the workspaces come first. */
  boot: { medeo: ({ win, W, H }) => ({ storage: saved(pinned({ group: 'use' }), undefined, 'w1'), windows: [win('fd', '访达', '下载', { focused: true, frame: { x: Math.round(W * 0.35), y: 90, width: 620, height: H - 260 } })], bare: [], badges: {} }) },
  /** WF-4, all of it: some are quick, one takes its time, one does not open, and one has a window nobody can tell. */
  launch: { medeo: ({ win, W, H }) => ({ storage: { ...saved(pinned({ group: 'use' }), undefined, null), 'wm.windows.0': [{ id: 'mine', app: 'chrome', title: '对象状态 SSOT - Google Chrome', seen: Date.now() - 1000, places: { w1: { container: 'write', by: 'hand', at: 1 } }, tells: 't' }] }, windows: [win('fd', '访达', '下载', { focused: true, frame: { x: Math.round(W * 0.35), y: 90, width: 620, height: H - 260 } })], bare: [], badges: {}, launchMs: 350, takes: { 'VS Code': 300, Claude: 2600, ChatGPT: 500 }, opens: { 'VS Code': ['app.tsx — medeo'], ChatGPT: ['新对话'], Claude: ['方案评审'], 'Google Chrome': ['新标签页 - Google Chrome'] }, fail: { 'launch:Obsidian': 'application_launch_failed' }, looks: () => ({ frame: { x: 420, y: 160, width: 620, height: 460 } }) }) },
  /** Figure 13: how it is on another computer, to look at and to copy. */
  others: { medeo: s => ({ storage: saved({ ...pinned({ group: 'use' }), laid: ['w1'] }, undefined, 'w1'), account: office([WRITING, VIDEO]), windows: ARRANGED(s) }) },
  /** WF-6 step 1: signed in on another computer, where nothing was turned on yet. */
  device: { medeo: ({ win, W, H }) => ({ system: 'windows', name: '家里的笔记本', storage: {}, keepsRunning: false, startReason: 'command', account: office([WRITING, VIDEO]), windows: [win('ed', 'Edge', '新标签页 - Edge', { focused: true, frame: { x: Math.round(W * 0.12), y: 60, width: Math.round(W * 0.76), height: H - 140 } })], bare: [], badges: {} }), then: ({ command }) => { void command('window-switcher.settings', { open: 'new_device' }); } },
  /** WF-6 step 3 and figure 12: a workspace of a Mac on a computer with Windows, where there is no Xcode. */
  choose: { medeo: ({ win, W, H }) => ({ system: 'windows', storage: saved(pinned({ group: 'use' }), [{ ...WRITING, containers: [WRITING.containers[0], { ...WRITING.containers[1], rules: [{ app: 'xcode' }] }, { ...WRITING.containers[2], rules: [{ category: 'browse' }] }] }], null), windows: [win('fd', '文件资源管理器', '下载', { focused: true, frame: { x: Math.round(W * 0.35), y: 90, width: 620, height: H - 260 } })], bare: [], badges: {}, launchMs: 200, installed: ['ChatGPT', 'Claude', 'VS Code', 'Obsidian', 'Edge', 'Slack', 'Figma', 'Word', '微信', '记事本', '画图', '计算器'], opens: { Edge: ['新标签页 - Edge'], 'VS Code': ['medeo — app.tsx'], ChatGPT: ['新对话'], Claude: ['新对话'] }, looks: () => ({ frame: { x: 420, y: 160, width: 620, height: 460 } }) }) },
  /** What is not open: one that was there the last time, one that is not installed, and one whose window is on its way. */
  grey: { medeo: ({ win, W, H }) => ({ storage: saved(pinned({ group: 'use' }), undefined, 'w1'), windows: ARRANGED({ win, W, H }).filter(w => w.application !== 'ChatGPT' && w.application !== 'Obsidian'), installed: ['Google Chrome', 'VS Code', 'ChatGPT', 'Claude', '访达'], bare: [], badges: {} }) },
  /** WF-3: "Save as Workspace" is at the bottom of the sidebar. */
  save: { medeo: s => ({ storage: saved(pinned(), []), windows: ARRANGED(s) }), then: async ({ fake, win, W, H }) => { await wait(600); fake.changed([...fake.windows, ZSH({ win, W, H })]); } },
  /** WF-6 and figure 13: where the groups are, on one display and on two. */
  layout: { medeo: s => ({ storage: saved({ ...pinned({ group: 'use' }), laid: ['w1'] }, undefined, 'w1'), windows: ARRANGED(s) }), then: async ({ fake }) => { await wait(400); fake.layout?.(); } },
  /** WF-5: of two displays one is unplugged. */
  unplug: { medeo: s => ({ storage: saved({ ...pinned({ group: 'use' }), laid: ['w1'] }, undefined, 'w1'), windows: ARRANGED(s).map(w => w.application === 'Google Chrome' ? { ...w, display_id: '2', frame: { x: s.W, y: 50, width: s.W, height: s.H - 70 } } : w) }), then: async ({ fake }) => { await wait(1200); fake.plug?.(false); } },
  flat: { medeo: { storage: saved(pinned({ group: 'none' }), []) } },
  states: { medeo: { storage: saved(pinned(), []) }, then: async ({ fake }) => { await wait(300); fake.edit('cl', { minimized: true }); fake.edit('ob', { hidden: true }); fake.edit('fd', { reason: 'not_answering' }); fake.edit('zs', { reason: 'elevated', limits: ['move', 'hide', 'close', 'minimize'] }); } },
  denied: { medeo: { trusted: false, storage: saved({ ...pinned(), told: ['intro', 'first'] }, []) } },
  find: { medeo: { storage: saved(pinned(), []) }, then: async ({ fake }) => { await wait(400); fake.keys.press('find'); } },
  switch: { medeo: { storage: saved({}, []) }, then: async ({ fake }) => { await wait(300); fake.keys.start('switch', 'Tab'); } },
  app: { medeo: { storage: saved({}, []) }, then: async ({ fake }) => { await wait(300); fake.keys.start('app', '`'); } },
  custom: { medeo: { storage: saved({ switchers: [{ id: 's1', name: '切换器 1', keys: 'Control+Alt+Tab', workspace: 'w1', container: 'look' }] }) }, then: async ({ fake }) => { await wait(300); fake.keys.start('custom-s1', 'Tab'); } },
  hold: { medeo: { storage: saved({}, []) }, then: async ({ fake }) => { await wait(300); fake.keys.start('hold', 'h'); fake.keys.type('yj'); } },
  numbers: { medeo: { storage: saved({}, []) }, then: async ({ fake }) => { await wait(300); fake.keys.alone('numbers', true); } },
  paused: { medeo: ({ win }) => ({ storage: saved(pinned(), []), keyState: { state: 'paused', reason: 'secure_input', application: '1Password', application_id: 'com.1password.1password' }, windows: [win('op', '1Password', '1Password — 锁定', { frame: { x: 420, y: 150, width: 560, height: 380 }, focused: true }), win('vs1', 'VS Code', 'app.tsx — medeo', { frame: { x: 330, y: 70, width: 700, height: 460 } }), win('wx', '微信', '产品群')] }) },
  intro: { medeo: { storage: {}, keepsRunning: false, startReason: 'command' }, then: ({ command }) => { void command('window-switcher.settings'); } },
  /** Started by itself: the introduction comes as a card, without the keyboard. */
  quiet: { medeo: { storage: {}, able: { arrange: true, apps: true, keys: true, act: true, input: true } }, then: () => wait(2400) },
  contexts: { medeo: { storage: {}, keepsRunning: false, startReason: 'command', running: ['Contexts'] }, then: ({ command }) => { void command('window-switcher.settings'); } },
  settings: { medeo: { storage: { ...saved({ told: ['intro', 'first', 'letters', 'hidden'] }), 'wm.apps': [{ id: 'wechat', show: false, move: false, pauseKeys: false, names: {}, builtin: true }], 'wm.ignore': [{ id: 'a', app: 'chrome', title: '竞品' }], 'wm.learned': [{ text: 'me', app: 'medeo', at: 1 }, { text: 'hy', app: 'feishu', at: 2 }, { text: 'sl', app: 'slack', at: 3 }] }, refused: { 'Control+Space': { error: 'shortcut_system', by: 'input_source' } }, account: { state: { last_synced_at: Date.now() - 60_000 } } }, then: ({ command }) => { void command('window-switcher.settings'); } },
  displays: { medeo: { storage: saved({ sides: { u1: { group: 'app', range: 'all', pinned: true }, u2: { group: 'app', range: 'display', pinned: true } } }) } },
};
