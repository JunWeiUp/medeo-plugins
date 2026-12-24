import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));

// Medeo starts an on-demand plugin when its shortcut is pressed. Only one that runs from launch
// stays stopped when the user stops it.
test('Launcher runs from launch, so that its shortcut works only while it runs', () => {
  assert.deepEqual(manifest.activation_events, ['onStartup']);
  assert.deepEqual(manifest.contributes.keybindings, [{ command: 'launcher.toggle', key: 'Alt+Space' }]);
});
