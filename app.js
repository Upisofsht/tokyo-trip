import * as fb from './vendor/firebase.js';
import * as config from './config.js';
import { daysBetween, weekday, shortDate, todayIn, dayItems, between, slotFor, byTime, balances, settle, estimate, toICS, nowNext, until } from './logic.js';

const $ = s => document.querySelector(s);
const CATS = {
  flight: ['✈️', '航班'], stay: ['🏠', '住宿'], move: ['🚃', '交通'], food: ['🍜', '餐飲'],
  sight: ['⛩️', '景點'], shop: ['🛍️', '購物'], other: ['📌', '其他'],
};
const TZ = { JP: '日本時間', TW: '台灣時間' };
const COLS = ['items', 'checks', 'expenses'];
const S = { trip: null, items: [], checks: [], expenses: [], tab: 'home', day: null, list: 'pack', pool: 'spots', area: '', meta: {}, dragging: false };
let db, tripId;

// ---------- 小工具 ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 無痕模式 */ } },
};
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
const memberIds = () => Object.keys(S.trip?.members || {}).sort();
const nameOf = id => S.trip?.members?.[id]?.name || '？';
const me = () => { const m = store.get('me:' + tripId); return memberIds().includes(m) ? m : null; };
const money = (n, c) => (c === 'JPY' ? '¥' : 'NT$') + Number(n || 0).toLocaleString('en-US');
const isUrl = s => /^https?:\/\//i.test(s || '');
const mapUrl = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
// 不給起點，Google 地圖就會用手機目前的位置。
const fromHereUrl = q => 'https://www.google.com/maps/dir/?api=1&travelmode=transit&destination=' + encodeURIComponent(q);
const routeUrl = (a, b) => `https://www.google.com/maps/dir/?api=1&travelmode=transit&origin=${encodeURIComponent(a)}&destination=${encodeURIComponent(b)}`;

let toastTimer;
function toast(msg, action, fn) {
  const t = $('#toast');
  t.replaceChildren(h('span', null, msg), action ? h('button', { onclick: () => { t.className = ''; fn(); } }, action) : '');
  t.className = 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, action ? 7000 : 3000);
}

// ---------- 資料寫入（離線時會先存在手機，連線後補傳，所以不等待結果）----------
const tripRef = () => fb.doc(db, 'trips', tripId);
const ref = (col, id) => fb.doc(db, 'trips', tripId, col, id);
function failed(e) {
  console.error(e);
  toast(e.code === 'not-found' ? '這筆已經被其他人刪除了' : e.code === 'permission-denied' ? '沒有寫入權限，請檢查安全規則' : '儲存失敗，請再試一次');
}
const put = (col, id, data) => fb.setDoc(ref(col, id), data).catch(failed);
const patch = (col, id, data) => fb.updateDoc(ref(col, id), data).catch(failed);
const patchTrip = data => fb.updateDoc(tripRef(), data).catch(failed);
const strip = ({ id, ...rest }) => rest;
function remove(col, x, label) {
  fb.deleteDoc(ref(col, x.id)).catch(failed);
  toast(`已刪除「${label}」`, '復原', () => put(col, x.id, strip(x)));
}
function renumber(list) {
  const b = fb.writeBatch(db);
  list.forEach((x, i) => b.update(ref('items', x.id), { order: (i + 1) * 1000 }));
  b.commit().catch(failed);
}
// 算出放進 list 第 i 格的排序值；空隙用完時先整天重編。
function orderAt(list, i) {
  const o = between(list[i - 1]?.order, list[i]?.order);
  if (o != null) return o;
  renumber(list);
  return i * 1000 + 500;
}

// ---------- 表單 ----------
function openForm({ title, fields, value = {}, onSave, onDelete, saveText = '儲存', hint, live }) {
  const dlg = $('#dlg'), getters = {}, rows = {}, out = h('p', { class: 'live', 'aria-live': 'polite' });
  const refresh = () => { if (live) out.textContent = live(read()); for (const f of fields) if (f.show) rows[f.key].hidden = !f.show(read()); };
  const read = () => Object.fromEntries(Object.entries(getters).map(([k, g]) => [k, g()]));
  const body = fields.map(f => {
    const v = value[f.key] ?? f.def ?? '';
    let input;
    if (f.type === 'select') {
      input = h('select', null, f.options.map(([val, txt]) => h('option', { value: val, selected: val === v }, txt)));
      getters[f.key] = () => input.value;
    } else if (f.type === 'check') {
      input = h('input', { type: 'checkbox', checked: !!v });
      getters[f.key] = () => input.checked;
      return rows[f.key] = h('label', { class: 'checkrow' }, input, f.label);
    } else if (f.type === 'members') {
      const all = !v?.length, boxes = memberIds().map(m => h('input', { type: 'checkbox', value: m, checked: all || v.includes(m) }));
      // 全選存成空陣列，代表「全部的人」。
      getters[f.key] = () => { const on = boxes.filter(b => b.checked).map(b => b.value); return on.length === boxes.length ? [] : on; };
      getters[f.key].none = () => !boxes.some(b => b.checked);
      return rows[f.key] = h('fieldset', null, h('legend', null, f.label), h('div', { class: 'chips' },
        boxes.map(b => h('label', { class: 'chip' }, b, h('span', null, nameOf(b.value))))));
    } else if (f.type === 'textarea') {
      input = h('textarea', { rows: f.rows || 3, value: v, placeholder: f.ph || '' });
      getters[f.key] = () => input.value.trim();
    } else {
      input = h('input', { type: f.type || 'text', value: f.type === 'number' ? v || '' : v, placeholder: f.ph || '', maxLength: f.type && f.type !== 'text' ? null : 300, list: f.options ? 'dl-' + f.key : null });
      if (f.options) f.extra = h('datalist', { id: 'dl-' + f.key }, f.options.map(o => h('option', { value: o })));
      if (f.type === 'number') { input.min = f.step ? 0 : 1; input.step = f.step || 1; input.inputMode = f.step ? 'decimal' : 'numeric'; }
      getters[f.key] = () => f.type === 'number' ? Number(input.value) : input.value.trim();
    }
    return rows[f.key] = h('label', { class: f.half ? 'half' : '' }, h('span', null, f.label), input, f.extra);
  });
  const err = h('p', { class: 'err', role: 'alert' });
  const form = h('form', {
    oninput: refresh,
    onsubmit: e => {
      e.preventDefault();
      const bad = fields.find(f => f.type === 'members' && getters[f.key].none());
      const blank = fields.find(f => f.required && !getters[f.key]());
      if (bad || blank) { err.textContent = bad ? '至少要選一個人' : `請填寫「${blank.label}」`; return; }
      const v = read();
      dlg.close(); onSave(v);
    },
  },
    h('div', { class: 'dlghead' }, h('h2', null, title), h('button', { type: 'button', class: 'icon', 'aria-label': '關閉', onclick: () => dlg.close() }, '✕')),
    hint && h('p', { class: 'hint' }, hint),
    h('div', { class: 'fields' }, body), live && out, err,
    h('div', { class: 'actions' },
      onDelete && h('button', { type: 'button', class: 'danger', onclick: () => { dlg.close(); onDelete(); } }, '刪除'),
      h('button', { class: 'primary' }, saveText)));
  dlg.replaceChildren(form); refresh(); dlg.showModal(); dlg.scrollTop = 0;
}
// 只送出真的改過的欄位，兩個人同時改同一筆的不同欄位時不會互相蓋掉。
const changed = (old, v) => Object.fromEntries(Object.entries(v).filter(([k, x]) => JSON.stringify(old[k] ?? '') !== JSON.stringify(x)
  && !(old[k] == null && (x === false || x === 0 || x === '' || (Array.isArray(x) && !x.length)))));

