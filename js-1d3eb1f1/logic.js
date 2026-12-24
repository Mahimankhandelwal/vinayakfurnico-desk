// Pure rules of the rental desk: dates, stock arithmetic, cleaning of stored data, wording.
// Nothing here touches the page or the database, so it can be tested on its own.

export const CATS = [
  { id: 'chair', label: 'Chairs' },
  { id: 'sofa', label: 'Sofas' },
  { id: 'table', label: 'Tables' },
];
export const EVENT_TYPES = ['Wedding', 'Corporate event', 'Private party', 'Exhibition', 'Social gathering', 'Other'];
export const STATUSES = ['booked', 'delivered', 'returned', 'cancelled'];
export const MAX_DAYS = 90;

// ---- dates: a day is a local calendar date written "YYYY-MM-DD", so plain string comparison orders them
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const today = () => ymd(new Date());
export function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof s === 'string' ? s : '');
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
}
export function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
// both ends counted: 14 to 16 is three days
export const daysInRange = (from, to) => Math.round((parseYmd(to) - parseYmd(from)) / 86400000) + 1;
export const monthOf = (s) => s.slice(0, 7);
export function addMonths(ym, n) {
  const d = new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}
export const monthStart = (ym) => ym + '-01';
export const monthEnd = (ym) => ymd(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0));
// weeks of a month, Monday first; cells outside the month are null
export function monthGrid(ym) {
  const first = parseYmd(monthStart(ym));
  const lead = (first.getDay() + 6) % 7;
  const last = +monthEnd(ym).slice(8);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= last; d++) cells.push(ym + '-' + pad(d));
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// ---- wording
const fDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const fDayYear = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const fLong = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fMonth = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });
const fNum = new Intl.NumberFormat('en-IN');
export const dayText = (s) => fDayYear.format(parseYmd(s));
export const shortDay = (s) => fDay.format(parseYmd(s));
export const longDay = (s) => fLong.format(parseYmd(s));
export const monthTitle = (ym) => fMonth.format(parseYmd(monthStart(ym)));
export function rangeText(from, to) {
  const a = parseYmd(from), b = parseYmd(to);
  if (from === to) return fDayYear.format(a);
  if (a.getFullYear() !== b.getFullYear()) return fDayYear.format(a) + ' to ' + fDayYear.format(b);
  if (a.getMonth() !== b.getMonth()) return fDay.format(a) + ' to ' + fDayYear.format(b);
  return a.getDate() + ' to ' + fDayYear.format(b);
}
export const num = (n) => fNum.format(n);
export const money = (n) => '\u20B9' + fNum.format(n);
export const dayCount = (n) => (n === 1 ? '1 day' : n + ' days');
export const bookingNo = (n) => (n ? 'VF-' + String(n).padStart(4, '0') : 'Booking');
export const unitWord = (unit, n) => (unit === 'sets' ? (n === 1 ? 'set' : 'sets') : n === 1 ? 'piece' : 'pieces');
export const plural = (n, one, many) => num(n) + ' ' + (n === 1 ? one : many);

// ---- stored data is shared and editable by others, so every document is cleaned before use
const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const manyLines = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').replace(/\r?\n/g, '\n').trim().slice(0, max) : '');
const whole = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);

export function cleanItem(id, d) {
  if (!d || typeof d !== 'object') return null;
  const name = oneLine(d.name, 80);
  if (!name) return null;
  return {
    id,
    name,
    cat: CATS.some((c) => c.id === d.cat) ? d.cat : 'chair',
    qty: whole(d.qty),
    unit: d.unit === 'sets' ? 'sets' : 'pcs',
    note: oneLine(d.note, 120),
    img: typeof d.img === 'string' && /^img\/[a-z0-9-]+\.jpg$/.test(d.img) ? d.img : '',
    pic: isPicMark(d.pic) ? d.pic : '', // set when a photo was uploaded for this piece; the photo itself is in public/pic-<id>
    sort: typeof d.sort === 'number' && Number.isFinite(d.sort) ? d.sort : 9999,
    active: d.active !== false,
  };
}
export function sortItems(list) {
  const order = new Map(CATS.map((c, i) => [c.id, i]));
  return list.slice().sort((a, b) => order.get(a.cat) - order.get(b.cat) || a.sort - b.sort || a.name.localeCompare(b.name));
}
export function cleanBooking(id, d) {
  if (!d || typeof d !== 'object') return null;
  if (!parseYmd(d.from) || !parseYmd(d.to) || d.to < d.from) return null;
  const lines = [];
  if (Array.isArray(d.lines)) {
    for (const l of d.lines) {
      if (!l || typeof l.id !== 'string' || !l.id || whole(l.qty) < 1) continue;
      lines.push({ id: l.id.slice(0, 80), name: oneLine(l.name, 80) || l.id.slice(0, 80), qty: whole(l.qty) });
    }
  }
  return {
    id,
    no: Number.isInteger(d.no) && d.no > 0 ? d.no : 0,
    name: oneLine(d.name, 80),
    phone: oneLine(d.phone, 24),
    eventType: oneLine(d.eventType, 40),
    venue: oneLine(d.venue, 120),
    notes: manyLines(d.notes, 600),
    from: d.from,
    to: d.to,
    lines,
    amount: whole(d.amount),
    advance: whole(d.advance),
    status: STATUSES.includes(d.status) ? d.status : 'booked',
    source: d.source === 'web' ? 'web' : 'desk',
    requestRef: oneLine(d.requestRef, 12),
    createdAt: oneLine(d.createdAt, 32),
    updatedAt: oneLine(d.updatedAt, 32),
  };
}

