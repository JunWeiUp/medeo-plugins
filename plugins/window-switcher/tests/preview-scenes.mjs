// States to look at, one for each screen of the wireframes: `medeo` changes the made-up Medeo before the plugin starts, `then` is what
// the user does after it.
const wait = ms => new Promise(r => setTimeout(r, ms));
const workspace = (id, name, order, containers) => ({ id, name, icon: '', order, hotkey: { mac: null, windows: null }, openMissing: true, containers: containers.map(([cid, title, rules], i) => ({ id: cid, name: title, icon: '', order: i + 1, priority: i === 1 ? 'main' : 'side', capacity: null, overflow: 'stack', rules, windows: [], urls: [] })) });
export const WRITING = workspace('w1', '写方案', 1, [['ai', '问 AI', [{ app: 'chatgpt' }, { app: 'claude' }]], ['write', '写', [{ app: 'vscode', title: 'app.tsx' }, { app: 'obsidian' }]], ['look', '查', [{ app: 'chrome' }]]]);
export const VIDEO = workspace('w2', '剪视频', 2, [['cut', '剪', [{ app: 'medeo' }]], ['chat', '聊', [{ app: 'wechat' }]]]);
export const saved = (here = {}, spaces = [WRITING, VIDEO]) => ({ 'wm.state': { format: 1, imported: { at: 1, containers: 0, workspaces: 0, skipped: { containers: 0, parts: [] }, ids: [] } }, 'wm.index': { format: 1, workspaces: spaces.map(s => s.id) }, ...Object.fromEntries(spaces.map(s => [`wm.workspace.${s.id}`, s])), 'wm.here': { on: true, takeover: true, told: ['intro', 'letters', 'hidden'], ...here } });
const pinned = (more = {}) => ({ sides: { u1: { group: 'app', range: 'all', pinned: true, ...more } } });
export const SCENES = {
  side: { then: async ({ fake }) => { await wait(300); fake.edge(); } },
  pinned: { medeo: { storage: saved(pinned(), []) } },
  use: { medeo: { storage: saved(pinned({ group: 'use' })) } },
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
  intro: { medeo: { storage: {} }, then: ({ command }) => { void command('window-switcher.settings'); } },
  /** Started by itself: the introduction comes as a card, without the keyboard. */
  quiet: { medeo: { storage: {}, able: { arrange: true, apps: true, keys: true, act: true, input: true } }, then: () => wait(2400) },
  contexts: { medeo: { storage: {}, running: ['Contexts'] }, then: ({ command }) => { void command('window-switcher.settings'); } },
  settings: { medeo: { storage: { ...saved({ told: ['intro', 'first', 'letters', 'hidden'] }), 'wm.apps': [{ id: 'wechat', show: false, move: false, pauseKeys: false, names: {}, builtin: true }], 'wm.ignore': [{ id: 'a', app: 'chrome', title: '竞品' }], 'wm.learned': [{ text: 'me', app: 'medeo', at: 1 }, { text: 'hy', app: 'feishu', at: 2 }, { text: 'sl', app: 'slack', at: 3 }] }, refused: { 'Control+Space': { error: 'shortcut_system', by: 'input_source' } }, account: { state: { last_synced_at: Date.now() - 60_000 } } }, then: ({ command }) => { void command('window-switcher.settings'); } },
  displays: { medeo: { storage: saved({ sides: { u1: { group: 'app', range: 'all', pinned: true }, u2: { group: 'app', range: 'display', pinned: true } } }) } },
};