// ---------- 行程 ----------
const CURRENCY = [['JPY', '日圓 ¥'], ['TWD', '台幣 NT$']];
const dayOptions = () => [['', '待安排'], ...daysBetween(S.trip.start, S.trip.end).map(d => [d, `${shortDate(d)}（${weekday(d)}）`])];
const areas = () => [...new Set(S.items.map(x => x.area).filter(Boolean))];
const likesOf = x => memberIds().filter(m => x.likes?.[m]);
const like = x => me() ? patch('items', x.id, { ['likes.' + me()]: !x.likes?.[me()] }) : chooseMe();
function schedule(x) {
  openForm({
    title: `把「${x.title}」排進`, saveText: '排進去', value: { day: S.trip.start },
    fields: [{ key: 'day', label: '日期', type: 'select', half: true, options: dayOptions().slice(1) }, { key: 'time', label: '時間（可不填）', type: 'time', half: true }],
    onSave: v => {
      const list = dayItems(S.items, v.day);
      patch('items', x.id, { ...v, order: orderAt(list, slotFor(list, v.time)) });
      toast(`已排進 ${shortDate(v.day)}`, '去看看', () => { S.day = v.day; render(); });
    },
  });
}
function editItem(item) {
  const fly = v => v.cat === 'flight', set = v => !!v.day;
  openForm({
    title: item ? '編輯行程' : '新增行程', value: item || { day: S.day, cat: 'sight' },
    fields: [
      { key: 'title', label: '名稱', required: true, ph: '例如：淺草寺' },
      { key: 'cat', label: '類別', type: 'select', half: true, options: Object.entries(CATS).map(([k, [i, n]]) => [k, `${i} ${n}`]) },
      { key: 'day', label: '日期', type: 'select', half: true, options: dayOptions() },
      { key: 'time', label: '開始', type: 'time', half: true, show: set },
      { key: 'endTime', label: '結束', type: 'time', half: true, show: set },
      { key: 'tz', label: '出發時區', type: 'select', half: true, def: 'JP', options: Object.entries(TZ), show: fly },
      { key: 'endTz', label: '抵達時區', type: 'select', half: true, def: 'JP', options: Object.entries(TZ), show: fly },
      { key: 'place', label: '地點', ph: '地名或地址，會自動連到 Google 地圖' },
      { key: 'mapUrl', label: 'Google 地圖連結（可不填）', type: 'url', ph: '貼上地圖 App 分享的連結' },
      { key: 'routeUrl', label: '搭車路線連結（可不填）', type: 'url', ph: '不填會自動從上一站規劃', show: set },
      { key: 'area', label: '區域', ph: '例如：淺草', options: areas() },
      { key: 'hours', label: '營業時間', ph: '例如：10:00–20:00，週三公休', show: v => !fly(v) && v.cat !== 'stay' },
      { key: 'score', label: '食べログ評分', type: 'number', step: '0.01', show: v => v.cat === 'food' },
      { key: 'cost', label: '預估花費', type: 'number', half: true },
      { key: 'currency', label: '幣別', type: 'select', half: true, def: 'JPY', options: CURRENCY },
      { key: 'costType', label: '花費算法', type: 'select', def: 'each', options: [['each', '每人的金額'], ['all', '總金額，由參加的人平分']], show: v => v.cost > 0 },
      { key: 'url', label: '網址', type: 'url', ph: 'https://' },
      { key: 'note', label: '備註', type: 'textarea' },
      { key: 'who', label: '參加的人', type: 'members' },
      { key: 'pending', label: '還沒確定（標示「待定」）', type: 'check' },
    ],
    onSave: v => {
      if (!v.day) v.time = v.endTime = '';
      if (v.cat !== 'flight') v.tz = v.endTz = 'JP';
      const others = dayItems(S.items, v.day).filter(x => x.id !== item?.id);
      if (!item) put('items', newId(), { ...v, by: me() || '', likes: !v.day && me() ? { [me()]: true } : {}, order: orderAt(others, slotFor(others, v.time)) });
      else {
        const c = changed(item, v);
        if ('day' in c || 'time' in c) c.order = orderAt(others, slotFor(others, v.time));
        if (Object.keys(c).length) patch('items', item.id, c);
      }
      S.day = v.day; render();
    },
    onDelete: item && (() => remove('items', item, item.title)),
  });
}
function moveItem(list, from, to) {
  if (to < 0 || to >= list.length || from === to) return;
  const rest = list.filter((_, i) => i !== from);
  patch('items', list[from].id, { order: orderAt(rest, to) });
}
function startDrag(e, li, list) {
  if (e.button) return;
  e.preventDefault();
  const ul = li.parentNode, from = [...ul.children].indexOf(li);
  let y0 = e.pageY, y = e.clientY, raf;
  S.dragging = true; li.classList.add('drag');
  // 只搬動旁邊的項目，被拖的元素留在原節點，手機上的觸控才不會中斷。
  const place = () => {
    const pageY = y + scrollY;
    let n;
    while ((n = li.previousElementSibling) && pageY - y0 < -n.offsetHeight / 2) { const t = li.offsetTop; li.after(n); y0 += li.offsetTop - t; }
    while ((n = li.nextElementSibling) && pageY - y0 > n.offsetHeight / 2) { const t = li.offsetTop; li.before(n); y0 += li.offsetTop - t; }
    li.style.transform = `translateY(${pageY - y0}px)`;
  };
  const tick = () => {
    const d = y < 130 ? -8 : y > innerHeight - 110 ? 8 : 0;
    if (d) { scrollBy(0, d); place(); }
    raf = requestAnimationFrame(tick);
  };
  const move = ev => { y = ev.clientY; place(); };
  const end = ev => {
    cancelAnimationFrame(raf);
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    const to = [...ul.children].indexOf(li);
    S.dragging = false;
    if (ev.type === 'pointerup') moveItem(list, from, to);
    render();
  };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  raf = requestAnimationFrame(tick);
}
function routeLinks(x, prev) {
  return [
    (isUrl(x.mapUrl) || x.place) && h('a', { href: isUrl(x.mapUrl) ? x.mapUrl : mapUrl(x.place), target: '_blank', rel: 'noopener' }, '地圖'),
    x.place && !(x.cat === 'flight' && x.tz === 'TW') && h('a', { href: fromHereUrl(x.place), target: '_blank', rel: 'noopener' }, '從這裡出發'),
    isUrl(x.routeUrl) && x.day ? h('a', { href: x.routeUrl, target: '_blank', rel: 'noopener' }, '搭車路線') : x.day && x.place && prev && prev.place !== x.place && h('a', { href: routeUrl(prev.place, x.place), target: '_blank', rel: 'noopener' }, '從上一站搭車'),
  ];
}
function itemCard(x, i, list) {
  const [icon, cat] = CATS[x.cat] || CATS.other, prev = list.slice(0, i).reverse().find(p => p.place);
  const mixed = x.cat === 'flight' && x.tz !== x.endTz;
  const li = h('li', { class: `stop c-${x.cat in CATS ? x.cat : 'other'}${x.pending ? ' pending' : ''}`, 'data-id': x.id },
    h('div', { class: 'time' }, x.time || (x.day ? '—' : ''), mixed && x.time && h('small', null, TZ[x.tz]?.slice(0, 2)),
      x.endTime && h('span', null, x.endTime, mixed && h('small', null, TZ[x.endTz]?.slice(0, 2)))),
    h('div', { class: 'card' },
      h('button', { class: 'body', onclick: () => editItem(x), 'aria-label': `編輯 ${x.title}` },
        h('span', { class: 'cat' }, `${icon} ${cat}${x.area && !x.day ? '・' + x.area : ''}`, x.pending && h('b', null, '待定')),
        h('strong', null, x.title),
        x.score > 0 && h('span', { class: 'score' }, `★ ${Number(x.score).toFixed(2)} 食べログ`, x.award && h('b', null, x.award)),
        x.place && h('span', { class: 'place' }, x.place),
        x.hours && h('span', { class: 'place' }, '營業時間 ' + x.hours),
        x.cost > 0 && h('span', { class: 'place' }, `預估 ${money(x.cost, x.currency)}${x.costType === 'all' ? '（總金額）' : '／人'}`),
        x.note && h('span', { class: 'note' }, x.note),
        !x.day && likesOf(x).length > 0 && h('span', { class: 'who' }, '♥ ' + likesOf(x).map(nameOf).join('、')),
        x.who?.length > 0 && h('span', { class: 'who' }, '👤 ' + x.who.map(nameOf).join('、'))),
      h('div', { class: 'links' },
        !x.day && h('button', { onclick: () => like(x), 'aria-pressed': String(!!x.likes?.[me()]) }, `${x.likes?.[me()] ? '♥' : '♡'} 想去 ${likesOf(x).length || ''}`),
        !x.day && h('button', { onclick: () => schedule(x) }, '排進某一天'),
        routeLinks(x, prev),
        isUrl(x.scoreUrl) && h('a', { href: x.scoreUrl, target: '_blank', rel: 'noopener' }, '食べログ'),
        isUrl(x.url) && x.url !== x.scoreUrl && h('a', { href: x.url, target: '_blank', rel: 'noopener' }, '網址'))),
    x.day && h('div', { class: 'sort' },
      h('button', { 'aria-label': `${x.title} 上移`, disabled: i === 0, onclick: () => moveItem(list, i, i - 1) }, '▲'),
      h('button', { class: 'grip', 'aria-label': `拖曳 ${x.title}`, tabIndex: -1, onpointerdown: e => startDrag(e, li, list) }, '⠿'),
      h('button', { 'aria-label': `${x.title} 下移`, disabled: i === list.length - 1, onclick: () => moveItem(list, i, i + 1) }, '▼')));
  return li;
}
// ---------- 找靈感 ----------
// IG 和 Threads 的搜尋網址會被手機 App 攔走又不帶關鍵字，所以改用 Google 找這兩站的貼文。
const google = q => 'https://www.google.com/search?q=' + encodeURIComponent(q);
const SEARCH = [['Threads 貼文', k => google(k + ' (site:threads.com OR site:threads.net)')], ['IG 貼文', k => google(k + ' site:instagram.com')], ['Google 地圖', mapUrl]];
function editIdea(list, x) {
  const link = list === 'link';
  openForm({
    title: (x ? '編輯' : '新增') + (link ? '推薦網站' : '關鍵字'), value: x,
    fields: link ? [{ key: 'text', label: '名稱', required: true, ph: '例如：淺草美食整理' }, { key: 'url', label: '網址', type: 'url', required: true, ph: 'https://' }, { key: 'note', label: '說明' }]
      : [{ key: 'text', label: '關鍵字', required: true, ph: '例如：下北澤 古著' }],
    onSave: v => {
      if (!x) return put('checks', newId(), { list, note: '', ...v, order: Date.now() });
      const c = changed(x, v); if (Object.keys(c).length) patch('checks', x.id, c);
    },
    onDelete: x && (() => remove('checks', x, x.text)),
  });
}
function ideasView() {
  const get = l => S.checks.filter(x => x.list === l).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const edit = (l, x) => h('button', { class: 'more', 'aria-label': `編輯 ${x.text}`, onclick: () => editIdea(l, x) }, '⋯');
  const out = u => ({ href: u, target: '_blank', rel: 'noopener' });
  const kw = get('kw'), link = get('link');
  return [
    h('div', { class: 'dayhead' }, h('h2', null, '社群關鍵字'), h('button', { class: 'ghost', onclick: () => editIdea('kw') }, '＋ 關鍵字')),
    h('p', { class: 'hint' }, '點「Threads 貼文」或「IG 貼文」會用 Google 找貼文。想在 App 裡搜尋，就按「複製」，再到 App 的搜尋貼上。'),
    kw.length ? h('ul', { class: 'rows ideas' }, kw.map(x => h('li', null, h('div', { class: 'grow' }, h('strong', null, x.text),
      h('div', { class: 'links' }, SEARCH.map(([n, u]) => h('a', out(u(x.text)), n)), h('button', { onclick: () => copy(x.text, '已複製，到 App 的搜尋貼上') }, '複製'))), edit('kw', x)))) : h('p', { class: 'empty' }, '還沒有關鍵字。'),
    h('div', { class: 'dayhead' }, h('h2', null, '推薦網站'), h('button', { class: 'ghost', onclick: () => editIdea('link') }, '＋ 網站')),
    link.length ? h('ul', { class: 'rows ideas' }, link.map(x => h('li', null, isUrl(x.url) ? h('a', { class: 'body grow', ...out(x.url) }, h('strong', null, x.text), x.note && h('small', null, x.note)) : h('span', { class: 'body grow' }, x.text), edit('link', x)))) : h('p', { class: 'empty' }, '看到不錯的整理文章或貼文，把網址存在這裡。'),
  ];
}
function poolView() {
  const all = dayItems(S.items, ''), as = [...new Set(all.map(x => x.area).filter(Boolean))], area = as.includes(S.area) ? S.area : '';
  const list = all.filter(x => !area || x.area === area).sort((a, b) => likesOf(b).length - likesOf(a).length || (b.score || 0) - (a.score || 0));
  return [
    h('div', { class: 'seg' }, [['spots', '想去的地方'], ['ideas', '找靈感']].map(([k, t]) => h('button', { 'aria-pressed': String(S.pool === k), onclick: () => { S.pool = k; render(); } }, t))),
    S.pool === 'ideas' ? ideasView() : [
      h('p', { class: 'hint' }, '想去的地方都可以按「＋」加進來。喜歡就按「想去」，每一區裡票數高的排前面，同票看食べログ評分（3.5 以上就算很好）。'),
      as.length > 1 && h('div', { class: 'areas' }, ['', ...as].map(a => h('button', { 'aria-pressed': String(a === area), onclick: () => { S.area = a; render(); } }, a || '全部'))),
      list.length ? (area || !as.length ? [area] : [...as, '']).map(a => [a, area || !as.length ? list : list.filter(x => (x.area || '') === a)]).filter(([, l]) => l.length).map(([a, l]) => [
        as.length > 0 && h('h2', { class: 'zone' }, a || '還沒分區', h('small', null, `${l.length} 個地方`)),
        h('ol', { class: 'line pool' }, l.map(itemCard))]) : h('p', { class: 'empty' }, '還沒有想去的地方。看到想去的景點或店家，按「＋」先存起來。'),
      h('button', { class: 'fab', 'aria-label': '新增行程', onclick: () => editItem() }, '＋')],
  ];
}
function planView() {
  const days = daysBetween(S.trip.start, S.trip.end), list = dayItems(S.items, S.day), sorted = byTime(list), wait = S.day === '';
  const title = S.trip.dayTitles?.[S.day];
  return [
    h('div', { class: 'days', role: 'group', 'aria-label': '選擇日期' }, h('button', { class: 'wait', 'aria-pressed': String(wait), onclick: () => { S.day = ''; render(); scrollTo(0, 0); } },
      h('small', null, '待排'), h('b', null, '📥'), h('i', null, dayItems(S.items, '').length || '')), days.map(d => h('button', {
      'aria-pressed': String(d === S.day), class: d === todayIn('Asia/Tokyo') ? 'today' : '', onclick: () => { S.day = d; render(); scrollTo(0, 0); },
    }, h('small', null, weekday(d)), h('b', null, +d.slice(8)), h('i', null, S.items.filter(x => x.day === d).length || '')))),
    ...(wait ? poolView() : [h('div', { class: 'dayhead' },
      h('button', {
        class: 'daytitle', onclick: () => openForm({
          title: `${shortDate(S.day)} 的主題`, value: { t: title }, fields: [{ key: 't', label: '主題', ph: '例如：淺草・上野' }],
          onSave: v => patchTrip({ ['dayTitles.' + S.day]: v.t }),
        }),
      }, h('span', null, `${shortDate(S.day)}（${weekday(S.day)}）`), h('strong', null, title || '＋ 幫這天取個主題')),
      sorted.some((x, i) => x !== list[i]) && h('button', { class: 'ghost', onclick: () => renumber(sorted) }, '依時間排序')),
    list.length ? h('ol', { class: 'line' }, list.map(itemCard)) : h('p', { class: 'empty' }, '這天還沒有行程。按右下角的「＋」新增第一筆。'),
    h('button', { class: 'fab', 'aria-label': '新增行程', onclick: () => editItem() }, '＋')]),
  ];
}

