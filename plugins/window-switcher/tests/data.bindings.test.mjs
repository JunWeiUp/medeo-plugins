// Which window is which, after it was closed, after its app or Medeo was started again: never one for another (R6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASKING, MOST, match, prune, recognizer } from '../src/data/bindings.ts';
import { book } from '../src/data/catalog.ts';
import { digest } from '../src/text.ts';
import { memory } from './data.mjs';
import { bytes } from './rules.mjs';

const known = book();
const binding = (id, title, more = {}) => ({ id, app: 'chrome', title, osWindow: `old-${id}`, seen: 1000, places: {}, tells: title ? 't' : '', ...more });
const face = (id, title, more = {}) => ({ id, app: 'chrome', key: 'com.google.chrome', doc: '', title, standard: true, how: 'back', ...more });
const pairs = (bindings, faces, options) => Object.fromEntries(match(bindings, faces, b => b.print ? b.print.title : b.title, options));

test('the same id is the same window; an id given out again to another app is not', () => {
  assert.deepEqual(pairs([binding('a', 'x')], [face('old-a', 'something else now')]), { 'old-a': 'a' });
  assert.deepEqual(pairs([binding('a', 'x')], [face('old-a', 'x', { app: 'safari' })]), {});
});
test('the same document, project or title, where both are there exactly once', () => {
  const at = text => ({ qualifier: { kind: 'project', text } });
  assert.deepEqual(pairs([binding('a', 'x', { documentKey: 'd1', tells: 'dt' }), binding('b', 'x', { documentKey: 'd2', tells: 'd' })], [face('1', 'x', { doc: 'd2' }), face('2', 'y', { doc: 'd1' })]), { 1: 'b', 2: 'a' });
  assert.deepEqual(pairs([binding('a', 'app.tsx', { ...at('medeo'), tells: 'qt' }), binding('b', 'main.rs', { ...at('desktop'), tells: 'qt' })], [face('1', 'other.ts', at('medeo')), face('2', 'x', at('Desktop'))]), { 1: 'a', 2: 'b' }, 'another file of the same project');
  assert.deepEqual(pairs([binding('a', 'Docs'), binding('b', 'Mail')], [face('1', 'Mail'), face('2', 'Docs')]), { 1: 'b', 2: 'a' });
});
test('an editor shows another file of the same project: the project counts, and the same file in another project is another window', () => {
  const one = binding('a', 'a.ts', { documentKey: 'file-a', qualifier: { kind: 'project', text: 'one' }, tells: 'dqt' }), of = (text, doc) => ({ qualifier: { kind: 'project', text }, doc });
  assert.deepEqual(pairs([one], [face('1', 'b.ts', of('one', 'file-b'))]), { 1: 'a' });
  assert.deepEqual(pairs([one], [face('1', 'a.ts', of('two', 'file-a'))]), {});
  assert.deepEqual(pairs([binding('a', 'x', { documentKey: 'file-a', tells: 'dt' })], [face('1', 'x', { standard: false })]), {}, 'the same title, but no file any more');
});
test('a project that is opened again is the same window; a document known only by its name need not be', () => {
  const of = (kind, more) => [binding('a', 'x', { qualifier: { kind, text: 'one' }, tells: 'q', closed: 5 })].concat(more ?? []);
  assert.deepEqual(pairs(of('project'), [face('1', 'y', { qualifier: { kind: 'project', text: 'one' }, how: 'new' })]), { 1: 'a' });
  assert.deepEqual(pairs(of('document'), [face('1', 'y', { qualifier: { kind: 'document', text: 'one' }, how: 'new' })]), {});
  assert.deepEqual(pairs(of('document'), [face('1', 'y', { qualifier: { kind: 'document', text: 'one' } })]), {}, 'the user closed it');
  assert.deepEqual(pairs([{ ...of('document')[0], closed: undefined }], [face('1', 'y', { qualifier: { kind: 'document', text: 'one' } })]), { 1: 'a' });
});
test('two windows with one title never change places: none is recognized', () => {
  assert.deepEqual(pairs([binding('a', 'New Tab'), binding('b', 'New Tab')], [face('1', 'New Tab'), face('2', 'New Tab')]), {});
  assert.deepEqual(pairs([binding('a', 'New Tab')], [face('1', 'New Tab'), face('2', 'New Tab')]), {});
  assert.deepEqual(pairs([binding('a', 'New Tab', { tells: '' })], [face('1', 'New Tab')]), {}, 'it had a twin when it was last seen');
});
test('the same name of two documents, or in two projects, is two windows', () => {
  assert.deepEqual(pairs([binding('a', 'README', { documentKey: 'd1', tells: 'dt' })], [face('1', 'README', { doc: 'd2' })]), {});
  assert.deepEqual(pairs([binding('a', 'README', { qualifier: { kind: 'project', text: 'one' }, tells: 't' })], [face('1', 'README', { qualifier: { kind: 'project', text: 'two' } })]), {});
});
test('the only window of an app before is its only window now, but not one that is opened while it runs', () => {
  const only = binding('a', 'Inbox (4)', { tells: 'to' });
  assert.deepEqual(pairs([only], [face('1', 'Sent')]), { 1: 'a' });
  assert.deepEqual(pairs([only], [face('1', 'Sent', { how: 'new' })]), {});
  assert.deepEqual(pairs([only], [face('1', 'Sent')], { standard: new Map([['chrome', 2]]) }), {}, 'windows that come one after the other count together');
  assert.deepEqual(pairs([only], [face('1', 'Sent', { standard: false })]), {});
  const of = text => ({ qualifier: { kind: 'project', text } });
  assert.deepEqual(pairs([{ ...only, ...of('one') }], [face('1', 'Sent', of('two'))]), {}, 'another project is another window (PRD, table 6-2)');
  assert.deepEqual(pairs([{ ...only, ...of('one') }], [face('1', '')]), { 1: 'a' });
});
test('one the user closed: known again by its document or project, not by a title, and never in the way of one that was open', () => {
  const long = binding('a', 'New Tab', { closed: 500 }), open = binding('b', 'New Tab'), file = { documentKey: 'd1', tells: 'dt' };
  assert.deepEqual(pairs([long, open], [face('1', 'New Tab')]), { 1: 'b' });
  assert.deepEqual(pairs([long], [face('1', 'New Tab')]), {});
  assert.deepEqual(pairs([{ ...long, ...file }], [face('1', 'New Tab', { doc: 'd1' })]), { 1: 'a' });
  assert.deepEqual(pairs([{ ...long, ...file }, binding('c', '', { tells: '' })], [face('1', 'New Tab', { doc: 'd1' })]), {}, 'it may be the one that had no document yet');
});
test('from 0.3.0 only a print is known, and the app by its id', () => {
  const old = { ...binding('a', '', { tells: 't' }), app: '', print: { app: 'com.google.chrome', salt: 's', title: digest('s docs'), only: false } };
  assert.deepEqual(pairs([old], [face('1', 'docs', { print: digest('s docs') })]), { 1: 'a' });
  assert.deepEqual(pairs([old], [face('1', 'docs', { key: 'com.apple.safari', app: 'safari', print: digest('s docs') })]), {});
});
test('the oldest go, and none that was seen within ninety days as long as there is room', () => {
  const DAY = 86400_000, all = [binding('a', '', { seen: 0 }), binding('b', '', { seen: 80 * DAY }), ...Array.from({ length: MOST + 20 }, (_, i) => binding(`x${i}`, '', { seen: 95 * DAY + i }))];
  const kept = prune(all, 100 * DAY);
  assert.deepEqual([kept.length, kept.some(b => b.id === 'a'), kept.some(b => b.id === 'x0'), kept[0].id], [MOST, false, false, `x${MOST + 19}`]);
});

