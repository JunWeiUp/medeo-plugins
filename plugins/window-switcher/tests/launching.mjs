// What the tests of launching have in common: a computer that was just started, with nothing open but the Finder.
import { until, win } from './host.mjs';
import { WRITING, saved } from './preview-scenes.mjs';

export const USE = { sides: { u1: { group: 'use', range: 'all', pinned: true } } }, OPENS = { 'VS Code': ['app.tsx — medeo'], Obsidian: ['方案笔记 - Obsidian'], 'Google Chrome': ['对象状态 SSOT - Google Chrome'] };
export const boot = (more = {}, spaces = [WRITING], here = {}) => ({ storage: saved({ ...USE, ...here }, spaces, null), windows: [win('fd', '访达', '下载', { focused: true })], bare: [], opens: OPENS, ...more });
export const front = t => t.medeo.windows.find(w => w.focused)?.id, of = (t, app) => t.medeo.windows.find(w => w.application === app), started = t => (t.medeo.started ?? []).map(([app]) => app);
export const row = (t, name) => t.launch()?.rows.find(r => r.name === name), group = (t, name) => t.side().groups.find(g => g.name === name)?.rows ?? [];
export const shown = t => until(() => t.side()?.launch && t.side().workspaces[0].count === 5, 'the workspaces');
export const launch = async (t, id = 'w1') => { t.fromSide({ type: 'workspace', id }); await until(() => t.launch(), 'the panel'); };
export const left = t => until(() => t.launch()?.over, 'what is left'), ends = (t, line = '窗口已排好') => until(() => !t.shows('launch') && t.toastText() === line, 'the end');
/** WeChat is left where it is; the workspace has it and Medeo. */
export const STAYS = [{ id: 'wechat', show: true, move: false, pauseKeys: false, names: {}, builtin: true }], TALK = { Medeo: ['秋日短片 · 分镜'], 微信: ['产品群'] };
/** Its windows that were moved or hidden. */
export const touched = (medeo, app) => ['set_frames', 'hide'].flatMap(n => medeo.args(`window_management.${n}`)).flatMap(a => a.ids ?? a.items.map(i => i.id)).filter(id => id.endsWith(`-${app}`));