// ---------- 清單 ----------
function chooseMe(then) {
  openForm({
    title: '你是哪一位？', hint: '只記在這支手機上，用來顯示你自己的清單和預估花費。', value: { m: me() || memberIds()[0] },
    fields: [{ key: 'm', label: '我是', type: 'select', options: memberIds().map(m => [m, nameOf(m)]) }],
    onSave: v => { store.set('me:' + tripId, v.m); render(); then?.(); },
  });
}
// each：同一份清單，各勾各的；mine：每個人只看到自己的。
const LISTS = {
  pack: { tab: '行李', each: true, hint: '大家共用同一份清單，每個人各勾各的。', empty: '還沒有行李項目，例如充電器、保暖衣物。' },
  prep: { tab: '行前', each: true, hint: '出發前每個人都要確認的事，各勾各的。', empty: '還沒有行前事項。' },
  todo: { tab: '待辦', hint: '共用待辦，任何人打勾都算完成。', empty: '還沒有待辦事項，例如訂餐廳、買車票。' },
  buy: { tab: '購物', mine: true, hint: '你自己的購物清單。', empty: '還沒有想買的東西。' },
};
function editCheck(x) {
  const L = LISTS[S.list];
  if (L.mine && !me()) return chooseMe(() => editCheck(x));
  const extra = L.mine ? [{ key: 'note', label: '備註', ph: '例如：哪裡買、預算' }]
    : L.each ? [] : [{ key: 'owner', label: '負責人', type: 'select', options: [['', '不指定'], ...memberIds().map(m => [m, nameOf(m)])] }];
  openForm(x ? {
    title: '編輯項目', value: x, fields: [{ key: 'text', label: '內容', required: true }, ...extra],
    onSave: v => { const c = changed(x, v); if (Object.keys(c).length) patch('checks', x.id, c); },
    onDelete: () => remove('checks', x, x.text),
  } : {
    title: '新增' + L.tab + '項目', saveText: '新增',
    fields: [{ key: 'text', label: '內容（一行一項，可一次加很多）', type: 'textarea', rows: 6, required: true }, ...extra],
    onSave: v => v.text.split('\n').map(t => t.trim()).filter(Boolean).slice(0, 100).forEach((text, i) =>
      put('checks', newId(), { list: S.list, text: text.slice(0, 300), note: v.note || '', owner: L.mine ? me() : v.owner || '', done: {}, order: Date.now() + i })),
  });
}
function listView() {
  const L = LISTS[S.list], ids = memberIds(), who = me();
  const rows = S.checks.filter(x => x.list === S.list && (!L.mine || x.owner === who)).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const key = L.each ? who : 'all', isDone = x => !!(key && x.done?.[key]);
  const toggle = x => L.each && !who ? chooseMe() : patch('checks', x.id, { ['done.' + key]: !isDone(x) });
  const sub = x => L.each ? `${ids.filter(m => x.done?.[m]).length}/${ids.length} 人完成` : L.mine ? x.note || '' : x.owner ? '負責：' + nameOf(x.owner) : '';
  return [
    h('div', { class: 'seg' }, Object.entries(LISTS).map(([k, l]) =>
      h('button', { 'aria-pressed': String(S.list === k), onclick: () => { S.list = k; render(); } }, l.tab))),
    h('div', { class: 'dayhead' }, h('p', { class: 'hint' }, L.hint),
      (L.each || L.mine) && h('button', { class: 'ghost', onclick: () => chooseMe() }, who ? '我是 ' + nameOf(who) : '選擇我是誰')),
    rows.length ? h('ul', { class: 'checks' }, rows.map(x => h('li', { class: isDone(x) ? 'done' : '' },
      h('input', { type: 'checkbox', checked: isDone(x), 'aria-label': x.text, onclick: e => { e.preventDefault(); setTimeout(toggle, 0, x); } }),
      h('button', { class: 'body', onclick: () => editCheck(x) }, h('span', null, x.text), h('small', null, sub(x)))))) :
      h('p', { class: 'empty' }, L.mine && !who ? '先選擇你是誰，才能看自己的購物清單。' : L.empty),
    h('button', { class: 'fab', 'aria-label': '新增項目', onclick: () => editCheck() }, '＋'),
  ];
}

