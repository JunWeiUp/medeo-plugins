/*shots {"shots":[{"name":"containers","page":"panel.html","width":352,"height":492,"dark":false},{"name":"put","page":"panel.html","width":352,"height":380,"dark":true},{"name":"container","page":"panel.html","width":352,"height":320,"dark":false},{"name":"workspaces","page":"panel.html","width":352,"height":620,"dark":false},{"name":"place","page":"panel.html","width":352,"height":420,"dark":true},{"name":"find","page":"panel.html","width":528,"height":176,"dark":false},{"name":"sync","page":"sync.html","width":440,"height":256,"dark":false}]}*/
// Made-up windows for the README screenshots, sent as the worker would send them.
(() => {
  const zh = demoLocale === 'zh-CN';
  const tint = (id, from, to, mark) => [id, 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect x="2" y="2" width="36" height="36" rx="9" fill="url(#g)"/>${mark}</svg>`)];
  const icons = Object.fromEntries([
    tint('web', '#5ac8fa', '#0a6cff', '<circle cx="20" cy="20" r="10" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M10 20h20M20 10c-6 6-6 14 0 20 6-6 6-14 0-20Z" fill="none" stroke="#fff" stroke-width="2"/>'),
    tint('code', '#3b4a63', '#1b2436', '<path d="m16 14-6 6 6 6M24 14l6 6-6 6" fill="none" stroke="#7fd1ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'),
    tint('chat', '#5fe08a', '#16a34a', '<path d="M10 13h20v12H19l-5 4v-4h-4Z" fill="#fff"/>'),
    tint('notes', '#ffe27a', '#f5b301', '<path d="M12 15h16M12 20h16M12 25h10" stroke="#7a5600" stroke-width="2.5" stroke-linecap="round"/>'),
    tint('term', '#4a4a4f', '#1c1c1f', '<path d="m12 15 5 5-5 5M20 26h8" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'),
  ]);
  const names = zh ? { web: '浏览器', code: '代码编辑器', chat: '聊天', notes: '备忘录', term: '终端' } : { web: 'Browser', code: 'Code Editor', chat: 'Chat', notes: 'Notes', term: 'Terminal' };
  const row = (id, appId, title, box, more = {}) => ({ id, title, app: names[appId], appId, state: '', screen: 0, current: false, box, ...more });
  const rows = [
    row('1', 'code', 'worker.ts — medeo-plugins', 'c2', { current: true }), row('2', 'web', zh ? '发布计划 – 文档' : 'Release plan – Docs', 'c1'),
    row('3', 'web', zh ? '设计稿评审' : 'Design review', 'c1', { screen: 2 }), row('4', 'term', 'npm test', 'c2'),
    row('5', 'chat', zh ? '产品群' : 'Product team', 'c3', { state: 'minimized' }), row('6', 'notes', zh ? '本周要做的事' : 'This week'),
    row('7', 'code', 'README.md — website'), row('8', 'code', 'main.rs — tools', undefined, { state: 'hidden' }),
  ];
  const box = (slot, name, rules, more = {}) => ({ id: `c${slot}`, slot, name, key: `⌃${slot}`, blocked: false, rules, ...more });
  const boxes = [
    box(1, zh ? '查资料' : 'Research', [{ app: names.web }]),
    box(2, zh ? '写插件' : 'Plugins', [{ app: names.code, title: 'medeo-plugins' }, { app: names.term }]),
    box(3, zh ? '沟通' : 'Messages', [{ app: names.chat }]),
    box(5, zh ? '音乐' : 'Music', [], { blocked: true }),
  ];
  const tab = (id, name, containers, key = '', active = false) => ({ id, name, containers, key, active, blocked: false });
  const tabs = [tab('w1', zh ? '写方案' : 'Writing', ['c1', 'c3'], '⌃⌥1', true), tab('w2', zh ? '写插件' : 'Plugins', ['c1', 'c2'])];
  // With workspaces a container can be limited to so many windows.
  const limited = boxes.map(b => ({ ...b, capacity: b.slot === 1 ? 1 : 0, overflow: 'stash' }));
  const shots = {
    workspaces: { tabs, boxes: limited, tools: { undo: true, restore: true, hidden: 3, paused: false }, rows: rows.map(r => ({ ...r, ...(r.id === '3' ? { box: 'stash' } : {}), ...(['c1', 'c3'].includes(r.box) && r.id !== '3' ? { current: r.id === '2' } : { state: 'parked', current: false }) })) },
    place: { tabs, boxes: limited, edit: { region: { container: 'c1', displays: [{ key: 'a', n: 1, width: 1512, height: 944 }], now: { display: 'a', area: [0, 0, 7 / 12, 1] }, suggested: false, others: [{ slot: 3, name: boxes[2].name, display: 'a', area: [7 / 12, 0, 5 / 12, 1] }] } } },
    find: { mode: 'list', query: zh ? '代码' : 'code', rows: [rows[0], rows[6]], selected: '1' },
  };
  const edits = { put: { window: rows[6], title: 'website', slot: 0 }, container: { container: 'c2' } };
  globalThis.demo = {
    post(message, emit, shot) {
      if (message.type === 'hello-sync') { emit({ type: 'sync', enabled: true, status: 'up_to_date', pending: false, last_synced_at: Date.UTC(2026, 11, 30, 2, 30), left: 0, refused: 0 }); return; }
      if (message.type !== 'hello') return;
      emit({ type: 'icons', icons });
      emit({ type: 'show', session: 1, mode: 'edge', side: 'left', state: 'ready', rows, boxes, tabs: [], query: '', selected: null, edit: edits[shot], ...(shot === 'container' ? { sync: 'ready' } : {}), ...shots[shot] });
    },
  };
})();
