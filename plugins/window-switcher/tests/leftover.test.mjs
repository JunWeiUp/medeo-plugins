// What a launch leaves to the user, on a clock of its own (feature 27, WF-4, table 7-3): what is said when, and what there is to do about it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEV, F, L, R, WEB, near, ownId, space, studio } from './studio.mjs';

test('a window that does not come: said after 15 seconds, also when something else of its app came first; the user can wait for a minute, or leave it (table 7-3)', async () => {
  const w = await studio({ apps: { Devy: { titles: ['x.ts'] }, Webby: { titles: [] } } }), stage = () => w.items && w.view?.rows.find(r => r.name === 'Webby')?.stage;
  await w.launch(); await w.pass(9000); assert.equal(stage(), 'expecting'); w.open('Webby', '登录', { role: 'dialog', frame: F(3) }); await w.pass(9000); assert.equal(stage(), 'expecting', 'a dialog to sign in is no window to work in, but something happens'); await w.pass(7500);
  assert.deepEqual([w.now(), w.view.rows[0].actions], [[true, '1/2', 'Webby : late'], ['wait', 'skip']]); assert.equal(w.over, undefined, 'the list stays');
  await w.engine.press(w.view.rows[0].id, 'wait'); assert.deepEqual(w.now(), [true, '1/2', 'Webby : expecting']); await w.pass(20_000); assert.equal(stage(), 'expecting'); await w.pass(25_000); assert.deepEqual([stage(), w.view.rows[0].actions], ['late', ['again', 'skip']]);
  await w.engine.press(w.view.rows[0].id, 'skip'); assert.deepEqual([w.view, w.tries.length, w.over.stopped], [undefined, 1, false]);
  // It comes after all, while the list is still there.
  const v = await studio({ apps: { Devy: { titles: ['x.ts'] }, Webby: { titles: ['Docs'], ms: 18_000 } } }); await v.launch(); await v.pass(17_500); assert.equal(v.view.rows[0].stage, 'late'); await v.pass(4000); assert.deepEqual([v.view, v.of('Docs').frame], [undefined, L]);
});
test('an app that does not open is tried once more by itself, then it is up to the user; the others are not held up (B23)', async () => {
  const w = await studio({ apps: { Devy: { errors: ['application_launch_failed', 'application_launch_failed'], titles: ['x.ts'] }, Webby: { titles: ['Docs'] } } });
  await w.launch(); await w.pass(6000); assert.deepEqual([w.now(), w.view.rows[0].actions, w.opened], [[true, '1/2', 'Devy : failed'], ['again', 'skip'], [['Devy'], ['Devy'], ['Webby']]]); assert.deepEqual(w.of('Docs').frame, L);
  void w.engine.press(w.view.rows[0].id, 'again'); await w.pass(100); assert.deepEqual(w.now(), [true, '1/2', 'Devy : opening'], 'the list does not go back to all of them'); await w.pass(4000); assert.deepEqual([w.view, w.of('x.ts').frame, w.tries], [undefined, R, []]);
  const once = await studio({ apps: { Devy: { errors: ['application_launch_failed'], titles: ['x.ts'] } } }); await once.launch(); await once.pass(6000); assert.deepEqual([once.view, once.of('x.ts').frame], [undefined, R], 'the second time it did');
});
test('not installed, or nobody knows which app it is here: nothing is tried, and it is said at once', async () => {
  const w = await studio({ apps: { Webby: { titles: ['Docs'] } } }), items = w.items(); items.find(i => i.want.app === ownId('Devy')).stage = 'absent'; await w.launch('w1', items); await w.pass(4000); assert.deepEqual([w.now(), w.opened], [[true, '1/2', 'Devy : absent'], [['Webby']]]); assert.deepEqual(w.view.rows[0].actions, ['skip'], 'without a page there is nothing to download');
  const want = await w.engine.press(w.view.rows[0].id, 'get'); assert.equal(want.app, ownId('Devy'), 'whoever asked opens the page'); await w.engine.later(); assert.deepEqual([w.view, w.tries], [undefined, [want.id]]);
});
test('two windows nobody can tell apart: neither is moved, the user says which one it is, and then it is known (R6, SM17, add. 14.8)', async () => {
  const spaces = [space('w1', { ...WEB, priority: 'side' }, { ...DEV, priority: 'main' })], w = await studio({ spaces, apps: { Webby: { titles: ['New Tab', 'New Tab'] }, Devy: { titles: ['x.ts'] } }, start: w => { w.open('Webby', 'New Tab'); w.open('Webby', 'New Tab'); w.open('Findy', 'Downloads', { focused: true }); } });
  w.put(w.windows.find(o => o.application === 'Webby'), 'dev'); await w.wait(500); await w.quit('Webby'); await w.wait(6000);
  await w.launch(); await w.pass(5000); const rows = w.view.rows.filter(r => r.stage === 'unsure'), [a, b] = w.windows.filter(o => o.application === 'Webby'); assert.deepEqual([rows.length, rows[0].title, rows[0].wanted, rows[0].actions], [2, 'New Tab', 'New Tab', ['this']]); assert.ok([a, b].every(o => !near(o.frame, L) && !near(o.frame, R)), 'neither was moved');
  await w.engine.press(rows[0].id, 'this', b.id); await w.pass(3000); assert.deepEqual([b.frame, w.recog.of(b.id).places.w1.container], [R, 'dev']); await w.pass(4000); assert.deepEqual([w.view, a.frame], [undefined, L], 'the other one is an ordinary window');
});
