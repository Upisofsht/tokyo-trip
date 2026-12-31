// 不碰畫面和資料庫的計算，方便單獨測試。
export function daysBetween(start, end) {
  const out = [];
  for (let t = Date.parse(start + 'T00:00:00Z'); t <= Date.parse(end + 'T00:00:00Z'); t += 864e5)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
export const weekday = d => '日一二三四五六'[new Date(d + 'T00:00:00Z').getUTCDay()];
export const shortDate = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
export const todayIn = tz => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const dayItems = (items, day) => items.filter(i => i.day === day)
  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));

// 插在 before 與 after 之間的排序值；空隙太小時回傳 null，由呼叫端整天重編。
export function between(before, after) {
  if (before == null && after == null) return 1000;
  if (before == null) return after - 1000;
  if (after == null) return before + 1000;
  return after - before > 1e-6 ? (before + after) / 2 : null;
}
// 有時間的項目放到第一個比它晚的項目前面，否則放最後。
export function slotFor(list, time) {
  const i = time ? list.findIndex(x => x.time && x.time > time) : -1;
  return i < 0 ? list.length : i;
}
export const byTime = list => {
  // 沒填時間的項目跟著它前面那個有時間的項目走。
  let last = '';
  return list.map((x, i) => ({ x, i, k: (last = x.time || last) }))
    .sort((a, b) => a.k.localeCompare(b.k) || a.i - b.i).map(o => o.x);
};

// 平分到整數元，除不盡的餘數由名單前面的人各多出 1，總和一定等於原金額。
export function balances(expenses, memberIds, currency) {
  const bal = Object.fromEntries(memberIds.map(m => [m, 0]));
  for (const e of expenses) {
    if (e.currency !== currency) continue;
    const who = memberIds.filter(m => !e.sharedBy?.length || e.sharedBy.includes(m));
    if (!who.length || !(e.payer in bal)) continue;
    const amt = Math.round(Number(e.amount) || 0), base = Math.floor(amt / who.length);
    bal[e.payer] += amt;
    who.forEach((m, i) => { bal[m] -= base + (i < amt - base * who.length ? 1 : 0); });
  }
  return bal;
}
export function settle(bal) {
  const pos = [], neg = [], out = [];
  for (const [id, v] of Object.entries(bal)) if (v > 0) pos.push([id, v]); else if (v < 0) neg.push([id, -v]);
  pos.sort((a, b) => b[1] - a[1]); neg.sort((a, b) => b[1] - a[1]);
  while (pos.length && neg.length) {
    const n = Math.min(pos[0][1], neg[0][1]);
    out.push({ from: neg[0][0], to: pos[0][0], amount: n });
    if (!(pos[0][1] -= n)) pos.shift();
    if (!(neg[0][1] -= n)) neg.shift();
  }
  return out;
}

// 一個人在某個幣別的預估花費：只算他有參加的行程，總金額由參加的人平分。
export function estimate(items, memberIds, who, currency) {
  const byCat = {};
  let total = 0;
  for (const i of items) {
    const joined = memberIds.filter(m => !i.who?.length || i.who.includes(m));
    if (!(i.cost > 0) || (i.currency || 'JPY') !== currency || !joined.includes(who)) continue;
    const n = i.cost / (i.costType === 'all' ? joined.length : 1);
    byCat[i.cat] = (byCat[i.cat] || 0) + n; total += n;
  }
  return { total, byCat };
}

const OFFSET = { JP: 9, TW: 8 };
const icsTime = (day, time, tz) => {
  const [y, m, d] = day.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, h - OFFSET[tz || 'JP'], mi)).toISOString().replace(/[-:]|\.\d{3}/g, '');
};
const esc = s => String(s || '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
const fold = l => l.match(/.{1,24}/gu).join('\r\n ');
export function toICS(items) {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//tokyo-trip//ZH', 'CALSCALE:GREGORIAN'];
  for (const i of items) {
    out.push('BEGIN:VEVENT', `UID:${i.id}@tokyo-trip`, `DTSTAMP:${stamp}`);
    if (i.time) {
      const s = icsTime(i.day, i.time, i.tz), e = i.endTime && icsTime(i.day, i.endTime, i.endTz);
      out.push('DTSTART:' + s);
      if (e && e > s) out.push('DTEND:' + e);
    } else out.push('DTSTART;VALUE=DATE:' + i.day.replaceAll('-', ''));
    out.push('SUMMARY:' + esc((i.pending ? '【待定】' : '') + i.title));
    if (i.place) out.push('LOCATION:' + esc(i.place));
    if (i.note) out.push('DESCRIPTION:' + esc(i.note));
    out.push('END:VEVENT');
  }
  return [...out, 'END:VCALENDAR', ''].map(l => l && fold(l)).join('\r\n');
}

// 用真正的時刻比較，所以手機時區不同、航班跨時區都不會算錯。
export function instant(day, time, tz) {
  const [y, m, d] = day.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h - OFFSET[tz || 'JP'], mi);
}
// 現在：已開始、還沒結束的最後一筆（沒填結束時間就算 3 小時）。接下來：第一筆還沒開始的。
export function nowNext(items, now) {
  const list = items.filter(x => x.day && x.time).map(x => {
    const start = instant(x.day, x.time, x.tz);
    let end = x.endTime ? instant(x.day, x.endTime, x.endTz) : start + 108e5;
    if (end <= start) end += 864e5;
    return { x, start, end };
  }).sort((a, b) => a.start - b.start);
  return { current: list.filter(o => o.start <= now && now < o.end).pop() || null, next: list.find(o => o.start > now) || null };
}
export function until(ms) {
  const m = Math.max(1, Math.round(ms / 6e4)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d} 天${h % 24 ? ` ${h % 24} 小時` : ''}後` : h ? `${h} 小時${m % 60 ? ` ${m % 60} 分` : ''}後` : `${m} 分鐘後`;
}
