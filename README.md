# Medeo Plugins

[简体中文](README.zh-CN.md)

Source for the Medeo desktop plugins. Each plugin lives in `plugins/<name>/` and builds with the public
[`@one2x/medeo-plugin-sdk`](https://www.npmjs.com/package/@one2x/medeo-plugin-sdk) and
[`@one2x/medeo-plugin-cli`](https://www.npmjs.com/package/@one2x/medeo-plugin-cli).

| Plugin | ID | Runtime | What it does |
|---|---|---|---|
| [Agent Monitor](plugins/agent-monitor) | `app.medeo.agent-monitor` | node | Live AI Agent control plane & floating Dynamic Island: multi-AAA sessions, process trees, IP/IPv6 anti-ban guard, worktrees, crons, SSH/Tailscale nodes, and one-click actions across official plugins |
| [Clipboard](plugins/clipboard) | `app.medeo.clipboard` | node | Clipboard history for text, rich text, images and files |
| [Launcher](plugins/launcher) | `app.medeo.launcher` | sandbox | ⌥Space search box: apps, calculator, conversions, plugin commands |
| [Mac Cleaner](plugins/mac-cleaner) | `app.medeo.mac-cleaner` | node | Finds caches, logs and leftovers; moves only what you choose to the Trash |
| [Screenshot](plugins/screenshot) | `app.medeo.screenshot` | node | Capture part of the screen and annotate it in place |
| [Window Ring](plugins/window-ring) | `app.medeo.window-ring` | sandbox | Move and resize windows with a ring or keyboard shortcuts |
| [Window Management](plugins/window-switcher) | `app.medeo.window-switcher` | sandbox | Every app's windows in a sidebar at the left edge, under ⌘Tab (Alt+Tab on Windows) and in a search; switches to exactly the one you choose, and keeps sets of windows as workspaces (macOS and Windows, a Medeo later than 0.1.91) |
| [Netdisk](plugins/netdisk) | `app.medeo.netdisk` | sandbox | File manager for Medeo Drive folders: store, take out, drag, rename, delete, sync state (macOS, Medeo 0.1.44+) |
| [Offline Pages](plugins/offline-pages) | `app.medeo.offline-pages` | node | Save complete web pages from Chrome into Medeo Drive and replay `.medeoweb` archives offline |
| [Test Lab](plugins/test-lab) | `app.medeo.test-lab` | sandbox | One tab per permission, for trying every plugin capability |

## Development

Requires Node.js 22.18+ (tests import TypeScript directly).

```bash
npm install
npm run typecheck
npm test
npm run pack                       # all plugins → dist/, signed with a throwaway key
npm run pack -- launcher           # one plugin
npm run pack -- --key /path/outside/repo/key.pem
npx medeo-plugin dev plugins/launcher   # rebuild on change and load into a running Medeo
```

### Working on a plugin you have installed

Nothing has to be uninstalled or installed again (Medeo 0.1.89+):

1. In Medeo's plugin center, open Developers and turn on Developer mode.
2. Here, run `npx medeo-plugin dev plugins/<name>`.
3. The first time, Medeo asks whether to replace the installed plugin; confirm once. From then on every save is live
   within a second or two, without asking.

A development build is signed with this computer's own key and keeps its data apart from the release's. To go back to the
release, stop `dev` with `Ctrl-C` and choose Replace with original on the plugin's card in Discover; its data is still
there. Logs and commands: `npx medeo-plugin logs <plugin id>`, `npx medeo-plugin run <plugin id> <command>`.

### Whose plugin it is

Medeo shows a plugin under the GitHub account that owns `repository` in its `about.json`
(`https://github.com/JunWeiUp/medeo-plugins/…` → `JunWeiUp`). One of Medeo's own adds `"official": true`
there and is shown as "Medeo official" instead; the mark counts only in a package signed with the
official key. Both kinds are published in the same npm organization, `@medeo-plugin`.

Never commit signing keys. Packages signed with a different key than the installed copy are
treated as a different publisher.

Official signed releases are built and published directly from this repository (`JunWeiUp/medeo-plugins`)
via [`.github/workflows/release-plugins.yml`](.github/workflows/release-plugins.yml) to npm
(`@medeo-plugin/plugin-<slug>`). Bump a plugin's `manifest.json` `version` and merge to `main`
(or trigger the workflow manually) to publish. A plugin that changed without a new version is named in the run and stays
as npm has it.

## License

MIT
