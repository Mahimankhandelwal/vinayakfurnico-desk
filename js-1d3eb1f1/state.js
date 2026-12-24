// What the page knows right now. Views read it, change it and ask for a redraw through bus.render().
import { today, addDays, monthOf, parseYmd, CATS } from './logic.js';

export const LIVE_DAYS = 45; // bookings that ended up to this many days ago stay in the live set
export const liveCutoff = () => addDays(today(), -LIVE_DAYS);

export function emptyDraft() {
  const t = addDays(today(), 1);
  return { from: t, to: t, qty: {}, name: '', phone: '', eventType: '', venue: '', notes: '', amount: '', advance: '', editId: '', editNo: 0, requestIds: [], requestRef: '' };
}
export const state = {
  view: 'book',
  conn: 'connecting', // connecting | ready | none (no database settings) | lost
  auth: 'unknown', // unknown | out | checking | in | noaccess | error
  user: null, // { email, name } of the signed-in Google account
  role: '', // owner | editor, once signed in
  slow: false, // ten seconds passed without confirmed data
  cached: false, // what is on screen is a copy saved earlier, not yet confirmed
  denied: false, // a save was refused, so this login cannot write
  requests: [], // website requests waiting for an answer, newest version of each
  requestsReady: false,
  team: [],
  ledger: undefined, // the stock figures the website reads; null when they have never been written
  drift: false, // the ledger and the bookings disagree
  catalog: undefined, // what the website has been told about the pieces; null when that has never been written
  catDrift: false, // the catalogue and the furniture list disagree, and the desk could not put that right by itself
  itemsReady: false,
  bookingsReady: false,
  items: [],
  live: new Map(),
  older: new Map(),
  olderFrom: '',
  monthsLoaded: new Set(),
  draft: emptyDraft(),
  undo: null, // the draft as it was before Start over
  saved: null, // the booking just saved, shown as the confirmation
  saving: false,
  touched: {},
  ui: {
    cat: 'all', q: '', step: 1, openPhoto: '', rowNote: {},
    bkFilter: 'upcoming', bkQuery: '', bkOpen: '', bkAsk: '', bkBusy: '', bkNote: {},
    calMonth: monthOf(today()), calDay: today(),
    stockDate: today(), stockCat: 'all', editItem: '',
    rqOpen: '', rqAsk: '', rqBusy: '', rqNote: {},
  },
};
export const bus = { render() {}, go() {} };
const KEY = 'vf-rental-desk-draft-1'; // the half-filled booking, kept on this device
let saveTimer = 0;
// Nothing from one account may stay on screen for the next.
export function forget() {
  state.itemsReady = false; state.bookingsReady = false; state.requestsReady = false;
  state.items = []; state.live = new Map(); state.older = new Map(); state.olderFrom = ''; state.monthsLoaded = new Set();
  state.requests = []; state.team = []; state.ledger = undefined; state.drift = false; state.catalog = undefined; state.catDrift = false;
  state.denied = false; state.saved = null; state.slow = false; state.cached = false;
  state.ui.bkOpen = ''; state.ui.bkAsk = ''; state.ui.rqOpen = ''; state.ui.rqAsk = ''; state.ui.editItem = '';
}

// When the desk closes (sign-out, another account, taken off the team list) the half-filled booking and every
// note or search on the page go too, so the next person at this device starts from a clean page.
export function forgetAll() {
  forget();
  clearTimeout(saveTimer);
  state.draft = emptyDraft(); state.undo = null; state.saving = false; state.touched = {};
  const u = state.ui;
  u.cat = 'all'; u.q = ''; u.step = 1; u.openPhoto = ''; u.rowNote = {};
  u.bkFilter = 'upcoming'; u.bkQuery = ''; u.bkBusy = ''; u.bkNote = {};
  u.calMonth = monthOf(today()); u.calDay = today(); u.stockDate = today(); u.stockCat = 'all';
  u.rqBusy = ''; u.rqNote = {};
  try { localStorage.removeItem(KEY); } catch { /* storage is a convenience only */ }
}

