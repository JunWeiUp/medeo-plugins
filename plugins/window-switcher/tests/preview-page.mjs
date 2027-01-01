// The desktop of the preview: displays, windows that are only drawn, and the plugin's own windows as frames over them.
import { DESK, SCREEN, fakeMedeo, win } from './fake.mjs';
import { SCENES } from './preview-scenes.mjs';

const query = new URLSearchParams(location.search), locale = query.get('locale') ?? 'zh-CN', scene = SCENES[query.get('scene')] ?? {};
const catalogs = Object.fromEntries(await Promise.all(['en', 'zh-CN', 'zh-TW'].map(async l => [l, await (await fetch(`/locales/${l}.json`)).json()])));
/** Icons that are only a colour and a letter, as in the wireframes. */
const TINTS = ['#2f6fa8', '#6b4fb8', '#a3680f', '#2a7a55', '#a9522f', '#3a55b0', '#55534a'], glyphs = { 'com.microsoft.VSCode': 'VS', 'md.obsidian': 'Ob', 'com.google.Chrome': 'Ch', 'com.openai.chat': 'G', 'com.anthropic.claudefordesktop': 'Cl', 'com.tencent.xinWeChat': '微', 'com.electron.lark': '飞', 'com.apple.finder': '访', 'com.apple.Terminal': '›_', 'app.medeo.desktop': 'M', 'com.apple.iCal': '日', 'com.1password.1password': '1P', 'com.tinyspeck.slackmacgap': 'Sl' };
const icon = id => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 64; g.fillStyle = TINTS[[...id].reduce((a, x) => (a * 31 + x.codePointAt(0)) % 9973, 7) % TINTS.length]; g.beginPath(); g.roundRect(4, 4, 56, 56, 13); g.fill(); g.fillStyle = '#fff'; g.font = '700 27px Manrope, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(glyphs[id] ?? id.split('.').at(-1).slice(0, 2), 32, 34); return c.toDataURL().split(',')[1]; };
const two = query.get('displays') === '2', W = two ? 760 : Math.max(900, innerWidth), H = Math.max(560, innerHeight);
const screens = two ? [SCREEN('1', 0, W, H), SCREEN('2', W, W, H)] : [SCREEN('1', 0, W, H)];
for (const s of screens) s.visible_frame = { ...s.frame, y: 28, height: s.frame.height - 28 };
const frame = i => ({ x: 330 + (i % 5) * 60, y: 70 + (i % 5) * 34, width: Math.min(760, W - 420), height: H - 230 });
const fake = globalThis.fake = fakeMedeo({ locale, catalogs, icon, screens, windows: DESK().map((w, i) => ({ ...w, frame: frame(i), ...(two && ['ch1', 'ch2', 'wx', 'fs', 'md'].includes(w.id) ? { display_id: '2', frame: { ...frame(i), x: frame(i).x + W } } : {}) })), bare: ['日历'], badges: { 微信: '3' }, storage: { 'wm.here': { on: true, takeover: true, told: ['intro', 'letters'] } }, ...(typeof scene.medeo === 'function' ? scene.medeo({ win, W, H }) : scene.medeo) });