// ---------- 分帳 ----------
function editExpense(x) {
  const mem = memberIds().map(m => [m, nameOf(m)]), today = todayIn('Asia/Tokyo');
  openForm({
    title: x ? '編輯花費' : '新增花費', value: x || { payer: me() || mem[0]?.[0], date: today },
    fields: [
      { key: 'title', label: '項目', required: true, ph: '例如：晚餐' },
      { key: 'amount', label: '金額', type: 'number', required: true, half: true },
      { key: 'currency', label: '幣別', type: 'select', half: true, def: 'JPY', options: CURRENCY },
      { key: 'payer', label: '誰付的', type: 'select', half: true, options: mem },
      { key: 'date', label: '日期', type: 'date', half: true, required: true },
      { key: 'sharedBy', label: '分給誰', type: 'members' },
    ],
    onSave: v => {
      if (!x) return put('expenses', newId(), v);
      const c = changed(x, v); if (Object.keys(c).length) patch('expenses', x.id, c);
    },
    onDelete: x && (() => remove('expenses', x, x.title)),
  });
}
function converter() {
  openForm({
    title: '日圓換算', saveText: '儲存匯率', value: { rate: S.trip.rate }, hint: '匯率是大家共用的，只用在這個換算。',
    fields: [{ key: 'jpy', label: '日圓金額', type: 'number', half: true }, { key: 'rate', label: '1 日圓 = 台幣', type: 'number', step: 'any', half: true, required: true }],
    live: v => v.jpy && v.rate ? `¥${v.jpy.toLocaleString('en-US')} ≈ NT$${Math.round(v.jpy * v.rate).toLocaleString('en-US')}` : '輸入金額就會換算',
    onSave: v => { if (v.rate !== S.trip.rate) patchTrip({ rate: v.rate }); },
  });
}
function estimatePanel() {
  const who = me(), get = c => estimate(S.items.filter(x => x.day), memberIds(), who, c), e = who && get('JPY'), tw = who ? get('TWD').total : 0;
  return h('section', { class: 'panel' },
    h('div', { class: 'total' }, h('span', null, who ? nameOf(who) + '的預估花費' : '個人預估花費'), who && h('strong', null, money(Math.round(e.total), 'JPY'))),
    tw > 0 && h('p', null, `另有台幣花費 ${money(Math.round(tw), 'TWD')}`),
    who ? h('p', { class: 'hint' }, e.total || tw ? Object.entries(e.byCat).map(([c, n]) => `${(CATS[c] || CATS.other)[1]} ${money(Math.round(n), 'JPY')}`).join('・') + (e.total ? '。' : '') + '只算已排進日期的行程。' : '在行程裡填「預估花費」，這裡就會加總，包含機票和住宿。')
      : null);
}
function moneyView() {
  const ids = memberIds(), rows = [...S.expenses].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const used = ['JPY', 'TWD'].filter(c => rows.some(x => x.currency === c));
  return [
    h('div', { class: 'dayhead' }, h('h2', null, '實際花費與分帳'), h('button', { class: 'ghost', onclick: converter }, '日圓換算')),
    used.map(c => {
      const pays = settle(balances(rows, ids, c));
      return h('section', { class: 'panel' },
        h('div', { class: 'total' }, h('span', null, c === 'JPY' ? '日圓總花費' : '台幣總花費'), h('strong', null, money(rows.filter(x => x.currency === c).reduce((s, x) => s + x.amount, 0), c))),
        pays.length ? h('ul', { class: 'pays' }, pays.map(p => h('li', null, h('span', null, `${nameOf(p.from)} → ${nameOf(p.to)}`), h('b', null, money(p.amount, c))))) : h('p', { class: 'hint' }, '已經結清，不用轉帳。'));
    }),
    rows.length ? h('ul', { class: 'rows' }, rows.map(x => h('li', null, h('button', { class: 'body', onclick: () => editExpense(x) },
      h('span', null, h('strong', null, x.title), h('small', null, `${shortDate(x.date)}・${nameOf(x.payer)} 付・${x.sharedBy?.length ? x.sharedBy.map(nameOf).join('、') : '全部的人'}分`)),
      h('b', null, money(x.amount, x.currency)))))) : h('p', { class: 'empty' }, '還沒有花費。記下第一筆後，這裡會算出誰該給誰多少。'),
    h('button', { class: 'fab', 'aria-label': '新增花費', onclick: () => editExpense() }, '＋'),
  ];
}

