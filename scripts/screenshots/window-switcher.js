/*shots {"shots":[{"name":"sidebar","page":"side-1.html","width":320,"height":600,"dark":false},{"name":"numbers","page":"side-1.html","width":320,"height":560,"dark":true},{"name":"switcher","page":"panel-1.html","width":704,"height":496,"dark":false},{"name":"search","page":"panel-1.html","width":704,"height":300,"dark":true},{"name":"intro","page":"home.html","width":500,"height":322,"dark":false},{"name":"settings","page":"home.html","width":760,"height":560,"dark":false},{"name":"save","page":"sheet.html","width":584,"height":416,"dark":false},{"name":"launch","page":"launch.html","width":464,"height":316,"dark":true},{"name":"layout","page":"sheet.html","width":764,"height":500,"dark":false},{"name":"workspace","page":"home.html","width":760,"height":800,"dark":false}]}*/
// Made-up windows for the README screenshots, sent as the worker would send them (src/messages.ts).
(() => {
  const zh = demoLocale === 'zh-CN', dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const tint = (id, from, to, mark) => [id, 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect x="2" y="2" width="36" height="36" rx="9" fill="url(#g)"/>${mark}</svg>`)];
  const icons = Object.fromEntries([
    tint('web', '#5ac8fa', '#0a6cff', '<circle cx="20" cy="20" r="10" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M10 20h20M20 10c-6 6-6 14 0 20 6-6 6-14 0-20Z" fill="none" stroke="#fff" stroke-width="2"/>'),
    tint('code', '#3b4a63', '#1b2436', '<path d="m16 14-6 6 6 6M24 14l6 6-6 6" fill="none" stroke="#7fd1ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'),
    tint('chat', '#5fe08a', '#16a34a', '<path d="M10 13h20v12H19l-5 4v-4h-4Z" fill="#fff"/>'),
    tint('notes', '#ffe27a', '#f5b301', '<path d="M12 15h16M12 20h16M12 25h10" stroke="#7a5600" stroke-width="2.5" stroke-linecap="round"/>'),
    tint('term', '#4a4a4f', '#1c1c1f', '<path d="m12 15 5 5-5 5M20 26h8" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'),
  ]);
  const names = zh ? { web: '浏览器', code: '代码编辑器', chat: '聊天', notes: '备忘录', term: '终端' } : { web: 'Browser', code: 'Code Editor', chat: 'Chat', notes: 'Notes', term: 'Terminal' };
  const row = (id, icon, title, more = {}) => ({ id, name: names[icon], icon, title, ...more });
  const rows = {
    plugin: row('1', 'code', 'worker.ts — medeo-plugins', { current: true }), site: row('2', 'code', 'README.md — website'), plan: row('3', 'web', zh ? '发布计划' : 'Release plan'), design: row('4', 'web', zh ? '设计稿评审' : 'Design review'),
    team: row('5', 'chat', zh ? '产品群' : 'Product team', { unread: '3' }), notes: row('6', 'notes', zh ? '本周要做的事' : 'This week', { state: 'minimized' }), test: row('7', 'term', 'npm test'),
  };
  const deeds = ['close', 'minimize', 'hide', 'quit'], system = 'mac', app = icon => ({ id: icon, kind: 'app', name: names[icon], rows: Object.values(rows).filter(r => r.icon === icon) });
  const side = more => ({ mode: 'list', system, group: 'app', range: 'all', pinned: false, workspaces: [], deeds, missing: 0, groups: [], ...more });
  const numbered = (list, first, hit) => list.map((r, i) => ({ ...r, number: String(first + i), ...(first + i === hit ? { hit: true } : {}) }));
  const group = (id, name, span, list) => ({ id, kind: span ? 'use' : 'rest', name, ...(span ? { span } : {}), rows: list });
  const panel = more => ({ n: 1, system, query: '', at: 0, field: false, here: true, deeds, rows: [], ...more });
  const views = {
    sidebar: side({ groups: ['code', 'web', 'chat', 'notes', 'term'].map(app) }),
    numbers: side({
      group: 'use', of: 'w1', workspace: 'w1', pinned: true, workspaces: [{ id: 'w1', name: zh ? '写插件' : 'Plugins', keys: '⌃⌥1' }, { id: 'w2', name: zh ? '写方案' : 'Writing', keys: '⌃⌥2' }],
      groups: [group('c1', zh ? '写' : 'Writing', '1–0', numbered([rows.plugin, rows.test], 1)), group('c2', zh ? '查' : 'Looking up', '10–19', numbered([rows.plan, rows.design], 10, 11)), group('c3', zh ? '聊' : 'Talking', '20–29', numbered([rows.team], 20)), group('rest', zh ? '未分配' : 'Unassigned', '', numbered([rows.site, rows.notes], 30))],
    }),
    switcher: panel({ kind: 'switch', at: 1, rows: [rows.plugin, rows.plan, rows.team, rows.test, rows.design, rows.site, rows.notes].map(({ current: _, unread: __, ...r }) => r) }),
    search: panel({ kind: 'find', field: true, query: zh ? 'fb' : 'rp', rows: [rows.plan] }),
  };
  const t = (cn, en) => zh ? cn : en, at = (...area) => ({ display: 'u1', area }), regions = { c1: at(0, 0, 2 / 3, 1), c2: at(2 / 3, 0, 1 / 3, 1), c3: at(0, 0, 2 / 3, 1) }, w1 = t('写插件', 'Plugins');
  const boxes = [{ id: 'c1', name: t('写', 'Writing'), priority: 'main' }, { id: 'c2', name: t('查', 'Looking up'), priority: 'side' }, { id: 'c3', name: t('聊', 'Talking'), priority: 'stack' }];
  const sheets = {
    save: { kind: 'save', name: t('工作区 1', 'Workspace 1'), left: [names.notes], groups: [{ name: t('写', 'Writing'), where: t('左边', 'Left'), apps: t('代码编辑器、终端', 'Code Editor, Terminal') }, { name: t('查', 'Looking up'), where: t('中间', 'Middle'), apps: t('浏览器，2 个', 'Browser, 2') }, { name: t('聊', 'Talking'), where: t('右边', 'Right'), apps: names.chat }] },
    layout: { kind: 'layout', space: 'w1', name: w1, boxes, shapes: [{ key: 'u1', width: 1512, height: 945, primary: true }], regions, suggested: regions, set: t('只有笔记本', 'Laptop only'), now: { ...regions, c1: at(0, 0, 0.5, 1) }, others: [{ device: t('办公室的电脑', 'Office computer'), sets: [{ id: 'o1', name: t('两块屏', 'Two displays'), used: Date.now() - 86400_000, shapes: [], regions: {} }] }] },
  };
  const step = (id, icon, title, stage, actions = []) => ({ id, icon, name: names[icon], title, stage, actions });
  const launch = { name: w1, system, done: 2, total: 4, over: false, left: 2, rows: [step('1', 'code', rows.plugin.title, 'done'), step('2', 'term', 'npm test', 'done'), step('3', 'web', rows.plan.title, 'expecting'), step('4', 'chat', rows.team.title, 'waiting')] };
  const take = (icon, more = {}) => ({ key: `rule:${icon}:`, icon, name: names[icon], ...more });
  const spaces = {
    list: [{ id: 'w1', name: w1, icon: 'code', keys: '⌃⌥1' }, { id: 'w2', name: t('写方案', 'Writing'), icon: '', keys: '⌃⌥2' }], kinds: [], gone: [],
    at: { id: 'w1', name: w1, icon: 'code', keys: '⌃⌥1', open: true, boxes: [
      { ...boxes[0], icon: 'pen', span: '1–0', capacity: null, overflow: 'stack', takes: [take('code', { title: 'medeo-plugins' }), take('term')], opens: [{ key: 'folder:1', kind: 'folder', name: 'medeo-plugins', with: names.code }], can: ['folder', 'file'] },
      { ...boxes[1], icon: 'search', span: '10–19', capacity: null, overflow: 'stack', takes: [take('web')], opens: [], can: ['address'] }, { ...boxes[2], icon: 'chat', span: '20–29', capacity: 1, overflow: 'stash', takes: [take('chat')], opens: [], can: [] },
    ] },
  };
  const words = zh ? { ours: '切换器 1', only: '查' } : { ours: 'Switcher 1', only: 'Looking up' };
  const settings = {
    system, spaces, keeps: true, reposition: true, edge: { fullscreen: false, trackpad: false }, apps: [], ignored: [], learned: [],
    keys: {
      takeover: true, usual: { switch: '⌘Tab', app: '⌘`' }, free: { switch: '⌥Tab', app: '⌥`' }, others: [], no: {}, name: '',
      rows: [{ id: 'switch', keys: '⌘Tab' }, { id: 'app', keys: '⌘`' }, { id: 'find', keys: zh ? '⌃空格' : '⌃Space' }], find: 'Fn', numbers: 'Alt', workspaces: 'Control+Alt', holds: { find: ['Fn', 'LeftAlt', 'RightAlt'], numbers: ['Alt', 'Command'], workspaces: ['Control+Alt'] },
      switchers: [{ id: 's1', name: words.ours, workspace: 'w1', container: 'c2', only: words.only, keys: '⌃⌥Tab' }], places: [{ workspace: 'w1', container: null, name: zh ? '写插件' : 'Plugins' }],
    },
  };
  /** The sidebar and the panel lie over windows, and are transparent around their card. */
  const behind = () => { document.documentElement.style.background = dark ? '#24292e' : '#dfe5ea'; };
  globalThis.demo = {
    post(message, emit, shot) {
      if (message.type !== 'hello') return;
      emit({ to: 'all', type: 'icons', icons });
      if (message.from === 'sheet' || message.from === 'launch') { behind(); emit({ to: message.from, type: 'draw', view: sheets[shot] ?? launch }); }
      else if (message.from === 'home') emit(shot === 'intro' ? { to: 'home', type: 'step', step: 'intro', system, keeps: true } : { to: 'home', type: 'settings', view: settings, tab: shot === 'workspace' ? 'spaces' : 'keys' });
      else { const to = `${message.from}-${message.n}`; behind(); emit({ to, type: 'draw', view: views[shot] }); if (message.from === 'side') emit({ to, type: 'in' }); }
    },
    /** The first group is open, as after a click on "Change". */
    after(shot) { if (shot === 'workspace') document.querySelector('[data-testid="window-switcher.box-c1"]')?.click(); },
  };
})();