// ---------------------------------------------------------------- over time
/** Apps, their windows, and time that passes. Medeo gives new ids whenever a window comes. */
function desk(start = []) {
  const w = { clock: 1_000_000, windows: [], shown: 'w1', rules: {}, there: new Set(['c1', 'c2']), changes: 0, timers: [] };
  let next = 0, made = 0;
  const ports = { now: () => w.clock, id: () => `b${++made}n${w.clock}`, system: 'mac', book: () => known, print: async (text, salt) => digest(`${salt} ${text}`), workspace: () => w.shown, rule: o => w.rules[o.application] ?? null, exists: id => w.there.has(id), later: ms => w.timers.push(ms), changed: () => w.changes++ };
  w.open = (application, title, more = {}) => { const one = { id: `r${++next}`, title, application, application_id: `id.${application}`, application_path: '', bundle_id: '', frame: { x: 0, y: 0, width: 9, height: 9 }, display_id: '1', minimized: false, hidden: false, fullscreen: false, focused: false, role: 'standard', document_key: '', ...more }; w.windows.push(one); return one; };
  w.close = (...gone) => { w.windows = w.windows.filter(o => !gone.includes(o)); };
  w.look = () => w.recog.look(w.windows);
  w.wait = async ms => { for (const end = w.clock + ms; w.clock < end;) { w.clock += 500; await w.look(); } };
  /** Medeo is started again: nothing in memory, new ids. */
  w.restart = async (ids = true) => { const all = structuredClone(w.recog.stored()); if (ids) for (const o of w.windows) o.id = `r${++next}`; w.recog = recognizer(ports, all); await w.look(); };
  w.recog = recognizer(ports, start);
  return w;
}
const id = (w, o) => w.recog.of(o.id)?.id;