// ---------- 首頁 ----------
function askAI() {
  openForm({
    title: '問 AI', saveText: '複製問題和行程', hint: '會把你的問題和整份行程一起複製，貼到 Claude 或其他 AI 就能問。不包含共用連結、名字和帳目。',
    fields: [{ key: 'q', label: '想問什麼', type: 'textarea', required: true, ph: '例如：今天下雨，下午可以改去哪裡？' }],
    onSave: v => {
      const now = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Tokyo', dateStyle: 'full', timeStyle: 'short' }).format(new Date());
      copy(`以下是我們六個人的東京行程，請用繁體中文、根據行程回答最後的問題。營業時間、票價、班次請先上網確認，不確定就直接說。\n現在的日本時間：${now}\n\n${asText(true)}\n\n我的問題：${v.q}`, '已複製，貼到 AI 的對話框');
    },
  });
}
function homeView() {
  const who = me(), now = Date.now(), today = todayIn('Asia/Tokyo'), { start, end } = S.trip;
  const mine = S.items.filter(x => x.day && (!who || !x.who?.length || x.who.includes(who)));
  const { current, next } = nowNext(mine, now), during = today >= start && today <= end;
  const day = during ? today : start, list = dayItems(mine, day);
  const prevOf = x => { const l = dayItems(mine, x.day); return l.slice(0, l.indexOf(x)).reverse().find(p => p.place); };
  const card = (label, x, when) => h('section', { class: `panel next c-${x.cat in CATS ? x.cat : 'other'}` },
    h('p', { class: 'when' }, h('b', null, label), ' ' + when),
    h('button', { class: 'body', onclick: () => editItem(x), 'aria-label': `編輯 ${x.title}` },
      h('strong', null, x.title),
      h('span', null, `${shortDate(x.day)}（${weekday(x.day)}）${x.time}${x.tz === 'TW' ? '（台灣時間）' : ''}${x.endTime ? ' – ' + x.endTime + (x.endTz !== x.tz ? `（${TZ[x.endTz]}）` : '') : ''}`),
      x.place && h('span', null, x.place), x.hours && h('span', null, '營業時間 ' + x.hours), x.note && h('span', null, x.note)),
    h('div', { class: 'links' }, routeLinks(x, prevOf(x))));
  const stay = S.items.find(x => x.cat === 'stay' && x.day && x.place), out = u => ({ href: u, target: '_blank', rel: 'noopener' });
  const top = dayItems(S.items, '').filter(x => likesOf(x).length).sort((a, b) => likesOf(b).length - likesOf(a).length).slice(0, 5);
  const link = (u, t, sub) => h('li', null, h('a', { class: 'body', ...out(u) }, h('span', null, h('strong', null, t), sub && h('small', null, sub))));
  return [
    !who && h('button', { class: 'ghost wide', onclick: () => chooseMe() }, '先選擇你是誰，只看跟你有關的行程'),
    current && card('現在', current.x, current.x.endTime ? `到 ${current.x.endTime}` : ''),
    next && card('接下來', next.x, until(next.start - now)),
    !current && !next && h('section', { class: 'panel' }, h('p', null, today > end ? '旅程結束，辛苦了。記得到「分帳」結清。' : '接下來沒有填時間的行程。')),
    h('button', { class: 'primary wide', onclick: askAI }, '💬 問 AI'),
    h('div', { class: 'dayhead' }, h('h2', null, `${during ? '今天' : '第一天'} ${shortDate(day)}（${weekday(day)}）${S.trip.dayTitles?.[day] || ''}`), h('button', { class: 'ghost', onclick: () => go('plan', { day }) }, '看完整行程')),
    list.length ? h('ul', { class: 'rows' }, list.map(x => h('li', { class: x === current?.x ? 'on' : '' }, h('button', { class: 'body', onclick: () => editItem(x) },
      h('span', null, h('strong', null, x.title), x.place && h('small', null, x.place)), h('b', null, x.time || '—'))))) : h('p', { class: 'hint' }, '這天還沒有行程。'),
    h('h2', null, '搭車'),
    h('ul', { class: 'rows' },
      stay && link(isUrl(stay.routeUrl) ? stay.routeUrl : fromHereUrl(stay.place), '從這裡回住處', stay.place),
      link(fromHereUrl('成田空港 第1ターミナル'), '從這裡去成田機場 T1', '回程搭機用'),
      link('https://transit.yahoo.co.jp/diainfo/area/4', '電車有沒有誤點', '關東各線運行情報，日文'),
      link('https://www.keisei.co.jp/', '京成電鐵官網', '往返成田和住處的路線，日文')),
    h('h2', null, '大家最想去的'),
    h('ul', { class: 'rows' }, top.map(x => h('li', null, h('button', { class: 'body', onclick: () => editItem(x) }, h('span', null, h('strong', null, x.title), h('small', null, [x.area, x.hours].filter(Boolean).join('・'))), h('b', null, `♥ ${likesOf(x).length}`)))),
      h('li', null, h('button', { class: 'body', onclick: () => go('plan', { day: '', pool: 'spots' }) }, h('strong', null, top.length ? '看全部想去的地方' : '還沒有人投票，去投票')))),
  ];
}

