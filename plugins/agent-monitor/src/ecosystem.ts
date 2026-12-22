// Official Medeo Plugin Ecosystem bridge: discovers sibling official plugins and orchestrates safe cross-plugin actions.
// Note: `plugins.suggestInstall` is UI-only in Medeo Host; worker calls return `{ ok: false, missingPlugin }` so UI prompts install.
import { plugins } from '@one2x/medeo-plugin-sdk';
import {
  OFFICIAL_PLUGIN_IDS,
  type CleanerCategory,
  type EcosystemPluginInfo,
  type OfficialPluginId,
  type WindowRingAction,
} from './types.ts';

export const OFFICIAL_PLUGIN_META: Record<OfficialPluginId, { defaultName: string }> = {
  'app.medeo.mac-cleaner': { defaultName: 'Mac Cleaner' },
  'app.medeo.window-ring': { defaultName: 'Window Ring' },
  'app.medeo.clipboard': { defaultName: 'Clipboard' },
  'app.medeo.netdisk': { defaultName: 'Netdisk' },
  'app.medeo.screenshot': { defaultName: 'Screenshot & Recorder' },
  'app.medeo.launcher': { defaultName: 'Launcher' },
};

export function emptyEcosystem(): Record<OfficialPluginId, EcosystemPluginInfo> {
  const out = {} as Record<OfficialPluginId, EcosystemPluginInfo>;
  for (const id of OFFICIAL_PLUGIN_IDS) {
    out[id] = {
      id,
      name: OFFICIAL_PLUGIN_META[id].defaultName,
      installed: false,
      hasUi: false,
      commands: [],
    };
  }
  return out;
}

export async function refreshEcosystem(): Promise<Record<OfficialPluginId, EcosystemPluginInfo>> {
  const map = emptyEcosystem();
  const list = await plugins.commands().catch(() => []);
  for (const item of list) {
    if (!(item.id in map)) continue;
    const id = item.id as OfficialPluginId;
    map[id] = {
      id,
      name: item.name || map[id].name,
      installed: true,
      hasUi: Boolean(item.has_ui),
      commands: item.commands.map(c => c.id),
    };
  }
  return map;
}

export interface EcosystemResult {
  ok: boolean;
  missingPlugin?: OfficialPluginId;
  cancelled?: boolean;
  error?: string;
}

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Opens Mac Cleaner focused on the relevant Agent / project / disk analysis view (v1.8.0+), falling back to `plugins.open`. */
export async function invokeMacCleaner(
  eco: Record<OfficialPluginId, EcosystemPluginInfo>,
  opts: { category?: CleanerCategory; path?: string },
): Promise<EcosystemResult> {
  const id: OfficialPluginId = 'app.medeo.mac-cleaner';
  const info = eco[id];
  if (!info?.installed) return { ok: false, missingPlugin: id };
  try {
    await plugins.open(id);
    if (info.commands.includes('cleaner.inspect')) {
      await pause(160);
      await plugins.run(id, 'cleaner.inspect', {
        ...(opts.category ? { category: opts.category } : {}),
        ...(opts.path ? { path: opts.path } : {}),
        rescan: true,
      });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Focuses a target macOS App via caller callback, then snaps it cleanly using Window Ring's `window-ring.apply`. */
export async function invokeWindowRingLayout(
  eco: Record<OfficialPluginId, EcosystemPluginInfo>,
  layout: WindowRingAction,
  focusTargetApp: () => Promise<boolean>,
): Promise<EcosystemResult> {
  const id: OfficialPluginId = 'app.medeo.window-ring';
  const info = eco[id];
  if (!info?.installed) return { ok: false, missingPlugin: id };
  try {
    await focusTargetApp();
    // Allow macOS WindowServer to complete frontmost app activation before Window Ring queries the focused window.
    await pause(220);
    await plugins.run(id, 'window-ring.apply', { action: layout });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Triggers Screenshot & Recorder's 120Hz Issue Recording (`screenshot.record-issue`) to capture a stalled/failing Agent. */
export async function invokeScreenshotRecordIssue(
  eco: Record<OfficialPluginId, EcosystemPluginInfo>,
): Promise<EcosystemResult> {
  const id: OfficialPluginId = 'app.medeo.screenshot';
  const info = eco[id];
  if (!info?.installed) return { ok: false, missingPlugin: id };
  const cmd = info.commands.includes('screenshot.record-issue')
    ? 'screenshot.record-issue'
    : info.commands.includes('screenshot.record')
      ? 'screenshot.record'
      : null;
  try {
    if (cmd) await plugins.run(id, cmd);
    else await plugins.open(id);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function invokeOpenPlugin(
  eco: Record<OfficialPluginId, EcosystemPluginInfo>,
  id: OfficialPluginId,
): Promise<EcosystemResult> {
  const info = eco[id];
  if (!info?.installed) return { ok: false, missingPlugin: id };
  try {
    await plugins.open(id);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
