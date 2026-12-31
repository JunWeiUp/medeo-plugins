// Launching a workspace on a clock of its own (feature 26, WF-4): what is opened when, where each window goes, and who has the keyboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { F, L, R, near, ownId, stages, studio } from './studio.mjs';

test('one app after the other, the main group first; each window goes to its place when it comes, and the rest goes out of sight with the first of them (B22, WF-4)', async () => {
  const w = await studio({ apps: { Devy: { titles: ['x.ts'], ms: 500 }, Webby: { titles: ['Docs'], ms: 2500 } }, start: w => { w.open('Notey', 'todo', { frame: F(700) }); w.open('Findy', 'Downloads', { frame: F(900), focused: true }); } }), notes = w.of('todo'), finder = w.of('Downloads');
  await w.launch(); assert.deepEqual([w.now(), w.current(), notes.parked], [[false, '0/2', 'Devy : opening', 'Webby : waiting'], 'w1', false]);
  await w.pass(2200); assert.deepEqual([w.of('x.ts').frame, near(w.of('x.ts').frame, R), notes.parked, w.now()], [R, true, true, [false, '1/2', 'Devy : done', 'Webby : expecting']]); assert.equal(w.over, undefined);
  await w.pass(4000); assert.deepEqual([w.of('Docs').frame, w.view, w.over.undo, w.opened], [L, undefined, true, [['Devy'], ['Webby']]]); assert.deepEqual([stages(w, 'Webby'), stages(w, 'Devy')], Array(2).fill(['waiting', 'opening', 'expecting', 'done']));
  assert.deepEqual([w.focus(), finder.parked], ['x.ts', true], 'nobody has touched anything: the main group has the keyboard, and the window that was in use goes with the others');
  await w.keeper.undo(w.windows); assert.deepEqual([notes.parked, finder.parked, w.current(), w.of('Docs').frame.x !== 0], [false, false, null, true], 'undone at once'); assert.deepEqual(w.errors, []);
});
test('the user goes on in a window: the others still go to their places, and an app that comes forward by itself gives the keyboard back (R8, SM16, add. 14.6)', async () => {
  const w = await studio({ apps: { Devy: { titles: ['x.ts'], ms: 300 }, Webby: { titles: ['Docs'], ms: 3000, forward: true } } }), finder = w.of('Downloads');
  await w.launch(); await w.pass(2000); w.click(w.of('x.ts')); for (let i = 0; i < 30; i++) { await w.pass(200); w.type(); if (w.of('Docs')) assert.ok(w.focus() === 'x.ts' || w.clock % 400, 'back at once'); }
  assert.deepEqual([w.focus(), w.of('Docs').frame, w.view, finder.parked], ['x.ts', L, undefined, true]);
  // One that was working elsewhere all the time stays there, and so does its window.
  const v = await studio({ apps: { Devy: { titles: ['x.ts'], forward: true }, Webby: { titles: ['Docs'], forward: true } } }); await v.launch(); for (let i = 0; i < 25; i++) { await v.pass(200); v.type(); } assert.deepEqual([v.focus(), v.of('Downloads').parked, v.over.undo], ['Downloads', false, true]);
});
test('who clicks a window that has just come is there because he wants to be', async () => {
  const w = await studio({ apps: { Devy: { titles: ['x.ts'] }, Webby: { titles: ['Docs'], ms: 600 } } }); await w.launch(); await w.pass(300); w.type(); await w.pass(1000); w.click(w.of('Docs')); await w.pass(3000); assert.equal(w.focus(), 'Docs');
});
test('an app that does not open all of its windows again: what it did open does, and nobody waits for the rest', async () => {
  const w = await studio({ apps: { Webby: { titles: ['Start'] }, Devy: { titles: ['x.ts'] } }, start: w => { w.open('Webby', 'Docs'); w.open('Webby', 'Mail'); w.open('Findy', 'Downloads', { focused: true }); } });
  for (const o of w.windows.filter(o => o.application === 'Webby')) w.recog.place(o, 'w1', { container: 'web', by: 'rule', at: w.clock }); await w.wait(500); await w.quit('Webby'); await w.wait(6000); assert.equal(w.items().length, 3);
  await w.launch(); await w.pass(3000); assert.deepEqual([w.view.total, w.of('Start').frame], [3, L]); await w.pass(6000); assert.deepEqual([w.view, w.items().length], [undefined, 0]);
});
test('stopped: no other app is opened, what is there stays, and what was opened already still goes to its place (table 7-3)', async () => {
  const w = await studio({ apps: { Devy: { titles: ['x.ts'], ms: 2000 }, Webby: { titles: ['Docs'] } } }); await w.launch(); await w.pass(100); await w.engine.stop(); assert.deepEqual([w.view, w.over.stopped, w.tries.length], [undefined, true, 2]); await w.pass(5000); assert.deepEqual([w.opened, w.of('x.ts').frame, w.engine.active()], [[['Devy']], R, false]);
});
test('gone on to another workspace: nothing else is opened, and what still comes does not get in the way (B21)', async () => {
  const w = await studio({ apps: { Devy: { titles: ['x.ts'], ms: 2500 }, Webby: { titles: ['Docs'] } }, start: w => { w.open('Maily', 'inbox'); w.open('Findy', 'Downloads', { focused: true }); } }); await w.launch(); await w.pass(600); w.course++; await w.go('w2'); await w.pass(4000);
  assert.deepEqual([w.opened, w.of('x.ts').parked, w.of('inbox').parked, w.view, w.current()], [[['Devy'], ['Webby']].slice(0, w.opened.length), true, false, undefined, 'w2']); assert.ok(w.opened.length <= 2);
  await w.keeper.showAll(w.windows); assert.deepEqual(w.hid(), [], 'and it comes back like any other');
});
test('some of it is open: that is in front at once, and only the rest is opened; what the user has moved meanwhile stays where they put it', async () => {
  const w = await studio({ apps: { Webby: { titles: ['Docs'], ms: 1500 } }, start: w => { w.open('Maily', 'inbox'); w.open('Devy', 'x.ts', { frame: F(1) }); w.windows[1].focused = true; } }); await w.launch('w1', w.items(), true); assert.deepEqual([w.of('x.ts').frame, w.focus(), w.of('inbox').parked, w.opened], [R, 'x.ts', true, [['Webby']]]);
  await w.pass(500); w.of('x.ts').frame = F(333); await w.pass(5000); assert.deepEqual([w.of('x.ts').frame, w.of('Docs').frame, w.view], [F(333), L, undefined]);
});
test('something is opened with an app that has windows already: it need not get one of its own, and one it gets goes to its place', async () => {
  const open = { want: { id: 'open:dev:x', container: 'dev', app: ownId('Devy'), title: 'notes.md' }, stage: 'waiting', targets: ['t1'], tried: 0, maybe: [] }, start = w => { w.open('Devy', 'x.ts', { focused: true }); w.open('Webby', 'Docs'); };
  const w = await studio({ apps: { Devy: { titles: [] } }, start }); await w.launch('w1', [structuredClone(open)], true); await w.pass(5500); assert.deepEqual([w.opened, w.view], [[['Devy', 't1']], undefined]);
  const v = await studio({ apps: { Devy: { titles: ['notes.md'] } }, start }); await v.launch('w1', [structuredClone(open)], true); await v.pass(3500); assert.deepEqual([v.of('notes.md').frame, v.view], [R, undefined]);
});
test('without "put back by itself" the windows stay where they open, and it is over all the same (R16)', async () => { const w = await studio({ apps: { Devy: { titles: ['x.ts'] }, Webby: { titles: ['Docs'] } } }); w.reposition = false; await w.launch(); await w.pass(4000); assert.deepEqual([w.view, w.moved() > 0 && near(w.of('Docs').frame, L), w.of('Downloads').parked], [undefined, false, true]); });
