// What 0.3.0 really stored (tests/fixtures/0.3.0/make.mjs wrote it), and a storage to put it into.
import { readFile } from 'node:fs/promises';
import { store } from '../src/data/store.ts';
import { bytes } from './rules.mjs';

export const old = async name => JSON.parse(await readFile(new URL(`./fixtures/0.3.0/${name}.json`, import.meta.url), 'utf8'));
const screen = (id, uuid, x, width, height, primary) => ({ id, uuid, name: uuid, primary, scale: 2, frame: { x, y: 0, width, height }, visible_frame: { x, y: 40, width, height: height - 40 } });
export const LAP = screen('1', '37D8832A-2D66-02CA-B9F7-8F30A301B230', 0, 1500, 980, true), WIDE = screen('2', '9E3C1B52-0C4F-4A61-8E57-5D0C6B1E77AA', 1500, 2560, 1440, false);
export const DEVICE = { id: 'mac1', name: 'Mac', system: 'mac', seen: 1 };
export const context = (more = {}) => ({ now: 1_800_000_000_000, system: 'mac', screens: [LAP], name: n => `工作区 ${n}`, displays: n => `${n} 块屏`, ...more });
/** `failAt`: which write breaks off, as when Medeo is ended right then. */
export function memory(values = {}) {
  const map = new Map(Object.entries(structuredClone(values))), it = { map, writes: 0, failAt: Infinity, keys: [] };
  it.disk = {
    get: async key => structuredClone(map.get(key) ?? null), remove: async key => { map.delete(key); },
    set: async (key, value) => { if (++it.writes >= it.failAt) throw new Error('storage_failed'); if (bytes({ key, value }) > 64 * 1024) throw new Error('request_too_large'); it.keys.push(key); map.set(key, structuredClone(value)); },
  };
  it.store = () => store(it.disk);
  it.migrate = (more = {}, records = []) => it.store().migrate(context(more), DEVICE, async () => records);
  return it;
}
export const entries = records => Object.entries(records).map(([id, fields]) => ({ id, fields }));
