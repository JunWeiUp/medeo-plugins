// Window Management: the windows of every app in a sidebar at the left edge, under ⌘Tab, by a few letters or a number; and workspaces that
// have them all in their places. Medeo observes the windows, moves them and takes the keys over (its `window_management` capability);
// this plugin decides what is shown, where things go, and when. Everything is put together in src/app.ts.
import { definePlugin } from '@one2x/medeo-plugin-sdk';
import { run } from './src/app.ts';

let app: ReturnType<typeof run> | undefined;
export const { activate, deactivate } = definePlugin({ activate(context) { app = run(context); }, deactivate() { app?.stop(); app = undefined; } });
