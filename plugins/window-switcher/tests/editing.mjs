// What the tests of the page about workspaces have in common.
import { until } from './host.mjs';
export const at = t => t.view()?.spaces.at, box = (t, id) => at(t).boxes.find(b => b.id === id), last = (t, type) => t.seen.filter(m => m.to === 'home' && m.type === type).at(-1);
/** From the sidebar to the page about this workspace, as its menu does. */
export const editing = async (t, id) => { await until(() => t.side(), 'the sidebar'); t.fromSide({ type: 'edit', id }); await until(() => t.shows('home') && at(t)?.id === id, 'the page'); };
export const edit = (t, change, container) => t.fromHome({ type: 'edit', id: at(t).id, ...(container ? { box: container } : {}), change });
