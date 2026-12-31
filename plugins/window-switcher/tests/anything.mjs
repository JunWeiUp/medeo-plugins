// Somebody who does anything at all, in any order: whatever that is, no window may be lost. After each step every window is in the sidebar once,
// the keyboard is not in one that cannot be seen, and when Window Management is turned off all of them are there.
import assert from 'node:assert/strict';
import { DESK, SCREEN, plugin, sleep, until, win } from './host.mjs';
import { USE } from './launching.mjs';
import { VIDEO, WRITING, saved } from './preview-scenes.mjs';

const random = seed => { let s = seed * 2654435761 % 4294967296; return n => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor(s / 65536) % n; }; };
/** `from`: it was ended in the middle of it before, and all windows were brought back by Medeo; now it goes on. */
export const anything = (seed, steps = 40, from = undefined) => plugin({ ...(from ? { storage: from.storage, windows: from.windows.map(w => ({ ...w, id: `r${w.id}`, parked: false, hidden: w.hidden && !w.parked })) } : { storage: saved(USE, [WRITING, VIDEO], null), windows: [...DESK(), win('sv', '访达', '存储', { role: 'dialog' })] }), screens: [SCREEN('1')], launchMs: 5 }, async t => {
  const pick = random(seed), any = list => list[pick(list.length)], log = [], m = t.medeo, find = id => m.windows.find(w => w.id === id);
  await until(() => t.side(), 'the sidebar'); if (from) await sleep(1200);
  const rows = () => t.rows().filter(r => find(r.id)), row = () => any(rows())?.id, groups = () => t.side().groups.filter(g => g.kind === 'use').map(g => g.id), at = () => t.side().workspace;
  const quit = async app => { const own = m.windows.filter(w => w.application === app); m.changed(m.windows.filter(w => w.application !== app)); await sleep(60); for (const w of own) m.born(app, w.title, false, { frame: w.frame }); };
  /** Which could not be brought back, until when that is tried again. */
  let refused = false; const again = new Map();
  const DO = {
    workspace: () => t.fromSide({ type: 'workspace', id: any(['w1', 'w2', null]) }), again: () => at() && t.fromSide({ type: 'workspace', id: at() }), restore: () => t.fromSide({ type: 'restore' }),
    row: () => t.fromSide({ type: 'pick', id: row() }), stash: () => t.fromSide({ type: 'assign', id: row(), container: 'stash' }), drag: () => groups().length && t.fromSide({ type: 'assign', id: row(), container: any([...groups(), null]) }), drop: () => m.drop(row(), `1:${any([...groups(), 'rest', 'stash'])}`),
    undo: () => t.toast()?.buttons[0]?.id === 'undo' && t.press('undo'), remove: () => t.fromSide({ type: 'remove', id: any(['w1', 'w2']) }), bring: () => t.fromHome({ type: 'restore', id: any(['w1', 'w2']) }),
    close: () => m.windows.length > 6 && m.shut(any(m.windows).id), opened: () => m.windows.length < 18 && m.born(any(['Google Chrome', 'VS Code', '微信', 'Slack']), any(['', '新的一个', '产品群']), !!pick(2)), dock: () => m.front(any(m.windows).id),
    minimize: () => m.edit(any(m.windows).id, { minimized: true, focused: false }), hidden: () => m.edit(any(m.windows).id, { hidden: true, focused: false }), quit: () => quit(any(m.windows).application),
    ignore: () => t.fromSide({ type: 'ignore', id: row() }), listed: () => t.fromHome({ type: 'listed', id: `app:${any(['wechat', 'chrome', 'files', 'vscode'])}` }), titled: () => t.fromHome({ type: 'ignore', app: null, text: any(['竞品', '方案']) }), still: () => t.fromHome({ type: 'app', id: any(['wechat', 'chrome']), what: 'move', on: !!pick(2) }),
    limit: () => at() && t.fromHome({ type: 'edit', id: at(), box: any(groups()), change: { what: 'limit', capacity: any([null, 1, 2]), overflow: any(['stack', 'stash', 'unassigned']) } }), group: () => at() && t.fromHome({ type: 'edit', id: at(), box: any(groups()), change: any([{ what: 'remove' }, { what: 'take', kind: 'browse' }, { what: 'take', app: 'feishu' }, { what: 'drop', key: 'rule:chrome:' }]) }),
    displays: () => { m.screens = m.screens.length > 1 ? [SCREEN('1')] : [SCREEN('1'), SCREEN('2', 1500)]; m.signal('displays'); }, refuse: () => { refused = true; for (const key of Object.keys(m.fail)) if (key.startsWith('show:')) again.set(key.slice(5), Date.now() + 6000); m.fail = pick(2) ? { [`${any(['hide', 'show', 'set_frames', 'activate'])}:${any(m.windows).id}`]: any(['application_busy', 'window_fullscreen', 'accessibility_failed']) } : {}; },
    show: () => t.fromSide({ type: 'group', group: any(['use', 'app', 'none']) }), pause: () => t.fromHome({ type: 'set', what: 'reposition', on: !!pick(2) }),
  };
  /** Not on the lists because the user does not want it there. */
  const unlisted = w => w.role === 'dialog' || (t.kept('wm.apps') ?? []).some(a => !a.show && { wechat: '微信', chrome: 'Google Chrome', files: '访达', vscode: 'VS Code' }[a.id] === w.application || (!a.show && a.id === { 飞书: 'feishu', Obsidian: 'obsidian', ChatGPT: 'chatgpt', Claude: 'claude', 终端: 'terminal', Medeo: 'medeo', Slack: 'slack' }[w.application])) || (t.kept('wm.ignore') ?? []).some(r => w.title.includes(r.title));
  const wrong = () => {
    const ids = t.rows().map(r => r.id), view = t.side(), aside = new Set(view.groups.filter(g => g.kind === 'stash').flatMap(g => g.rows.map(r => r.id))), twice = ids.filter((id, i) => ids.indexOf(id) !== i), lost = m.windows.filter(w => !unlisted(w) && !ids.includes(w.id)), gone = m.windows.filter(w => w.parked && unlisted(w) && w.role !== 'dialog' && !m.fail[`show:${w.id}`] && !((again.get(w.id) ?? 0) > Date.now())), front = m.windows.find(w => w.focused);
    return [twice.length && `twice: ${twice}`, lost.length && `not listed: ${lost.map(w => w.id)}`, gone.length && `hidden and not listed: ${gone.map(w => w.id)}`, front?.parked && `the keyboard is in ${front.id}`,
      view.workspace && !view.workspaces.some(w => w.id === view.workspace) && `${view.workspace} is shown and was deleted`, !view.workspace && !refused && m.windows.some(w => w.parked && !aside.has(w.id)) && 'hidden without a workspace'].filter(Boolean).join('; ');
  };
  for (let i = 0; i < steps; i++) {
    const what = any(Object.keys(DO)); await DO[what](); log.push(what); await sleep(30 + pick(60));
    // What is under way may take a moment.
    for (let n = 0; n < 60 && wrong(); n++) await sleep(20);
    if (wrong()) assert.fail(`seed ${seed}, step ${i + 1}: ${wrong()}\n${log.join(' ')}\n${JSON.stringify(m.windows.filter(w => w.parked).map(w => [w.id, w.title]))}`);
  }
  m.fail = {};
  if (pick(2)) return;
  t.fromHome({ type: 'off' }); await until(() => !m.windows.some(w => w.parked), `all of them to be back (seed ${seed}: ${log.join(' ')})`); await sleep(400); assert.deepEqual(m.windows.filter(w => w.parked).map(w => w.id), [], `they stay (seed ${seed}: ${log.join(' ')})`);
});
