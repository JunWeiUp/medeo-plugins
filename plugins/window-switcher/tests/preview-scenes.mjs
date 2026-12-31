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
  denied: { medeo: { trusted: false, storage: saved(pinned(), []) } },
  find: { medeo: { storage: saved(pinned(), []) }, then: async ({ fake }) => { await wait(400); fake.keys.press('find'); } },
  displays: { medeo: { storage: saved({ sides: { u1: { group: 'app', range: 'all', pinned: true }, u2: { group: 'app', range: 'display', pinned: true } } }) } },
};
