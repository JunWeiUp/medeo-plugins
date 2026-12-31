// The search in the whole plugin, and the letters it learns (features 13 and 15).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN, plugin, sleep, until } from './host.mjs';
import { saved } from './preview-scenes.mjs';

test('the search is on every display, and one of them has the keyboard, with Latin letters; Esc brings everything back (B11, SM32)', () => plugin({ screens: [SCREEN('1'), SCREEN('2', 1500)], pointer: { x: 1800, y: 300, modifiers: [] }, bare: ['日历'] }, async t => {
  assert.deepEqual(t.medeo.watch.chords.find(c => c.id === 'find'), { id: 'find', keys: 'Control+Space' });
  await t.find(); await until(() => t.shows('panel-2') && t.medeo.input === 'latin', 'both panels');
  assert.deepEqual([1, 2].map(n => [t.medeo.opened.get(`panel-${n}`).focusable, t.panel(n).here, t.panel(n).field]), [[false, false, true], [true, true, true]]);
  assert.deepEqual(t.results(), ['vs1', 'vs2', 'ob', 'ch1', 'ch2', 'gpt', 'cl', 'wx', 'fs', 'fd', 'zs', 'md', 'app:com.apple.iCal'], 'everything there is, the last used first, apps without a window last');
  await t.type('hyjy'); assert.deepEqual([t.results(1), t.results(2)], [['fs'], ['fs']]);
  t.fromPanel({ type: 'cancel' }, 2); await until(() => !t.shows('panel-1') && !t.shows('panel-2') && t.medeo.input === 'user', 'the panels to go');
  assert.deepEqual(t.activated(), []);
}));
test('letters, arrows, Return: exactly the chosen window comes; nothing found says so', () => plugin({}, async t => {
  await t.find(); await t.type('vm'); assert.deepEqual(t.results(), ['vs1', 'vs2']);
  t.fromPanel({ type: 'step', by: 1 }); await until(() => t.last('panel-1', 'at')?.at === 1, 'the next row'); t.fromPanel({ type: 'commit' });
  await until(() => t.medeo.windows[0].id === 'vs2', 'the window'); assert.ok(!t.shows('panel-1'));
  await t.find(); await t.type('qqqq'); assert.deepEqual(t.results(), []); t.fromPanel({ type: 'commit' }); await until(() => !t.shows('panel-1'), 'the panel to go'); assert.deepEqual(t.activated(), ['vs2']);
}));
test('its key again closes it, and so does a click elsewhere', () => plugin({}, async t => {
  await t.find(); t.medeo.keys.press('find'); await until(() => !t.shows('panel-1'), 'the panel to go');
  await t.find(); t.fromPanel({ type: 'blur' }); await until(() => !t.shows('panel-1'), 'the panel to go');
}));
test('an app without a window is opened as by its icon in the Dock (CTX27)', () => plugin({ bare: ['日历'], opens: { 日历: '12 月' } }, async t => {
  await t.find(); await t.type('rl'); assert.equal(t.results()[0], 'app:com.apple.iCal'); t.fromPanel({ type: 'commit' });
  await until(() => t.medeo.windows[0].application === '日历', 'the app'); assert.deepEqual(t.activated(), ['com.apple.iCal']);
}));
test('the name of a container brings all its windows, the main one last (CTX6)', () => plugin({ storage: { ...saved(), 'wm.now': { workspace: 'w1' } } }, async t => {
  await t.find(); await t.type('查'); assert.deepEqual(t.panel().rows.map(r => [r.id, r.name, r.count]), [['box:look', '查', 2]]);
  t.fromPanel({ type: 'commit' }); await until(() => t.activated().length === 2, 'both windows'); assert.deepEqual(new Set(t.activated()), new Set(['ch1', 'ch2']));
}));
test('a window that closes while the search is open leaves the list, and the next one is chosen (B8)', () => plugin({}, async t => {
  await t.find(); t.fromPanel({ type: 'step', by: 3 }); await until(() => t.last('panel-1', 'at')?.at === 3, 'the fourth row');
  t.medeo.shut('ch1'); await until(() => !t.results().includes('ch1'), 'the row to go'); assert.equal(t.results()[t.panel().at], 'ch2');
}));
test('taught once: the letters lead there first, also after everything was started again and the title is another; one line says so (B13, SM8)', async () => {
  const medeo = await plugin({}, async t => {
    await t.find(); await t.type('me'); assert.deepEqual(t.results().slice(0, 2), ['md', 'vs1']);
    t.fromPanel({ type: 'pick', id: 'vs2' }); await until(() => t.toastText(), 'the line');
    assert.equal(t.toastText(), '记住了：以后敲 me，「VS Code README — medeo-docs」排第一');
    await t.find(); await t.type('me'); assert.deepEqual([t.results()[0], t.panel().rows[0].taught], ['vs2', true]);
    await until(() => t.medeo.storage.get('wm.learned')?.length === 1, 'it to be written'); await sleep(1200); await until(() => [0, 1, 2, 3, 4, 5, 6, 7].flatMap(n => t.medeo.storage.get(`wm.windows.${n}`) ?? []).some(b => b.title.includes('README')), 'the window to be written');
  });
  const [{ text, app, window, ...rest }] = medeo.storage.get('wm.learned'); assert.deepEqual([text, app, typeof window, Object.keys(rest)], ['me', 'vscode', 'string', ['at']]);
  const again = medeo.windows.map(w => ({ ...w, id: `n-${w.id}` }));
  await plugin({ storage: medeo.storage, windows: again }, async t => {
    await until(() => t.kept('wm.learned')[0].window && [0, 1, 2, 3, 4, 5, 6, 7].flatMap(n => t.kept(`wm.windows.${n}`) ?? []).some(b => b.osWindow === 'n-vs2'), 'the windows to be known again'); t.medeo.edit('n-vs2', { title: 'index.md — medeo-docs' }); await sleep(100);
    await t.find(); await t.type('me'); assert.deepEqual([t.results()[0], t.panel().rows[0].title], ['n-vs2', 'index.md — medeo-docs']);
    await t.type('ME'); assert.equal(t.results()[0], 'n-vs2');
  });
});
test('nothing is learned from more than three letters, from the first result, or for a whole container', () => plugin({ storage: { ...saved(), 'wm.now': { workspace: 'w1' } } }, async t => {
  for (const [text, id] of [['mede', 'vs2'], ['me', 'md'], ['x', 'box:write']]) { await t.find(); await t.type(text); if (t.results().includes(id)) t.fromPanel({ type: 'pick', id }); else t.fromPanel({ type: 'cancel' }); await until(() => !t.shows('panel-1'), 'the panel to go'); }
  await sleep(50); assert.deepEqual([t.kept('wm.learned') ?? [], t.toast()], [[], undefined]);
}));
test('what 0.3.0 had learned counts for the window that had this title', async () => {
  const { printed } = await import('../src/text.ts'), storage = { ...saved({}, []), 'wm.learned': [{ text: 'me', app: 'vscode', at: 1 }] };
  storage['wm.state'].prints = { salt: 's', titles: { me: await printed('s', 'README — medeo-docs') } };
  await plugin({ storage }, async t => { await until(() => t.kept('wm.learned')[0].window, 'the window to be known'); await t.find(); await t.type('me'); assert.equal(t.results()[0], 'vs2'); });
});
test('a launcher finds the same, and learns the same', () => plugin({}, async t => {
  assert.deepEqual((await t.host.launcherSearch('hyjy')).map(r => [r.id, r.title, r.subtitle]), [['fs', '会议纪要', '飞书']]);
  await t.host.launcherAct('vs2', 'switch', 'me'); assert.deepEqual([t.activated(), (await t.host.launcherSearch('me'))[0].id], [['vs2'], 'vs2']);
}));