// ---- stock arithmetic
export const isActive = (b) => b.status !== 'cancelled';
export const overlaps = (b, from, to) => b.from <= to && b.to >= from;

// For every item, how many are out on each day of from..to. A booking holds its pieces on every
// day from its first date to its last, both included. excludeId leaves one booking out (the one being edited).
export function usageByDay(bookings, from, to, excludeId) {
  const out = new Map();
  for (const b of bookings) {
    if (!isActive(b) || b.id === excludeId || !overlaps(b, from, to)) continue;
    const a = b.from > from ? b.from : from, z = b.to < to ? b.to : to;
    for (const ln of b.lines) {
      let days = out.get(ln.id);
      if (!days) out.set(ln.id, (days = new Map()));
      for (let d = a; d <= z; d = addDays(d, 1)) days.set(d, (days.get(d) || 0) + ln.qty);
    }
  }
  return out;
}
// The busiest single day in the range decides what is free across the whole range.
export function peakUsage(bookings, from, to, excludeId) {
  const out = new Map();
  for (const [id, days] of usageByDay(bookings, from, to, excludeId)) {
    let peak = 0, day = '';
    for (const [d, q] of days) if (q > peak || (q === peak && d < day)) { peak = q; day = d; }
    out.set(id, { peak, day });
  }
  return out;
}
// One row per item: total owned, most booked on any day of the range, and what is left.
export function availability(items, bookings, from, to, excludeId) {
  const peaks = peakUsage(bookings, from, to, excludeId);
  const out = new Map();
  for (const it of items) {
    const p = peaks.get(it.id) || { peak: 0, day: '' };
    out.set(it.id, { total: it.qty, booked: p.peak, free: it.qty - p.peak, day: p.day });
  }
  return out;
}
// Lines that ask for more than is free. An empty list means the order fits.
export function shortfalls(items, bookings, from, to, lines, excludeId) {
  const av = availability(items, bookings, from, to, excludeId);
  const out = [];
  for (const ln of lines) {
    const a = av.get(ln.id);
    const free = a ? Math.max(0, a.free) : 0;
    if (ln.qty > free) out.push({ id: ln.id, name: ln.name, wanted: ln.qty, free, day: a ? a.day : '' });
  }
  return out;
}
// Per day of a month: how many bookings are running and whether any piece is fully out.
export function monthLoad(items, bookings, ym) {
  const from = monthStart(ym), to = monthEnd(ym);
  const total = new Map(items.map((i) => [i.id, i.qty]));
  const days = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { bookings: 0, full: false });
  for (const b of bookings) {
    if (!isActive(b) || !overlaps(b, from, to)) continue;
    const a = b.from > from ? b.from : from, z = b.to < to ? b.to : to;
    for (let d = a; d <= z; d = addDays(d, 1)) days.get(d).bookings++;
  }
  for (const [id, perDay] of usageByDay(bookings, from, to)) {
    const cap = total.get(id);
    if (cap === undefined) continue;
    for (const [d, q] of perDay) if (q >= cap) days.get(d).full = true;
  }
  return days;
}

