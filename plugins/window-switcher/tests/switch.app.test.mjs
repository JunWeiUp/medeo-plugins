// From one workspace to another in the whole plugin (feature 28): only its windows are there, and every hidden one comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, sleep, until } from './host.mjs';
import { saved } from './preview-scenes.mjs';

const USE = { sides: { u1: { group: 'use', range: 'all', pinned: true } } }, front = t => t.medeo.windows.find(w => w.focused)?.id;
const with_ = (more = {}, now = 'w1') => ({ storage: saved(USE, undefined, now), ...more });
const shown = async t => { await until(() => t.side() && (t.rows().length || t.side().launch), 'the sidebar'); };
const seen = t => t.medeo.windows.filter(w => !w.parked).map(w => w.id).sort().join(), WRITE = 'ch1,ch2,cl,gpt,ob,vs1', CUT = 'md,wx';
test('from one workspace to the other and back, ten times: only the windows of the one that is shown are there; then Medeo is killed, and everything is in sight (SM15, B21, R17)', async () => {
  const medeo = await plugin(with_({}, null), async t => {
    await shown(t);
    for (let i = 0; i < 10; i++) { t.medeo.keys.press(i % 2 ? 'space-w2' : 'space-w1'); await until(() => seen(t) === (i % 2 ? CUT : WRITE), `round ${i}`); }
    assert.equal(front(t), 'wx', 'a window of its main group'); assert.deepEqual(t.rows().filter(r => r.state === 'away').map(r => [r.id, r.place]).filter(([id]) => id === 'ob'), [['ob', '写方案']]); await until(() => t.kept('wm.now').hidden?.length === 10, 'it to be written');
  });
  // What the helper does when Medeo is gone: every window it hid is back.
  const back = medeo.windows.map(w => ({ ...w, parked: false, hidden: false }));
  await plugin({ storage: medeo.storage, windows: back }, async t => {
    await shown(t); assert.equal(t.side().workspace, 'w2', 'the one it was'); await until(() => seen(t) === CUT, 'the others to go again (B32)');
    t.fromSide({ type: 'workspace', id: null }); await until(() => seen(t).split(',').length === 12, 'every window'); await until(() => t.kept('wm.now').workspace === null, 'it to be written');
  });
});
test('a grey row of another workspace leads there, to this very window; the first time it says where the others went (B21, R13)', () => plugin({ storage: saved({ ...USE, told: ['intro', 'letters'] }, undefined, 'w1') }, async t => {
  await shown(t); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => seen(t) === WRITE, 'the workspace'); await until(() => t.toastText() === '其他窗口藏起来了。在侧栏里点一下就回来', 'the line');
  t.fromSide({ type: 'pick', id: 'wx' }); await until(() => seen(t) === CUT && front(t) === 'wx', 'the other one'); assert.equal(t.side().workspace, 'w2'); assert.ok(!t.medeo.calls.some(([n]) => /space/.test(n)), 'no Space of the system was touched');
}));
test('the one that is shown, once more: what was moved goes back, and that can be undone (add. 8.1)', () => plugin(with_({ storage: saved({ ...USE, laid: ['w1'] }, undefined, 'w1') }), async t => {
  await shown(t); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => t.toastText() === '窗口已排好', 'the line'); const at = () => t.medeo.windows.find(w => w.id === 'ob').frame, good = at();
  t.medeo.edit('ob', { frame: { x: 500, y: 500, width: 300, height: 300 } }); await sleep(50); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => at().x === good.x, 'it to go back'); await sleep(50); t.press('undo'); await until(() => at().x === 500, 'it to be where the user had it');
}));
test('a window that is in sight again by other means, such as the Dock, is not hidden a second time', () => plugin(with_(), async t => { await shown(t); t.fromSide({ type: 'workspace', id: 'w1' }); await until(() => seen(t) === WRITE, 'the workspace'); t.medeo.front('wx'); await sleep(700); assert.ok(seen(t).includes('wx')); }));
test('if capabilities.list answers stale_instance before the instance is committed, load retries and keys still turn on', () => plugin({ stale: 2 }, async t => {
  await until(() => t.medeo.watch?.chords.some(c => c.id === 'switch'), 'keys watched after stale_instance retry');
}));
test('a superseded workspace switch whose in-flight activate fails does not show an error toast', () => plugin(with_({ switchMs: 60 }, null), async t => {
  await shown(t);
  t.medeo.fail['activate:vs1'] = 'window_not_focused';
  t.medeo.keys.press('space-w1');
  await sleep(15);
  t.medeo.keys.press('space-w2');
  await until(() => seen(t) === CUT && front(t) === 'wx', 'switched to w2');
  await sleep(120);
  assert.notEqual(t.toastText(), '没有切换成功，请再试一次');
}));

