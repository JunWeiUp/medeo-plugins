// Another computer of the same account: the Mac in the office of WF-6, with two displays besides its own. For tests and for the preview.
import * as records from '../src/data/records.ts';

/** The account, as the Mac in the office has left it. */
export function office(spaces, more = {}) {
  const shared = { workspaces: spaces, apps: [], ignore: [], learned: [] }, device = { id: 'mac1', name: '办公室的 Mac', system: 'mac', seen: Date.now() - 3600_000 };
  const displays = { configurations: [{ id: 'three', name: '三块屏', used: Date.now() - 86400_000, displays: [{ x: 0, y: 0, width: 1512, height: 945, primary: true }, { x: 1512, y: 0, width: 2560, height: 1440, primary: false }, { x: 4072, y: 0, width: 1920, height: 1080, primary: false }], layouts: { w1: { ai: [0, 0, 0, 100, 100], write: [1, 0, 0, 100, 100], look: [2, 0, 0, 100, 100] } } }], screens: { three: ['a', 'b', 'c'] } };
  return { state: { last_synced_at: 5 }, collections: { workspaces: new Map([...records.toRecords(shared, { device, displays }), ['i', { mark: 'm1' }]]) }, ...more };
}
