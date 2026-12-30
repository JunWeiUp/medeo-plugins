import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { check, record } from './record-windows.mjs';
import { anonymizer, recorder } from './window-recorder/anonymize.ts';
import { KNOWN } from '../plugins/window-switcher/src/apps.ts';

const win = (id, application, application_id, title, more = {}) => ({ id, title, application, application_id, application_path: `/Users/miller/${application}.app`, bundle_id: application_id, frame: { x: 1, y: 2, width: 3, height: 4 }, display_id: '69', minimized: false, fullscreen: false, hidden: false, focused: false, ...more });
const NAMES = KNOWN.map(a => a.names[0]);

test('nothing of a title, a path, a document or an app nobody knows is left', () => {
  const { window, screen } = anonymizer();
  const list = [
    win('t-1', 'Google Chrome', 'com.google.Chrome', '(3) Salary of Ms Miller - Google Chrome'), win('t-2', 'Google Chrome', 'com.google.Chrome', 'Salary of Ms Miller - Google Chrome'),
    win('t-3', 'MillerTool', 'com.miller.tool', 'Secret plan — Budget', { document_key: 'abc123' }), win('t-4', 'Code', 'code-1a2b3c4d', '● salary.xlsx - miller - Visual Studio Code', { class_name: 'Chrome_WidgetWin_1' }),
    win('t-5', 'Google Chrome', 'com.google.Chrome', 'Picture in Picture'), win('t-6', 'Millers', 'millers-aabbccdd', ''),
  ].map(window);
  assert.deepEqual(list.map(w => w.title), ['(1) Title 1 - Google Chrome', 'Title 1 - Google Chrome', 'Title 2 — Title 3', '● Title 4 - Title 5 - Visual Studio Code', 'Picture in picture', '']);
  assert.deepEqual(list.map(w => [w.application, w.application_id]), [['Google Chrome', 'com.google.Chrome'], ['Google Chrome', 'com.google.Chrome'], ['App 1', 'com.example.app1'], ['Visual Studio Code', 'code-00000001'], ['Google Chrome', 'com.google.Chrome'], ['App 2', 'app2-00000000']]);
  const text = JSON.stringify([list, screen({ id: '69', uuid: '37D8832A-2D66', name: "Miller's Display", primary: true, scale: 2, frame: {}, visible_frame: {} })]);
  assert.ok(!/miller|salary|secret|budget|abc123|37D8|Users/i.test(text), text);
});

test('only what changed is written down', () => {
  let t = 100; const r = recorder(() => t), a = win('a', 'Notes', 'com.apple.Notes', 'One'), b = win('b', 'Notes', 'com.apple.Notes', 'Two');
  r.see([a, b], [{ id: '69', uuid: 'u', name: 'x', primary: true, scale: 1, frame: {}, visible_frame: {} }]); t += 50;
  r.see([a, b]); r.see([{ ...a, title: 'Three' }, b]); t += 50; r.see([b]);
  assert.deepEqual(r.events.map(e => [e.at, e.windows?.map(w => w.id), e.gone, e.order, e.screens?.length]), [[0, ['w1', 'w2'], undefined, ['w1', 'w2'], 1], [50, ['w1'], undefined, undefined, undefined], [100, undefined, ['w1'], ['w2'], undefined]]);
});

test('a recording is read in parts, and one with a title in it is refused', async () => {
  const parts = [{ events: [{ at: 0, windows: [{ title: 'Title 1 - Google Chrome' }] }], more: true }, { events: [{ at: 5, gone: ['w1'] }], more: false }], ran = [];
  const recording = await record({ run: async command => { ran.push(command); return command === 'recorder.read' ? parts.shift() : { ok: true }; }, stop: async () => {}, system: 'mac' });
  assert.deepEqual([ran, recording.events.length, recording.source], [['recorder.start', 'recorder.stop', 'recorder.read', 'recorder.read'], 2, 'recorded']);
  assert.ok(check(recording, NAMES));
  for (const title of ['Salary', 'Title 1 - Salary', '(1) Salary - Google Chrome']) assert.throws(() => check({ events: [{ windows: [{ title }] }] }, NAMES), /nothing was written/);
});

test('no recording in the repository has a title in it', async () => {
  const folder = new URL('../plugins/window-switcher/tests/recordings/', import.meta.url), { default: quirks } = await import('../plugins/window-switcher/src/quirks.json', { with: { type: 'json' } });
  for (const file of await readdir(folder)) assert.ok(check(JSON.parse(await readFile(new URL(file, folder), 'utf8')), [...NAMES, ...quirks.quirks.flatMap(q => q.float ?? [])]), file);
});