// ---------- 我的 ----------
const go = (tab, set = {}) => { Object.assign(S, { tab }, set); render(); scrollTo(0, 0); };
function mineView() {
  const who = me(), ids = memberIds();
  if (!who) return [
    h('h2', null, '你是哪一位？'), h('p', { class: 'hint' }, '選好之後，這裡只顯示跟你有關的行程、清單和花費。這支手機會記住。'),
    h('ul', { class: 'rows' }, ids.map(m => h('li', null, h('button', { class: 'body', onclick: () => { store.set('me:' + tripId, m); render(); } }, h('strong', null, nameOf(m))))))];
  const joined = S.items.filter(x => !x.who?.length || x.who.includes(who));
  const days = daysBetween(S.trip.start, S.trip.end).map(d => [d, dayItems(joined, d)]).filter(([, l]) => l.length);
  const left = l => S.checks.filter(x => x.list === l && !x.done?.[LISTS[l].each ? who : 'all'] && (LISTS[l].each || x.owner === who));
  const lists = Object.entries(LISTS).map(([k, l]) => [k, l.tab, left(k)]);
  const debts = ['JPY', 'TWD'].flatMap(c => settle(balances(S.expenses, ids, c)).filter(p => p.from === who || p.to === who).map(p => ({ ...p, c })));
  const pool = dayItems(S.items, ''), liked = pool.filter(x => x.likes?.[who]);
  const row = (fn, main, sub, end) => h('li', null, h('button', { class: 'body', onclick: fn }, h('span', null, h('strong', null, main), sub && h('small', null, sub)), end && h('b', null, end)));
  return [
    h('div', { class: 'dayhead' }, h('h2', null, `${nameOf(who)}的頁面`), h('button', { class: 'ghost', onclick: () => chooseMe() }, '換人')),
    h('h2', null, '還沒完成'),
    h('ul', { class: 'rows' }, lists.map(([k, t, l]) => row(() => go('list', { list: k }), k === 'todo' ? '我負責的待辦' : t, l.slice(0, 3).map(x => x.text).join('、') + (l.length > 3 ? '…' : ''), l.length ? `${l.length} 項` : '✓'))),
    h('h2', null, '我的帳'),
    estimatePanel(),
    h('ul', { class: 'rows' }, debts.length ? debts.map(p => row(() => go('money'), p.from === who ? `要給 ${nameOf(p.to)}` : `${nameOf(p.from)} 要給你`, '', money(p.amount, p.c))) : row(() => go('money'), '目前不用收付款')),
    h('h2', null, '我想去的'),
    h('ul', { class: 'rows' }, liked.map(x => row(() => editItem(x), x.title, [x.area, `${likesOf(x).length} 人想去`].filter(Boolean).join('・'))),
      row(() => go('plan', { day: '', pool: 'spots' }), liked.length ? '去看其他地方' : '去投票', `待排有 ${pool.length} 個地方`)),
    h('h2', null, '我的行程'),
    days.map(([d, l]) => [h('p', { class: 'hint' }, `${shortDate(d)}（${weekday(d)}）${S.trip.dayTitles?.[d] || ''}`),
      h('ul', { class: 'rows' }, l.map(x => row(() => go('plan', { day: d }), x.title + (x.pending && !x.title.includes('待') ? '（待定）' : ''), x.place, x.time)))]),
    h('p', { class: 'hint' }, '這一頁只是幫你篩選，不是私人空間。拿到連結的人都能切換成其他人來看。'),
  ];
}