// ---- how a booking reads today
export function stage(b, now) {
  if (b.status === 'cancelled') return { key: 'cancelled', label: 'Cancelled', tone: 'muted' };
  if (b.status === 'returned') return { key: 'returned', label: 'Returned', tone: 'ok' };
  if (b.status === 'delivered') return b.to < now ? { key: 'overdue', label: 'Return overdue', tone: 'full' } : { key: 'delivered', label: 'Delivered', tone: 'out' };
  return b.from <= now ? { key: 'due', label: 'Due out', tone: 'warn' } : { key: 'booked', label: 'Booked', tone: 'plain' };
}
export function bucket(b, now) {
  if (b.status === 'cancelled') return 'cancelled';
  if (b.to < now) return 'past';
  return b.from > now ? 'upcoming' : 'now';
}
export const pieces = (b) => b.lines.reduce((s, l) => s + l.qty, 0);
export function linesSummary(b, max = 2) {
  const head = b.lines.slice(0, max).map((l) => l.name + ' ' + num(l.qty)).join(', ');
  const rest = b.lines.length - max;
  return rest > 0 ? head + ' and ' + rest + ' more' : head;
}
export function matches(b, q) {
  if (!q) return true;
  const hay = [bookingNo(b.no), b.name, b.phone, b.venue, b.eventType, b.lines.map((l) => l.name).join(' ')].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

// ---- the entry form
export const digits = (s) => String(s || '').replace(/\D+/g, '');
export function parseQty(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  return /^\d{1,5}$/.test(s) ? parseInt(s, 10) : NaN;
}
export function parseMoney(v) {
  const s = String(v == null ? '' : v).replace(/[\s,\u20B9]/g, '');
  if (!s) return 0;
  return /^\d{1,9}$/.test(s) ? parseInt(s, 10) : NaN;
}
export function checkDates(from, to) {
  if (!parseYmd(from) || !parseYmd(to)) return 'Pick the first and last date.';
  if (to < from) return 'The last date is before the first date.';
  if (daysInRange(from, to) > MAX_DAYS) return 'Keep one booking to ' + MAX_DAYS + ' days or less.';
  return '';
}
// Field errors for the customer part of a booking; an empty object means it can be saved.
export function checkCustomer(d) {
  const e = {};
  if (!oneLine(d.name, 80)) e.name = 'Write the customer\u2019s name.';
  const ph = digits(d.phone);
  if (!ph) e.phone = 'Write the customer\u2019s phone number.';
  else if (ph.length < 10 || ph.length > 13) e.phone = 'That number looks incomplete. A mobile number has 10 digits.';
  if (Number.isNaN(parseMoney(d.amount))) e.amount = 'Write the rent in rupees, digits only.';
  if (Number.isNaN(parseMoney(d.advance))) e.advance = 'Write the advance in rupees, digits only.';
  return e;
}
export function draftLines(qty, items) {
  const out = [];
  for (const it of items) {
    const n = parseQty(qty[it.id]);
    if (n > 0) out.push({ id: it.id, name: it.name, qty: n });
  }
  return out;
}
// The document that gets stored for a booking.
export function bookingDoc(d, lines) {
  return {
    name: oneLine(d.name, 80),
    phone: oneLine(d.phone, 24),
    eventType: EVENT_TYPES.includes(d.eventType) ? d.eventType : '',
    venue: oneLine(d.venue, 120),
    notes: manyLines(d.notes, 600),
    from: d.from,
    to: d.to,
    lines: lines.map((l) => ({ id: l.id, name: l.name, qty: l.qty })),
    amount: parseMoney(d.amount) || 0,
    advance: parseMoney(d.advance) || 0,
  };
}

// ---- text a booking can be copied or downloaded as
export function bookingText(b) {
  const days = daysInRange(b.from, b.to);
  const rows = ['Vinayak Furnico', 'Booking ' + bookingNo(b.no), b.name + (b.phone ? ', ' + b.phone : ''), rangeText(b.from, b.to) + ' (' + dayCount(days) + ')'];
  if (b.eventType) rows.push('Event: ' + b.eventType);
  if (b.venue) rows.push('Venue: ' + b.venue);
  rows.push('');
  for (const l of b.lines) rows.push(l.name + ': ' + num(l.qty));
  if (b.amount || b.advance) {
    rows.push('');
    if (b.amount) rows.push('Rent: ' + money(b.amount));
    if (b.advance) rows.push('Advance received: ' + money(b.advance));
    if (b.amount && b.advance) rows.push('Balance: ' + money(Math.max(0, b.amount - b.advance)));
  }
  if (b.notes) rows.push('', 'Notes: ' + b.notes);
  return rows.join('\n');
}
const csvCell = (v) => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // a spreadsheet must never read a cell as a formula
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export function toCsv(bookings) {
  const head = ['Booking', 'Status', 'Customer', 'Phone', 'Event', 'Venue', 'From', 'To', 'Days', 'Furniture', 'Pieces', 'Rent', 'Advance', 'Balance', 'Notes', 'Entered'];
  const rows = bookings.map((b) => [
    bookingNo(b.no), b.status, b.name, b.phone, b.eventType, b.venue, b.from, b.to, daysInRange(b.from, b.to),
    b.lines.map((l) => l.name + ' x ' + l.qty).join('; '), pieces(b), b.amount || '', b.advance || '',
    b.amount ? Math.max(0, b.amount - b.advance) : '', b.notes, b.createdAt.slice(0, 10),
  ]);
  return '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export function slug(name) {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item';
}

// ---- the stock ledger: one small public document that says how many of each piece are owned and which
// pieces are held on which days. The website reads it to show what is free; every save at the desk checks
// against it and rewrites it in the same step, so two people can never book the same pieces.
export const LEDGER = 'public/stock';
export const HOLD_DAYS_BACK = 2; // holds that ended longer ago than this are dropped from the ledger
export const ledgerFloor = () => addDays(today(), -HOLD_DAYS_BACK);
export function decodeLedger(d) {
  const items = new Map(), holds = new Map();
  if (!d || typeof d !== 'object') return { items, holds };
  let a = null, b = null;
  try { a = JSON.parse(d.items); } catch { a = null; }
  try { b = JSON.parse(d.holds); } catch { b = null; }
  if (a && typeof a === 'object' && !Array.isArray(a)) {
    for (const [id, q] of Object.entries(a)) if (id && typeof q === 'number' && Number.isFinite(q)) items.set(id, whole(q));
  }
  if (Array.isArray(b)) {
    for (const row of b) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0] || !parseYmd(row[1]) || !parseYmd(row[2]) || row[2] < row[1]) continue;
      if (!row[3] || typeof row[3] !== 'object' || Array.isArray(row[3])) continue;
      const lines = {};
      for (const [id, q] of Object.entries(row[3])) if (id && whole(q) > 0) lines[id] = whole(q);
      if (Object.keys(lines).length) holds.set(row[0], { from: row[1], to: row[2], lines });
    }
  }
  return { items, holds };
}
// The two lists go in as text: a document may carry only so many separately indexed values, and text counts as one.
export function encodeLedger(led) {
  const items = {};
  for (const id of Array.from(led.items.keys()).sort()) items[id] = led.items.get(id);
  const holds = Array.from(led.holds.entries())
    .sort((x, y) => x[1].from.localeCompare(y[1].from) || x[0].localeCompare(y[0]))
    .map(([id, h]) => [id, h.from, h.to, h.lines]);
  return { v: 1, items: JSON.stringify(items), holds: JSON.stringify(holds) };
}
export function holdOf(b) {
  const lines = {};
  for (const l of b.lines) if (l.qty > 0) lines[l.id] = (lines[l.id] || 0) + l.qty;
  return { from: b.from, to: b.to, lines };
}
export function pruneLedger(led, floor) {
  for (const [id, h] of led.holds) if (h.to < floor) led.holds.delete(id);
  return led;
}
const ledgerItems = (led) => Array.from(led.items, ([id, qty]) => ({ id, qty }));
const ledgerBookings = (led) => Array.from(led.holds, ([id, h]) => ({ id, status: 'booked', from: h.from, to: h.to, lines: Object.entries(h.lines).map(([i, q]) => ({ id: i, name: i, qty: q })) }));
// Lines that ask for more than the ledger has free on those days. Names come from the lines themselves.
export function ledgerShortfalls(led, from, to, lines, excludeId) {
  return shortfalls(ledgerItems(led), ledgerBookings(led), from, to, lines, excludeId);
}
// ---- what the website needs to show a piece: uploaded photos, and the list of pieces on offer
// A photo is kept as a small picture in text form, in a document of its own that anyone may read (public/pic-<id>).
// The piece carries a short mark that changes with every new photo, so the website knows when to fetch it again.
export const PHOTO_MAX_CHARS = 300000;
export const picPath = (id) => 'public/pic-' + id;
export const isPicMark = (v) => typeof v === 'string' && /^[a-z0-9]{4,16}$/.test(v);
export const newPicMark = () => Date.now().toString(36);
export const isPhotoData = (v) => typeof v === 'string' && v.length <= PHOTO_MAX_CHARS && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(v);
// The catalogue is the list the website builds its pages from for anything it was not printed with: one entry
// per piece on offer, as [name, kind, unit, note, place in the list, photo mark]. No counts and no bookings.
export const CATALOG = 'public/catalog';
export const CATALOG_V = 1;
export const catalogEntry = (it) => [it.name, it.cat, it.unit, it.note, it.sort, it.pic];
export function decodeCatalog(d) {
  const out = new Map();
  if (!d || typeof d !== 'object') return out;
  let a = null;
  try { a = JSON.parse(d.items); } catch { a = null; }
  if (a && typeof a === 'object' && !Array.isArray(a)) for (const [id, e] of Object.entries(a)) if (id && Array.isArray(e)) out.set(id, e);
  return out;
}
export function encodeCatalog(cat) {
  const items = {};
  for (const id of Array.from(cat.keys()).sort()) items[id] = cat.get(id);
  return { v: CATALOG_V, items: JSON.stringify(items) };
}
export function catalogFrom(items) {
  const cat = new Map();
  for (const it of items) if (it.active) cat.set(it.id, catalogEntry(it));
  return cat;
}
// True when the catalogue no longer says what the furniture list says. have is { v, map } as stored, or null when it
// has never been written. A catalogue written by a newer version of the desk is left alone.
export function catalogDrift(have, items) {
  if (have && have.v > CATALOG_V) return false;
  return encodeCatalog(catalogFrom(items)).items !== encodeCatalog(have ? have.map : new Map()).items;
}
// What the ledger should say, worked out from the furniture list and the bookings themselves.
export function ledgerFrom(items, bookings, floor) {
  const led = { items: new Map(), holds: new Map() };
  for (const it of items) if (it.active) led.items.set(it.id, it.qty);
  for (const b of bookings) if (isActive(b) && b.to >= floor && b.lines.length) led.holds.set(b.id, holdOf(b));
  return led;
}
// True when the ledger and the bookings disagree about anything from the floor day on.
export function ledgerDrift(led, items, bookings, floor) {
  const want = encodeLedger(ledgerFrom(items, bookings, floor));
  const have = encodeLedger(pruneLedger({ items: new Map(led.items), holds: new Map(led.holds) }, floor));
  return want.items !== have.items || want.holds !== have.holds;
}