const style = document.createElement('style');
style.textContent = `html,body{margin:0;height:100%;overflow:hidden;font:13px -apple-system,sans-serif;user-select:none}.screen{position:absolute;overflow:hidden;background:linear-gradient(160deg,light-dark(#dfe5ea,#23282c),light-dark(#cfd8df,#1b1f22));border-right:1px solid light-dark(#99a,#000)}.bar{height:28px;display:flex;align-items:center;gap:14px;padding:0 12px;background:light-dark(#f1f0ea,#232320);font-size:12px}.win{position:absolute;display:flex;flex-direction:column;border:1px solid light-dark(#a8a599,#5a5748);border-radius:9px;background:light-dark(#fff,#1e1e1b);box-shadow:0 3px 14px rgba(0,0,0,.18);overflow:hidden}.win .h{height:30px;display:flex;align-items:center;gap:8px;padding:0 10px;background:light-dark(#f1f0ea,#232320);border-bottom:1px solid light-dark(#d9d7cf,#38372f);white-space:nowrap}.win.f{box-shadow:0 8px 30px rgba(0,0,0,.34)}.win .h em{font-style:normal;opacity:.6;overflow:hidden;text-overflow:ellipsis}.win.f .h em{opacity:1}.win img{width:17px}.edge{position:absolute;left:0;bottom:0;top:28px;width:3px;background:#863dfb;opacity:.75;display:none}iframe{position:absolute;border:0;background:transparent;color-scheme:normal}`;
document.head.append(style);
const desk = document.body.appendChild(document.createElement('div')), line = new Map();
for (const s of screens) { const e = desk.appendChild(Object.assign(document.createElement('div'), { className: 'screen' })); Object.assign(e.style, { left: `${s.frame.x}px`, top: 0, width: `${s.frame.width}px`, height: `${s.frame.height}px` }); e.innerHTML = '<div class="bar"><b></b><span>文件</span><span>编辑</span><span style="flex:1"></span><span>Medeo</span><span>周三 10:24</span></div><div class="edge"></div><div class="wins"></div>'; line.set(s.id, e); }
/** A window that is dragged by its title bar, and the group of the sidebar it is over: as the helper of the real Medeo says it. */
let held;
const areaAt = (x, y) => fake.edges?.drops?.find(d => x >= d.x && x < d.x + d.width && y >= d.y && y < d.y + d.height)?.id ?? null;
function drag(x, y) { if (!held) return; const w = fake.windows.find(w => w.id === held.id), s = screens.find(s => x >= s.frame.x && x < s.frame.x + s.frame.width); if (!w) return; fake.edit(w.id, { frame: { ...held.frame, x: held.frame.x + x - held.x, y: held.frame.y + y - held.y }, ...(s ? { display_id: s.id } : {}) }); const area = areaAt(x, y); if (area !== (held.area ?? null)) { held.area = area; fake.over(w.id, area); } }
function letGo() { if (held?.area) fake.drop(held.id, held.area); held = undefined; }
addEventListener('pointermove', e => { if (held && !e.buttons) letGo(); else drag(e.clientX, e.clientY); }); addEventListener('pointerup', letGo);
const cache = new Map(), iconFor = id => cache.get(id) ?? cache.set(id, `data:image/png;base64,${icon(id)}`).get(id);
function drawDesk() {
  for (const s of screens) {
    const e = line.get(s.id), list = fake.windows.filter(w => w.display_id === s.id && !w.minimized && !w.hidden && !w.parked && w.space !== 'elsewhere').reverse();
    e.querySelector('.bar b').textContent = fake.windows.find(w => w.focused)?.application ?? '访达';
    e.querySelector('.wins').replaceChildren(...list.map(w => { const box = document.createElement('div'); box.className = w.focused ? 'win f' : 'win'; Object.assign(box.style, { left: `${w.frame.x - s.frame.x}px`, top: `${w.frame.y}px`, width: `${w.frame.width}px`, height: `${w.frame.height}px` }); box.innerHTML = '<div class="h"><img><span></span><em></em></div>'; box.querySelector('img').src = iconFor(w.application_id); box.querySelector('span').textContent = w.application; box.querySelector('em').textContent = w.title; box.onmousedown = e => { fake.front(w.id); if (e.target.closest('.h')) held = { id: w.id, x: e.clientX, y: e.clientY, frame: { ...w.frame } }; }; return box; }));
    e.querySelector('.edge').style.display = fake.edges?.line?.includes(s.id) ? 'block' : 'none';
  }
}
fake.on(e => { if (e.channel === 'windows') drawDesk(); });
/** The second display is unplugged, and the system puts its windows on the first; or it is there again. */
fake.plug = on => { fake.screens = on ? screens : screens.slice(0, 1); for (const s of screens) line.get(s.id).style.display = fake.screens.includes(s) ? '' : 'none'; fake.changed(fake.windows.map(w => fake.screens.some(s => s.id === w.display_id) ? w : { ...w, display_id: '1', frame: { ...w.frame, x: Math.max(0, w.frame.x - W) } })); fake.signal('displays'); };