// ---------- 更多 ----------
function asText(full) {
  const extra = x => full ? [x.hours && '營業時間 ' + x.hours, x.note].filter(Boolean).map(t => '｜' + t.replace(/\n/g, ' ')).join('') : '';
  return [S.trip.title, ...daysBetween(S.trip.start, S.trip.end).flatMap(d => {
    const l = dayItems(S.items, d), t = S.trip.dayTitles?.[d];
    return ['', `【${shortDate(d)}（${weekday(d)}）${t ? ' ' + t : ''}】`, ...(l.length ? l.map(x => {
      const z = k => x.cat === 'flight' && x.tz !== x.endTz ? `（${TZ[x[k]]?.slice(0, 2)}）` : '';
      return `・${x.time ? x.time + z('tz') + (x.endTime ? '–' + x.endTime + z('endTz') : '') + ' ' : ''}${x.title}${x.pending ? '（待定）' : ''}${x.place ? '｜' + x.place : ''}${extra(x)}`;
    }) : ['・（空）'])];
  }), ...(dayItems(S.items, '').length ? ['', '【待安排】', ...dayItems(S.items, '').map(x => `・${x.title}${x.place ? '｜' + x.place : ''}${extra(x)}`)] : [])].join('\n');
}
async function copy(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); }
  catch { openForm({ title: '長按全選後複製', saveText: '完成', value: { t: text }, fields: [{ key: 't', label: '內容', type: 'textarea', rows: 10 }], onSave() {} }); }
}
async function saveFile(name, type, text) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer:coarse)').matches) {
    try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
}
const backup = () => saveFile(`tokyo-trip-${todayIn('Asia/Taipei')}.json`, 'application/json',
  JSON.stringify({ version: 1, trip: S.trip, ...Object.fromEntries(COLS.map(c => [c, S[c]])) }, null, 2));
function restore() {
  h('input', {
    type: 'file', accept: '.json,application/json', onchange: async e => {
      let d;
      try {
        d = JSON.parse(await e.target.files[0].text());
        if (d.version !== 1 || !d.trip?.start || !d.trip?.end || !d.trip?.members || !COLS.every(c => Array.isArray(d[c]) && d[c].every(x => typeof x.id === 'string'))) throw 0;
      } catch { return toast('這不是本網站匯出的備份檔'); }
      if (!confirm(`要還原這份備份嗎？備份裡的 ${d.items.length} 筆行程會覆蓋目前的同一筆，備份之後才新增的資料會保留。`)) return;
      const ops = [[tripRef(), d.trip], ...COLS.flatMap(c => d[c].map(x => [ref(c, x.id), strip(x)]))];
      try {
        for (let i = 0; i < ops.length; i += 400) {
          const b = fb.writeBatch(db);
          ops.slice(i, i + 400).forEach(o => b.set(...o));
          await b.commit();
        }
        toast('備份已還原');
      } catch (err) { failed(err); }
    },
  }).click();
}
function moreView() {
  const row = (t, sub, fn) => h('li', null, h('button', { class: 'body', onclick: fn }, h('span', null, h('strong', null, t), h('small', null, sub))));
  return [
    h('h2', null, '分享與匯出'),
    h('ul', { class: 'rows' },
      row('複製共用連結', '拿到連結的人都能看和編輯，只傳給同行的人', () => copy(location.href, '連結已複製')),
      row('複製文字版行程', '可以直接貼到 LINE', () => copy(asText(), '行程已複製')),
      row('匯出到行事曆', '下載 .ics 檔', () => saveFile('tokyo-trip.ics', 'text/calendar', toICS(S.items.filter(x => x.day)))),
      row('下載備份', '行程、清單、分帳全部存成一個檔案', backup),
      row('還原備份', '從之前下載的備份檔恢復', restore)),
    h('h2', null, '優惠券'),
    h('ul', { class: 'rows' },
      isUrl(S.trip.couponUrl) && h('li', null, h('a', { class: 'body', href: S.trip.couponUrl, target: '_blank', rel: 'noopener' }, h('strong', null, '開啟優惠券網站'))),
      row(S.trip.couponUrl ? '修改優惠券連結' : '設定優惠券連結', '大家共用', () => openForm({
        title: '優惠券連結', value: { u: S.trip.couponUrl }, fields: [{ key: 'u', label: '網址', type: 'url', ph: 'https://' }], onSave: v => patchTrip({ couponUrl: v.u }),
      }))),
    h('h2', null, '旅伴（點一下改名字）'),
    h('ul', { class: 'rows' }, memberIds().map(m => row(nameOf(m), m === me() ? '這支手機的使用者' : '', () => openForm({
      title: '改名字', value: { n: nameOf(m) }, fields: [{ key: 'n', label: '名字', required: true }], onSave: v => patchTrip({ [`members.${m}.name`]: v.n }),
    })))),
    h('p', { class: 'hint' }, '請不要在這裡記護照號碼、信用卡或門鎖密碼。'),
    h('p', { class: 'hint' }, '加到主畫面：iPhone 用 Safari 的「分享 → 加入主畫面」，Android 用 Chrome 選單的「加到主畫面」。開過一次之後，沒有網路也能看和修改。'),
  ];
}

