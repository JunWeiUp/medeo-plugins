// The recorder: a plugin for developers, loaded by scripts/record-windows.mjs and never published. Titles are gone before
// anything is kept (./anonymize.ts), and what is kept is gone when the recording was read or the plugin stops.
import { definePlugin, events, operations, windowManagement } from '@one2x/medeo-plugin-sdk';
import type { ManagedScreen } from '@one2x/medeo-plugin-sdk';
import { recorder, type Screen, type Seen } from './anonymize.ts';

const MOST = 5000, PART = 48_000;
let recording: ReturnType<typeof recorder> | undefined, running = false, read = 0;
const screens = async () => operations.wait<ManagedScreen[]>(await windowManagement.screens()) as Promise<Screen[]>;
async function look(displays: boolean): Promise<void> {
  if (!running || !recording) return;
  const { state, windows } = await windowManagement.list();
  if (state === 'ready' && recording.events.length < MOST) recording.see(windows as Seen[], displays ? await screens() : undefined);
}
export const { activate, deactivate } = definePlugin({
  activate(context) {
    context.commands.register('recorder.start', async () => { recording = recorder(() => Date.now()); running = true; read = 0; await look(true); return { ok: true }; });
    context.commands.register('recorder.stop', async () => { running = false; return { events: recording?.events.length ?? 0 }; });
    context.commands.register('recorder.read', async () => {
      const part = []; let size = 0;
      while (recording && read < recording.events.length && (size += JSON.stringify(recording.events[read]).length) < PART) part.push(recording.events[read++]);
      const more = !!recording && read < recording.events.length;
      if (!more) recording = undefined;
      return { events: part, more };
    });
    for (const channel of ['windows', 'displays'] as const) context.subscriptions.push({ dispose: events.onSignal(channel as 'windows', () => look(channel === 'displays')) });
  },
  deactivate() { running = false; recording = undefined; },
});