// nothing can be seen or saved until the shared data is connected
export const offline = () => state.conn === 'none' || state.conn === 'lost';
// the desk is for the team: everything needs a signed-in account that is on the team list
export const canSee = () => state.conn === 'ready' && state.auth === 'in';
export const canSave = () => canSee() && !state.denied;
export const canAdmin = () => canSee() && state.role === 'owner' && !state.denied;
export const activeItems = () => state.items.filter((i) => i.active);
export const itemById = (id) => state.items.find((i) => i.id === id);
export function allBookings() {
  const out = Array.from(state.live.values());
  for (const [id, b] of state.older) if (!state.live.has(id)) out.push(b);
  return out;
}
export const maxNo = () => allBookings().reduce((m, b) => Math.max(m, b.no), 0);

// ---- what survives a reload of the page or a new version of it
const VIEWS = ['book', 'requests', 'bookings', 'calendar', 'stock', 'team'];
export const isView = (v) => VIEWS.includes(v);
function readDraft(d) {
  const out = emptyDraft();
  if (!d || typeof d !== 'object') return out;
  if (parseYmd(d.from) && parseYmd(d.to)) { out.from = d.from; out.to = d.to; }
  if (d.qty && typeof d.qty === 'object') for (const [k, v] of Object.entries(d.qty)) if (Number.isInteger(v) && v > 0 && v < 100000) out.qty[k] = v;
  for (const k of ['name', 'phone', 'eventType', 'venue', 'notes', 'amount', 'advance', 'editId', 'requestRef']) if (typeof d[k] === 'string') out[k] = d[k].slice(0, 600);
  if (Number.isInteger(d.editNo)) out.editNo = d.editNo;
  if (Array.isArray(d.requestIds)) out.requestIds = d.requestIds.filter((x) => typeof x === 'string' && x.length <= 40).slice(0, 20);
  return out;
}
export const draftHasContent = (d) => Object.keys(d.qty).length > 0 || !!(d.name || d.phone || d.venue || d.notes || d.amount || d.advance || d.editId || d.requestIds.length);
export function snapshot() {
  const u = state.ui;
  return { view: state.view, draft: state.draft, ui: { cat: u.cat, q: u.q, step: u.step, bkFilter: u.bkFilter, bkQuery: u.bkQuery, calMonth: u.calMonth, calDay: u.calDay, stockDate: u.stockDate, stockCat: u.stockCat } };
}
export function restore(data) {
  let d = data && typeof data === 'object' ? data : null;
  if (!d || !d.draft) {
    try { const raw = localStorage.getItem(KEY); if (raw) d = { ...(d || {}), draft: JSON.parse(raw) }; } catch { /* no saved draft */ }
  }
  if (!d) return;
  if (d.draft) state.draft = readDraft(d.draft);
  if (isView(d.view)) state.view = d.view;
  const u = d.ui;
  if (u && typeof u === 'object') {
    const cats = ['all', ...CATS.map((c) => c.id)];
    if (cats.includes(u.cat)) state.ui.cat = u.cat;
    if (cats.includes(u.stockCat)) state.ui.stockCat = u.stockCat;
    if (typeof u.q === 'string') state.ui.q = u.q.slice(0, 60);
    if (typeof u.bkQuery === 'string') state.ui.bkQuery = u.bkQuery.slice(0, 60);
    if (['upcoming', 'now', 'past', 'cancelled', 'all'].includes(u.bkFilter)) state.ui.bkFilter = u.bkFilter;
    if (u.step === 2 && draftHasContent(state.draft)) state.ui.step = 2;
    if (typeof u.calMonth === 'string' && parseYmd(u.calMonth + '-01')) state.ui.calMonth = u.calMonth;
    if (parseYmd(u.calDay)) state.ui.calDay = u.calDay;
    if (parseYmd(u.stockDate)) state.ui.stockDate = u.stockDate;
  }
}
export function keepDraft() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      if (draftHasContent(state.draft)) localStorage.setItem(KEY, JSON.stringify(state.draft));
      else localStorage.removeItem(KEY);
    } catch { /* storage is a convenience only */ }
  }, 400);
}