// ---------- 畫面 ----------
function status() {
  const m = Object.values(S.meta);
  if (!navigator.onLine || m.some(x => x.fromCache)) return ['off', m.some(x => x.hasPendingWrites) ? '離線・有修改待上傳' : '離線'];
  return m.some(x => x.hasPendingWrites) ? ['busy', '儲存中'] : ['ok', '已同步'];
}
function countdown() {
  const t = todayIn('Asia/Taipei'), n = Math.round((Date.parse(S.trip.start) - Date.parse(t)) / 864e5);
  if (n > 0) return `出發倒數 ${n} 天`;
  const d = daysBetween(S.trip.start, S.trip.end).indexOf(todayIn('Asia/Tokyo'));
  return d >= 0 ? `旅程第 ${d + 1} 天` : t > S.trip.end ? '旅程結束' : '今天出發';
}
function render() {
  if (!S.trip || S.dragging) return;
  const [cls, txt] = status(), strip0 = $('.days')?.scrollLeft, areaX = $('.areas')?.scrollLeft || 0;
  $('#top').replaceChildren(h('div', null, h('h1', null, S.trip.title), h('p', null, countdown())), h('span', { class: 'sync ' + cls }, txt));
  $('#main').replaceChildren(...[{ home: homeView, plan: planView, list: listView, money: moneyView, mine: mineView, more: moreView }[S.tab]()].flat(9).filter(Boolean));
  if ($('.areas')) $('.areas').scrollLeft = areaX;
  if (strip0 != null && $('.days')) $('.days').scrollLeft = strip0;
  const nav = $('#nav'); nav.hidden = false;
  nav.replaceChildren(...[['home', '🏠', '首頁'], ['plan', '🗓️', '行程'], ['list', '🧳', '清單'], ['money', '💴', '分帳'], ['mine', '👤', '我的'], ['more', '⋯', '更多']].map(([k, i, t]) =>
    h('button', { 'aria-current': S.tab === k ? 'page' : null, onclick: () => { S.tab = k; render(); scrollTo(0, 0); } }, h('span', { 'aria-hidden': 'true' }, i), t)));
}
function message(title, text, ...extra) {
  $('#nav').hidden = true;
  $('#top').replaceChildren(h('h1', null, '東京行程'));
  $('#main').replaceChildren(h('div', { class: 'empty' }, h('h2', null, title), h('p', null, text), ...extra));
}
function askLink() {
  message('請貼上共用連結', '這裡看不到是哪一份行程。請把旅伴傳給你的完整連結貼進來。', h('button', {
    class: 'primary', onclick: () => openForm({
      title: '貼上共用連結', saveText: '開啟', fields: [{ key: 'u', label: '連結', required: true }],
      onSave: v => { const id = v.u.split('#').pop(); if (/^[\w-]{20,}$/.test(id)) { location.hash = id; } else toast('這個連結不完整'); },
    }),
  }, '貼上連結'));
}
function installManifest() {
  // 主畫面的捷徑要記得行程代碼，所以在開啟後才產生 manifest。
  const abs = p => new URL(p, location.href).href;
  const m = { name: '東京行程', short_name: '東京行程', lang: 'zh-Hant', display: 'standalone', start_url: location.href, scope: abs('./'),
    background_color: '#f2f4f7', theme_color: '#1d3557', icons: [{ src: abs('icon.png'), sizes: '512x512', type: 'image/png' }] };
  document.head.append(h('link', { rel: 'manifest', href: URL.createObjectURL(new Blob([JSON.stringify(m)], { type: 'application/manifest+json' })) }));
}
function start() {
  const id = location.hash.slice(1);
  if (/^[\w-]{20,}$/.test(id)) { tripId = id; store.set('trip', id); }
  else if ((tripId = store.get('trip'))) history.replaceState(null, '', '#' + tripId);
  else return askLink();
  addEventListener('hashchange', () => location.reload());
  installManifest();
  if (!config.firebaseConfig) return message('還差一步', '網站已經架好，資料庫還沒接上。');
  db = fb.initializeFirestore(fb.initializeApp(config.firebaseConfig), { localCache: fb.persistentLocalCache({ tabManager: fb.persistentMultipleTabManager() }) });
  if (config.emulator) fb.connectFirestoreEmulator(db, ...config.emulator);
  const fail = e => {
    console.error(e);
    message('打不開這份行程', e.code === 'permission-denied' ? '連結可能不完整，請跟旅伴要一次完整的連結。' : '連線發生問題，請重新整理再試一次。',
      h('button', { class: 'primary', onclick: () => { try { localStorage.removeItem('trip'); } catch { /* 無 */ } location.href = location.pathname; } }, '重新貼上連結'));
  };
  const opt = { includeMetadataChanges: true };
  fb.onSnapshot(tripRef(), opt, s => {
    S.meta.trip = s.metadata;
    if (!s.exists()) return s.metadata.fromCache ? message('連線中…', '第一次開啟需要網路。') : (S.trip = null, message('這份行程還沒有資料', '如果你有備份檔，可以從這裡還原。', h('button', { class: 'primary', onclick: restore }, '還原備份')));
    S.trip = s.data();
    if (S.day == null) { const t = todayIn('Asia/Tokyo'); S.day = daysBetween(S.trip.start, S.trip.end).includes(t) ? t : S.trip.start; }
    document.title = S.trip.title;
    render();
  }, fail);
  for (const c of COLS) fb.onSnapshot(fb.collection(db, 'trips', tripId, c), opt, s => {
    S.meta[c] = s.metadata; S[c] = s.docs.map(d => ({ ...d.data(), id: d.id })); render();
  }, fail);
  const tick = () => { if (S.tab === 'home' && !document.hidden) render(); };
  setInterval(tick, 6e4); document.addEventListener('visibilitychange', tick);
  addEventListener('online', render); addEventListener('offline', render);
}
$('#dlg').addEventListener('click', e => { if (e.target === $('#dlg')) $('#dlg').close(); });
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(console.error);
start();
