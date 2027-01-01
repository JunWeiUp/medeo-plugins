// An app whose windows Medeo is not to move (B25, SM20): a workspace is launched. And moving windows by itself is turned off altogether.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until, win } from './host.mjs';
import { STAYS, TALK, USE, boot, ends, launch, touched } from './launching.mjs';
import { ARRANGED, VIDEO, saved } from './preview-scenes.mjs';

test('a workspace is launched: its window is opened, but not moved (SM20)', () => plugin({ ...boot({ opens: TALK }, [VIDEO]), storage: { ...saved(USE, [VIDEO], null), 'wm.apps': STAYS } }, async t => {
  await until(() => t.side()?.launch, 'the workspaces'); await launch(t, 'w2'); await ends(t); await until(() => t.medeo.count('window_management.set_frames') && t.rows().some(r => r.name === '微信'), 'the windows'); assert.deepEqual(touched(t.medeo, '微信'), []);
}));
test('paused from the line that says what was moved: nothing moves by itself any more, and the sidebar says so until it is turned on again (B25, table 7-4)', () => plugin({ storage: saved(USE, undefined, 'w1'), windows: ARRANGED({ win, W: 1500, H: 980 }), bare: [] }, async t => {
  await until(() => t.side(), 'the sidebar'); await sleep(200); t.medeo.born('Obsidian', '别的笔记 - Obsidian'); t.medeo.shut('gpt'); await sleep(400); t.medeo.born('ChatGPT', '新对话');
  await until(() => t.toastText() === '挪了 1 个窗口', 'the line'); t.press('pause'); await until(() => t.side().chip?.kind === 'still', 'the sidebar to say so'); const n = t.medeo.count('window_management.set_frames');
  t.medeo.shut('cl'); await sleep(400); t.medeo.born('Claude', '方案评审'); await sleep(1800); assert.equal(t.medeo.count('window_management.set_frames'), n);
  t.fromSide({ type: 'chip', what: 'reposition' }); await until(() => !t.side().chip, 'it to be on again');
}));