test('four hundred windows, each of them in many workspaces: Medeo takes them all the same, and what the user has put somewhere is kept first', async () => {
  const F = { x: 1234, y: 567, width: 1289, height: 1024 }, spaces = Array.from({ length: 20 }, (_, n) => `space${n}`), hand = n => n % 4 === 0;
  // The ones put somewhere by hand are those seen longest ago.
  const all = Array.from({ length: MOST }, (_, n) => binding(`b${n.toString(36)}xyz`, `会议纪要：产品评审与发布计划 ${n}`, { seen: hand(n) ? n : 10_000 + n, before: F, at: F, places: Object.fromEntries(spaces.map(s => [s, { container: 'c1abcdef', by: hand(n) ? 'hand' : 'rule', at: 1_800_000_000_000, area: [0, 50, 100, 50] }])) }));
  const m = memory({ 'wm.state': { format: 1, imported: { at: 1, containers: 0, workspaces: 0, skipped: { containers: 0, parts: [] }, ids: [] } } }), s = m.store(); await s.load(); await s.saveBindings(all);
  const back = (await m.store().load()).bindings, sum = [...m.map.values()].reduce((sum, v) => sum + bytes(v), 0); assert.ok(sum < 512 * 1024, `${sum} bytes`);
  assert.deepEqual([back.filter(b => b.places.space0.by === 'hand').length, back.length > 150], [100, true]); const writes = m.writes; await s.saveBindings(all); assert.equal(m.writes, writes, 'nothing has changed, nothing is written');
  // More than there is room for: a window somebody has put somewhere is not forgotten for one that was only just seen.
  const kept = prune([...all, ...Array.from({ length: 50 }, (_, n) => binding(`n${n}`, 'x', { seen: 20_000 + n }))], 20_000); assert.deepEqual([kept.length, kept.filter(b => b.places.space0?.by === 'hand').length, kept[0].id], [MOST, 100, 'n49']);
});
test('a window that is there gets a binding at once, one that comes gets it once it has its title', async () => {
  const w = desk(), docs = w.open('Chrome', 'Docs');
  await w.look(); await w.wait(1500);
  const first = id(w, docs);
  assert.ok(first);
  const mail = w.open('Chrome', ''); await w.look();
  assert.equal(id(w, mail), undefined);
  mail.title = 'Mail'; await w.wait(1500);
  assert.deepEqual([w.recog.of(mail.id).title, id(w, docs)], ['Mail', first]);
});
test('its title changes, and it is still the same; after a restart it is known by the last one', async () => {
  const w = desk(), docs = w.open('Chrome', 'Docs'), other = w.open('Chrome', 'News'); await w.look(); await w.wait(2000);
  const [a, b] = [id(w, docs), id(w, other)];
  docs.title = 'Docs 2 - Google Chrome'; await w.wait(2000);
  assert.equal(id(w, docs), a);
  await w.restart(); await w.wait(3000);
  assert.deepEqual([id(w, docs), id(w, other)], [a, b]);
});
test('an app that quits and comes back: every window gets its binding again, twins none', async () => {
  const w = desk(), code = w.open('Code', 'a.ts — medeo', { application_id: 'com.microsoft.VSCode' }), other = w.open('Code', 'b.ts — desktop', { application_id: 'com.microsoft.VSCode' }), twins = [w.open('Chrome', 'New Tab'), w.open('Chrome', 'New Tab')];
  await w.look(); await w.wait(2000);
  const before = [code, other].map(o => id(w, o)), twin = twins.map(o => id(w, o));
  for (const o of [...w.windows]) { w.close(o); await w.look(); w.clock += 200; }
  await w.wait(60_000);
  const back = w.open('Code', 'z.ts — desktop', { application_id: 'com.microsoft.VSCode' }), again = w.open('Code', 'a.ts — medeo', { application_id: 'com.microsoft.VSCode' }), tabs = [w.open('Chrome', 'New Tab'), w.open('Chrome', 'New Tab')];
  await w.look(); await w.wait(3000);
  assert.deepEqual([id(w, again), id(w, back)], before, 'by the project, though another file is open');
  assert.ok(tabs.every(o => !twin.includes(id(w, o))));
});
test('an app that asks whether to save each window closes them slowly: all of them were open', async () => {
  const w = desk(), two = [w.open('Notes', 'one'), w.open('Notes', 'two')];
  await w.look(); await w.wait(2000);
  const before = two.map(o => id(w, o));
  w.close(two[0]); await w.wait(30_000); w.close(two[1]); await w.wait(5000);
  const back = [w.open('Notes', 'one'), w.open('Notes', 'two')]; await w.look(); await w.wait(2000);
  assert.deepEqual(back.map(o => id(w, o)), before);
  // Closed by the user, and only much later the app quits.
  w.close(back[0]); await w.wait(120_000); w.close(back[1]); await w.wait(2000);
  const third = w.open('Notes', 'one'); await w.look(); await w.wait(2000);
  assert.ok(!before.includes(id(w, third)));
});
test('a window that may be one that was put somewhere is not decided on, until the user says so or time has passed', async () => {
  const w = desk(), tabs = [w.open('Chrome', 'New Tab'), w.open('Chrome', 'New Tab')];
  await w.look(); await w.wait(2000);
  w.recog.place(tabs[0], 'w1', { container: 'c1', by: 'hand', at: 1 });
  await w.restart(); await w.wait(5000);
  assert.deepEqual([...w.recog.unsure].sort(), tabs.map(o => o.id).sort());
  w.recog.place(tabs[1], 'w1', { container: 'c1', by: 'hand', at: 2 }); await w.look();
  assert.deepEqual([[...w.recog.unsure], w.recog.of(tabs[1].id).places.w1.container], [[tabs[0].id], 'c1']);
  // Where its container is gone, or the rules say the same, there is nothing to be unsure of.
  const v = desk(), two = [v.open('Chrome', 'x'), v.open('Chrome', 'x')]; v.rules.Chrome = 'c1';
  await v.look(); await v.wait(2000); v.recog.place(two[0], 'w1', { container: 'c1', by: 'hand', at: 1 }); await v.restart(); await v.wait(3000);
  assert.equal(v.recog.unsure.size, 0);
});
test('the plugin alone was started again: the windows have the ids they had, and nothing is asked', async () => {
  const w = desk(), docs = w.open('Chrome', 'Docs'), tabs = [w.open('Chrome', 'New Tab'), w.open('Chrome', 'New Tab')];
  await w.look(); await w.wait(2000);
  const before = [docs, ...tabs].map(o => id(w, o));
  await w.restart(false);
  assert.deepEqual([docs, ...tabs].map(o => id(w, o)), before);
  assert.equal(w.recog.live(docs.id).how, 'known');
});
test('dialogs have no binding of their own by themselves; what a container is gone from is forgotten', async () => {
  const w = desk(), docs = w.open('Chrome', 'Docs'), dialog = w.open('Chrome', 'Save?', { role: 'dialog' });
  await w.look(); await w.wait(2000);
  assert.equal(id(w, dialog), undefined);
  w.recog.place(docs, 'w1', { container: 'c1', by: 'hand', at: 1 }); w.recog.place(docs, 'w2', { container: 'c2', by: 'hand', at: 1 });
  w.recog.forget('w1', 'c2'); assert.ok(w.recog.of(docs.id).places.w1);
  w.recog.forget('w1'); assert.deepEqual(Object.keys(w.recog.of(docs.id).places), ['w2']);
});
test('nothing is written while nothing changes', async () => {
  const w = desk(); w.open('Chrome', 'Docs'); w.open('Code', 'x');
  await w.look(); await w.wait(3000); w.changes = 0; await w.wait(120_000);
  assert.equal(w.changes, 0);
});
test('of many windows, opened, renamed, closed and started again at random, not one is taken for another', async () => {
  let seed = 7; const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const NAMES = ['Docs', 'New Tab', 'Mail', 'Untitled', 'Document1', '(2) Chat', 'Chat', ''], APPS = [['Chrome', {}], ['Code', { application_id: 'com.microsoft.VSCode' }], ['Mail', {}]];
  let known = 0;
  for (let round = 0; round < 60; round++) {
    const w = desk(), truth = new Map(); let next = 0;
    /** A window of a project shows one file after the other. The same project is the same window (PRD, table 6-2), so a new one has a
     * project of its own, or that of a window that is open next to it. */
    const title = o => { if (o.project) return `${random(4)}.ts — ${o.project}`; for (;;) { const one = NAMES[random(NAMES.length)]; if (!lost.has(one)) return one; } };
    /** What the windows showed that did not come back with their app, or were closed within the minute before it quit. For a minute one that
     * looks just like it counts as it, and why not. */
    const lost = new Set(), closed = [], lose = o => { for (const text of o.project ? [o.project] : [o.title, ...NAMES.filter(n => n.endsWith('Chat') && o.title.endsWith('Chat'))]) if (text) lost.add(text); };
    /** `me`: which one it is for the user, which the program never gets to see. */
    const open = (was = {}) => {
      const me = was.me ?? `me${++next}`, app = was.app ?? random(3), others = w.windows.filter(o => o.project && !lost.has(o.project)), project = was.me ? was.project : app !== 1 || !random(3) ? undefined : others.length && !random(4) ? others[random(others.length)].project : `project-${me}`;
      const o = w.open(APPS[app][0], '', { ...APPS[app][1], document_key: was.me ? was.document_key : was.title || random(3) ? '' : `doc-${me}` });
      return Object.assign(o, { me, app, project }, { title: was.title ?? title({ project }) });
    };
    const check = () => { for (const o of w.windows) { const b = id(w, o); if (!b) continue; const was = truth.get(b); if (was === undefined) truth.set(b, o.me); else { assert.equal(was, o.me, `round ${round}: ${o.application} "${o.title}"`); known++; } } };
    for (let i = 0; i < 7; i++) open();
    await w.look(); await w.wait(2000); check();
    for (let step = 0; step < 14; step++) {
      const one = w.windows[random(w.windows.length)];
      switch (random(5)) {
        case 0: open(); break;
        // Never the last one of its app: the next only window counts as the same, which nobody could tell better.
        case 1: if (one && w.windows.filter(o => o.app === one.app).length > 1) { w.close(one); closed.push({ ...one, at: w.clock }); } break;
        case 2: if (one) one.title = title(one); break;
        case 3: { // An app quits and comes back with the windows it had, one after the other, in another order, some with a title that comes late. Some do not come, and there is a new one.
          if (!one) break;
          const gone = w.windows.filter(o => o.application === one.application);
          for (const o of closed) if (o.app === one.app && o.at > w.clock - ASKING) lose(o);
          for (const o of gone) if (!o.project && lost.has(o.title)) o.title = `other ${++next}`;
          await w.look();
          for (const o of gone) { w.close(o); await w.look(); w.clock += random(400); }
          await w.wait(2000 + random(4000));
          if (gone.length > 2 && !random(3)) { lose(...gone.splice(random(gone.length), 1)); open({ app: one.app, title: `only now ${next}` }); }
          for (const o of gone.reverse()) { const late = !random(3), again = open(late ? { ...o, title: '' } : o); await w.look(); w.clock += random(900); if (late) { again.title = o.title; await w.look(); } }
          break;
        }
        case 4: await w.wait(1500); await w.restart(); break;
      }
      await w.wait(500 + random(3000)); check();
    }
  }
  assert.ok(known > 2000, `${known} times a window was known again`);
});