test('when target windows fail to restore on mac or windows, old workspace windows stay visible and active workspace stays unchanged', async () => {
  for (const system of ['mac', 'windows']) {
    await plugin(with_({ system }, null), async t => {
      await shown(t);
      t.fromSide({ type: 'workspace', id: 'w1' });
      await until(() => seen(t) === WRITE, 'w1 visible');
      t.medeo.fail['show:wx'] = 'application_busy';
      t.medeo.fail['show:md'] = 'application_busy';
      t.medeo.fail['activate:wx'] = 'application_busy';
      t.medeo.fail['activate:md'] = 'application_busy';
      t.fromSide({ type: 'workspace', id: 'w2' });
      await until(() => t.toastText() === '没有切换成功，请再试一次', `${system}: failure toast`);
      assert.equal(seen(t), WRITE, `${system}: all 6 w1 windows stay visible`);
      assert.equal(t.side().workspace, 'w1', `${system}: active workspace stays w1`);
    });
  }
});

test('when activate fails after show, rollback restores old windows and workspace while preserving a window the user selected meanwhile', async () => {
  // Pure rollback when nobody selected another window.
  await plugin(with_({}, null), async t => {
    await shown(t);
    t.fromSide({ type: 'workspace', id: 'w1' });
    await until(() => seen(t) === WRITE, 'w1 visible');
    t.medeo.fail['activate:wx'] = 'application_busy';
    t.fromSide({ type: 'workspace', id: 'w2' });
    await until(() => t.toastText() === '没有切换成功，请再试一次', 'failure toast');
    await until(() => seen(t) === WRITE && t.side().workspace === 'w1', 'rolled back to w1');
  });
  // User focuses a window while activate is failing: rollback brings back w1 without hiding or stealing focus from that window.
  await plugin(with_({}, null), async t => {
    await shown(t);
    t.fromSide({ type: 'workspace', id: 'w1' });
    await until(() => seen(t) === WRITE && front(t) === 'vs1', 'w1 visible and focused');
    t.medeo.switchMs = 80;
    t.medeo.fail['activate:wx'] = 'application_busy';
    t.fromSide({ type: 'workspace', id: 'w2' });
    await until(() => t.medeo.windows.find(w => w.id === 'md' && !w.parked), 'md unparked');
    t.medeo.front('md');
    await until(() => t.toastText() === '没有切换成功，请再试一次', 'failure toast');
    await until(() => t.side().workspace === 'w1', 'workspace restored to w1');
    assert.ok(seen(t).includes('vs1') && seen(t).includes('md'), 'old windows restored and user-focused window kept visible');
    assert.equal(front(t), 'md', 'focus stays on the window the user picked');
  });
});

test('when rollback show also fails with application_busy, visible window stays on screen and retries cleanly once error clears (mac & windows)', async () => {
  for (const system of ['mac', 'windows']) {
    const oneEach = saved(USE, undefined, 'w1');
    oneEach['wm.workspace.w1'].openMissing = false;
    oneEach['wm.workspace.w2'].openMissing = false;
    await plugin({
      system,
      storage: oneEach,
      windows: [
        { id: 'vs1', title: 'app.tsx — medeo', application: 'VS Code', application_id: 'com.microsoft.VSCode', application_path: '/Applications/VS Code.app', bundle_id: 'com.microsoft.VSCode', frame: { x: 100, y: 100, width: 800, height: 600 }, display_id: '1', minimized: false, fullscreen: false, hidden: false, parked: false, focused: true, role: 'standard', document_key: '', class_name: '', space: 'here' },
        { id: 'wx', title: '产品群', application: '微信', application_id: 'com.tencent.xinWeChat', application_path: '/Applications/微信.app', bundle_id: 'com.tencent.xinWeChat', frame: { x: 100, y: 100, width: 800, height: 600 }, display_id: '1', minimized: false, fullscreen: false, hidden: true, parked: true, focused: false, role: 'standard', document_key: '', class_name: '', space: 'here' },
      ],
    }, async t => {
      await shown(t);
      assert.equal(seen(t), 'vs1');
      t.medeo.fail['activate:wx'] = 'window_not_focused';
      t.medeo.fail['show:vs1'] = 'application_busy';
      t.medeo.fail['activate:vs1'] = 'application_busy';
      t.fromSide({ type: 'workspace', id: 'w2' });
      await until(() => t.toastText() === '没有切换成功，请再试一次', `${system}: failure toast`);
      // Must NOT hide wx when vs1 failed to come back: desktop never drops to 0 visible windows.
      assert.equal(seen(t), 'wx', `${system}: wx stays visible when vs1 rollback fails`);
      // Once application_busy clears and windows signal arrives, pending rollback retries and restores vs1.
      delete t.medeo.fail['show:vs1'];
      delete t.medeo.fail['activate:vs1'];
      t.medeo.signal('windows');
      await until(() => seen(t) === 'vs1' && t.side().workspace === 'w1', `${system}: vs1 recovered on retry`, 3000);
    });
  }
});
