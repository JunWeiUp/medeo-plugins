#!/usr/bin/env node
// Writes down how windows come, change and go on this computer, for the tests of Window Management:
//   node scripts/record-windows.mjs <name> [--channel stg|prd]   → plugins/window-switcher/tests/recordings/<name>.json
// It loads the recorder (scripts/window-recorder) into a Medeo in developer mode, which asks once whether it may. No title leaves
// the recorder: it writes `Title 1` for each. Look at the file before you commit it, and describe in `setup` what the test does.
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const ID = 'app.medeo.window-recorder', repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Whoever changes the recorder and lets a title through is stopped here. */
export function check(recording, names) {
  const known = new Set(names);
  for (const { windows = [] } of recording.events) for (const { title } of windows) {
    const rest = title.replace(/^(?:\(1\+?\)|\[1\+?\]|[●•*])\s*/u, '');
    for (const part of rest.split(/\s+[-–—|·]\s+/)) if (part && !/^(?:Title|App) \d+$/.test(part) && !known.has(part)) throw new Error('A title is in the recording: nothing was written.');
  }
  return recording;
}
/** `run` runs a command of the recorder; `stop` resolves when the recording is over. */
export async function record({ run, stop, system }) {
  await run('recorder.start');
  await stop();
  await run('recorder.stop');
  const events = [];
  for (let more = true; more;) { const part = await run('recorder.read'); events.push(...part.events); more = part.more; }
  return { version: 1, source: 'recorded', system, setup: null, events, expect: null };
}
async function main([name, ...rest]) {
  if (!/^[a-z0-9-]+$/.test(name ?? '')) throw new Error('Usage: node scripts/record-windows.mjs <name> [--channel stg|prd]');
  const cli = path.join(repo, 'node_modules/@one2x/medeo-plugin-cli/cli.mjs');
  const call = async args => (await promisify(execFile)(process.execPath, [cli, ...args, ...rest], { cwd: repo, maxBuffer: 16 * 1024 * 1024 })).stdout;
  const run = async command => { const answer = JSON.parse(await call(['run', ID, command])); return answer?.result ?? answer; };
  await call(['dev', path.join(repo, 'scripts/window-recorder'), '--once', '--no-follow']);
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const recording = await record({ run, stop: () => ask.question('Recording. Do what is to be tested, then press Return. '), system: process.platform === 'win32' ? 'windows' : 'mac' });
    const { KNOWN } = await import('../plugins/window-switcher/src/apps.ts'), { default: quirks } = await import('../plugins/window-switcher/src/quirks.json', { with: { type: 'json' } });
    const file = path.join(repo, 'plugins/window-switcher/tests/recordings', `${name}.json`);
    await writeFile(file, JSON.stringify(check(recording, [...KNOWN.map(a => a.names[0]), ...quirks.quirks.flatMap(q => q.float ?? [])]), null, 1) + '\n', { flag: 'wx' });
    console.log(`${recording.events.length} changes → ${path.relative(repo, file)}`);
  } finally { ask.close(); await call(['stop', ID]).catch(() => {}); console.log('Remove "Window Recorder" in the plugin center when you are done.'); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