// ---- requests sent from the website. Anyone can send one, so nothing in it is trusted as it stands.
export const refOf = (id) => 'R-' + String(id || '').slice(0, 6).toUpperCase();
export function cleanRequest(id, d, when) {
  if (!d || typeof d !== 'object') return null;
  if (!parseYmd(d.from) || !parseYmd(d.to) || d.to < d.from) return null;
  let rows = null;
  try { rows = JSON.parse(d.items); } catch { rows = null; }
  if (!Array.isArray(rows)) return null;
  const lines = [], seen = new Set();
  for (const r of rows.slice(0, 80)) {
    if (!Array.isArray(r) || typeof r[0] !== 'string' || !r[0] || seen.has(r[0])) continue;
    const q = whole(r[1]);
    if (q < 1 || q > 99999) continue;
    seen.add(r[0]);
    lines.push({ id: r[0].slice(0, 80), qty: q });
  }
  if (!lines.length) return null;
  return {
    id,
    ref: refOf(id),
    chain: oneLine(d.chain, 40) || id,
    seq: Number.isInteger(d.seq) && d.seq > 0 ? d.seq : 1,
    name: oneLine(d.name, 80),
    phone: oneLine(d.phone, 24),
    eventType: oneLine(d.event, 40),
    venue: oneLine(d.venue, 120),
    notes: manyLines(d.notes, 600),
    from: d.from,
    to: d.to,
    lines,
    at: when instanceof Date && !Number.isNaN(+when) ? when.toISOString() : '',
  };
}
// The newest version of each request; earlier versions the visitor sent before changing it ride along as ids.
export function latestRequests(list) {
  const groups = new Map();
  for (const r of list) {
    const g = groups.get(r.chain);
    if (!g) groups.set(r.chain, { top: r, ids: [r.id] });
    else { g.ids.push(r.id); if (r.seq > g.top.seq || (r.seq === g.top.seq && r.at > g.top.at)) g.top = r; }
  }
  return Array.from(groups.values(), (g) => ({ ...g.top, ids: g.ids })).sort((a, b) => (b.at || '').localeCompare(a.at || '') || a.id.localeCompare(b.id));
}
const fStamp = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const stampText = (iso) => { const d = new Date(iso); return iso && !Number.isNaN(+d) ? fStamp.format(d) : ''; };

// ---- the team list
export const emailKey = (s) => String(s || '').trim().toLowerCase();
export const looksLikeEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 120;
export function cleanMember(id, d) {
  if (!d || typeof d !== 'object' || !looksLikeEmail(id)) return null;
  return { email: id, role: d.role === 'owner' ? 'owner' : 'editor', name: oneLine(d.name, 80), addedAt: oneLine(d.addedAt, 32) };
}