// The plugin's windows: a frame each, shown and hidden as Medeo would.
const bar = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'position:absolute;display:none;align-items:center;justify-content:center;height:28px;z-index:5;border-radius:10px 10px 0 0;background:light-dark(#ececec,#2b2b2b);font-weight:600' }));
const frames = new Map(), toPages = new Set(), toWorker = new Set(), clone = structuredClone;
fake.onOpen = (w, fresh) => {
  let f = frames.get(w.id);
  if (!f) { f = document.createElement('iframe'); f.name = w.id; f.src = `/${w.entry}`; frames.set(w.id, f); document.body.append(f); }
  if (w.id === 'home') titled = !w.panel;
  fake.onBounds(w); f.style.display = 'block'; f.style.zIndex = { toast: 9, home: 5, sheet: 8, launch: 7 }[w.id] ?? (w.id.startsWith('panel') ? 7 : 6);
  // A window as the system draws it: with a title bar, and a shadow of its own.
  if (w.id === 'home') { f.style.borderRadius = w.panel ? '0' : '0 0 10px 10px'; f.style.boxShadow = w.panel ? 'none' : '0 12px 40px rgba(0,0,0,.35)'; bar.style.display = w.panel ? 'none' : 'flex'; bar.textContent = w.title; }
  if (w.focusable !== false && !fresh) f.contentWindow.focus();
  drawDesk();
};
let titled = false;
fake.onBounds = w => { const f = frames.get(w.id), all = w.bounds ?? { x: 380, y: 120, width: w.width, height: w.height }, top = w.id === 'home' && titled ? 28 : 0, { x, width } = all, y = all.y + top, height = all.height - top; if (f) Object.assign(f.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` }); if (w.id === 'home') Object.assign(bar.style, { left: `${x}px`, top: `${y - 28}px`, width: `${width}px` }); };
fake.onHide = w => { const f = frames.get(w.id); if (f) f.style.display = 'none'; }; fake.onClose = w => { frames.get(w.id)?.remove(); frames.delete(w.id); if (w.id === 'home') bar.style.display = 'none'; };
const api = (mine, others) => ({
  post: async m => { const message = clone(m); setTimeout(() => { for (const l of [...others]) l(message); }, 0); }, onMessage: cb => { mine.add(cb); return () => mine.delete(cb); },
  invoke: async (method, args = {}) => { const h = fake.handlers[method]; if (!h) throw new Error(`unknown_method: ${method}`); return clone(await h(clone(args))); }, run: async (command, args) => commands.get(command)?.(args),
  onEvent: cb => fake.on(cb), onLocaleChanged: () => () => {}, onLauncher: () => () => {}, launcher: async () => null,
});
const commands = new Map();
globalThis.hostOf = () => api(toPages, toWorker);
for (const type of ['pointermove', 'pointerdown', 'keydown']) addEventListener(type, () => { fake.touched = Date.now(); }, true);
globalThis.pointer = (from, e) => { fake.touched = Date.now(); const f = [...frames.values()].find(f => f.contentWindow === from), r = f.getBoundingClientRect(); fake.pointer = { ...fake.pointer, x: r.left + e.clientX, y: r.top + e.clientY }; if (held) { if (e.buttons && e.type !== 'pointerup') drag(r.left + e.clientX, r.top + e.clientY); else letGo(); } };
let at = 0;
addEventListener('pointermove', e => { fake.pointer = { ...fake.pointer, x: e.clientX, y: e.clientY }; const s = screens.find(s => e.clientX >= s.frame.x && e.clientX < s.frame.x + s.frame.width), hit = s && e.clientX - s.frame.x < 4; if (hit && !e.buttons && Date.now() - at > 400) { at = Date.now(); fake.edge(e.clientY, s.id); } });
globalThis.medeoPlugin = api(toWorker, toPages);
const context = { subscriptions: [], commands: { register(id, run) { commands.set(id, run); return { dispose() {} }; } } };
globalThis.command = (id, args) => commands.get(id)(args);
drawDesk();
const { activate } = await import('../worker.ts');
await activate(context);
await scene.then?.({ fake, command: globalThis.command, win, W, H });
document.documentElement.dataset.ready = '1';
