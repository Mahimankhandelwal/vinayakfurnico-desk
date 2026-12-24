// Everything that reads or saves shared data lives here, on top of the port (Firebase in the real desk).
// Collections: items (the furniture and how many are owned), bookings, requests (sent from the website),
// team (who may open the desk), meta (the next booking number) and public/stock, the ledger the website reads.
import * as port from './port.js';
import {
  cleanItem, cleanBooking, cleanRequest, cleanMember, sortItems, LEDGER, decodeLedger, encodeLedger, holdOf, pruneLedger,
  ledgerShortfalls, ledgerFrom, ledgerFloor, emailKey, addDays, MAX_DAYS,
  CATALOG, CATALOG_V, decodeCatalog, encodeCatalog, catalogEntry, catalogFrom, picPath, newPicMark, isPhotoData,
} from './logic.js';

export const env = { user: null, role: '', configured: false };
const stamp = () => new Date().toISOString();
const who = () => (env.user ? emailKey(env.user.email) : '');

// True when this copy of the desk has been given its database settings.
export function connect() {
  env.configured = port.init(window.VF_BACKEND);
  return env.configured;
}

// ---- sign-in. cb gets { state: 'out' }, { state: 'checking', user }, { state: 'in', user, role },
// { state: 'noaccess', user } or { state: 'error', user }.
export function watchAuth(cb) {
  let turn = 0;
  return port.onAuth(async (user) => {
    const mine = ++turn;
    env.user = user; env.role = '';
    if (!user) { cb({ state: 'out' }); return; }
    cb({ state: 'checking', user });
    let role = '';
    try { role = await findRole(user); } catch { if (mine === turn) cb({ state: 'error', user }); return; }
    if (mine !== turn) return;
    env.role = role;
    cb(role ? { state: 'in', user, role } : { state: 'noaccess', user });
  });
}
async function findRole(user) {
  const key = emailKey(user.email);
  let snap;
  try { snap = await port.getDoc('team/' + key); } catch (e) { if (e && e.code === 'permission-denied') return ''; throw e; }
  if (snap.exists) return snap.data && snap.data.role === 'owner' ? 'owner' : 'editor';
  // The team list could be read, yet this account is not on it. Only the owner named in the access rules can do that,
  // so their own entry is written now and the list shows them from here on.
  try {
    await port.transaction(async (tx) => {
      const cur = await tx.get('team/' + key);
      if (!cur.exists) tx.set('team/' + key, { role: 'owner', name: user.name || '', addedAt: stamp(), addedBy: key });
    });
    return 'owner';
  } catch (e) { if (e && e.code === 'permission-denied') return ''; throw e; }
}
export const signIn = () => port.signIn();
export const signOut = () => port.signOut();

// ---- live lists
const clean = (docs, fn) => docs.map((d) => fn(d.id, d.data)).filter(Boolean);
export function watchItems(next, fail) {
  return port.watchQuery({ col: 'items' }, (docs, meta) => next(sortItems(clean(docs, cleanItem)), meta), fail);
}
// Live bookings are the ones that end on or after the cutoff day; older ones are fetched when asked for.
export function watchBookings(cutoff, next, fail) {
  return port.watchQuery({ col: 'bookings', where: [['to', '>=', cutoff]], limit: 2000 }, (docs, meta) => next(clean(docs, cleanBooking), meta), fail);
}
// Requests from the website that nobody has dealt with yet.
export function watchRequests(next, fail) {
  return port.watchQuery({ col: 'requests', where: [['status', '==', 'new']], limit: 300 },
    (docs, meta) => next(docs.map((d) => cleanRequest(d.id, d.data, port.toDate(d.data && d.data.createdAt))).filter(Boolean), meta), fail);
}
export function watchTeam(next, fail) {
  return port.watchQuery({ col: 'team', limit: 200 }, (docs) => next(clean(docs, cleanMember).sort((a, b) => (a.role === b.role ? a.email.localeCompare(b.email) : a.role === 'owner' ? -1 : 1))), fail);
}
// The ledger as the website sees it; null until the furniture list has been loaded once.
export function watchLedger(next, fail) {
  return port.watchDoc(LEDGER, (snap) => next(snap.exists ? decodeLedger(snap.data) : null), fail);
}
// What the website has been told about the pieces: { v, map }, null when that has never been written, and
// undefined while the only answer is a copy kept on this device.
const catVersion = (d) => (d && Number.isInteger(d.v) && d.v > 0 ? d.v : 1);
export function watchCatalog(next, fail) {
  return port.watchDoc(CATALOG, (snap) => next(snap.fromCache ? undefined : snap.exists ? { v: catVersion(snap.data), map: decodeCatalog(snap.data) } : null), fail);
}
// Older bookings, by the day they ended.
export async function fetchEndedBetween(from, to) {
  const r = await port.runQuery({ col: 'bookings', where: [['to', '>=', from], ['to', '<=', to]], limit: 2000 });
  return clean(r.docs, cleanBooking);
}
// Every booking that touches a stretch of days, for a past month on the calendar. A booking that touches these
// days ends on or after the first of them and, at 90 days a booking, not long after the last.
export async function fetchOverlapping(from, to) {
  const r = await port.runQuery({ col: 'bookings', where: [['to', '>=', from], ['to', '<=', addDays(to, MAX_DAYS)]], limit: 2000 });
  return clean(r.docs, cleanBooking).filter((b) => b.from <= to);
}

// ---- writing. Each change is one transaction: it reads the ledger, checks the stock against it, and writes the
// booking and the ledger together. If someone else saved in between, the whole step runs again on the new figures.
function fault(e) {
  const code = e && e.code;
  if (code === 'short' || code === 'gone' || code === 'changed' || code === 'setup' || code === 'photo') return e;
  if (code === 'permission-denied' || code === 'unauthenticated') return { code: 'denied' };
  if (code === 'resource-exhausted') return { code: 'quota' };
  if (code === 'aborted' || code === 'failed-precondition' || code === 'already-exists') return { code: 'busy' };
  if (code === 'not-found') return { code: 'gone' };
  return { code: 'offline' };
}
const emptyLedger = () => ({ items: new Map(), holds: new Map() });
async function readLedger(tx) {
  const s = await tx.get(LEDGER);
  if (!s.exists) throw { code: 'setup' };
  return decodeLedger(s.data);
}
function writeLedger(tx, led) {
  tx.set(LEDGER, { ...encodeLedger(pruneLedger(led, ledgerFloor())), at: port.serverTime() });
}

// Saves a new booking, or changes an existing one when id is given. doc comes from logic.bookingDoc.
// requestIds are website requests this booking answers; they are marked as booked in the same step.
// Throws {code:'short', short:[...]} when the stock is no longer there, and the codes named in faultText().
export async function saveBooking({ id, doc, knownMaxNo, requestIds, requestRef }) {
  try {
    return await port.transaction(async (tx) => {
      const led = await readLedger(tx);
      const cur = id ? await tx.get('bookings/' + id) : null;
      const counter = id ? null : await tx.get('meta/counter');
      const answered = [];
      for (const rid of requestIds || []) { const r = await tx.get('requests/' + rid); if (r.exists) answered.push(rid); }
      if (id && !cur.exists) throw { code: 'gone' };
      const short = ledgerShortfalls(led, doc.from, doc.to, doc.lines, id || undefined);
      if (short.length) throw { code: 'short', short };
      const now = stamp();
      let no = 0, bid = id;
      if (id) {
        const was = cleanBooking(id, cur.data);
        no = was ? was.no : 0;
        tx.update('bookings/' + id, { ...doc, updatedAt: now, updatedBy: who() });
        if (!was || was.status !== 'cancelled') led.holds.set(id, holdOf(doc));
      } else {
        const next = counter.exists && Number.isInteger(counter.data.next) && counter.data.next > 0 ? counter.data.next : 1;
        no = Math.max(next, (knownMaxNo || 0) + 1);
        bid = port.newId();
        tx.set('bookings/' + bid, {
          ...doc, no, status: 'booked', source: answered.length ? 'web' : 'desk', requestRef: answered.length ? requestRef || '' : '',
          createdAt: now, updatedAt: now, createdBy: who(),
        });
        tx.set('meta/counter', { next: no + 1 });
        led.holds.set(bid, holdOf(doc));
      }
      writeLedger(tx, led);
      for (const rid of answered) tx.update('requests/' + rid, { status: 'booked', bookingId: bid, bookingNo: no, handledAt: now, handledBy: who() });
      return { id: bid, no };
    });
  } catch (e) { throw fault(e); }
}
export async function setStatus(id, status) {
  try {
    await port.transaction(async (tx) => {
      const led = status === 'cancelled' ? await readLedger(tx) : null;
      const cur = await tx.get('bookings/' + id);
      if (!cur.exists) throw { code: 'gone' };
      const was = cleanBooking(id, cur.data);
      // a cancelled booking only comes back through restoreBooking, which checks the stock again
      if (was && was.status === 'cancelled' && status !== 'cancelled') throw { code: 'changed' };
      tx.update('bookings/' + id, { status, updatedAt: stamp(), updatedBy: who() });
      if (led) { led.holds.delete(id); writeLedger(tx, led); }
    });
  } catch (e) { throw fault(e); }
}
// Putting a cancelled booking back needs the stock to still be free.
export async function restoreBooking(b) {
  try {
    await port.transaction(async (tx) => {
      const led = await readLedger(tx);
      const cur = await tx.get('bookings/' + b.id);
      const now = cur.exists ? cleanBooking(b.id, cur.data) : null;
      if (!now) throw { code: 'gone' };
      const short = ledgerShortfalls(led, now.from, now.to, now.lines, b.id);
      if (short.length) throw { code: 'short', short };
      tx.update('bookings/' + b.id, { status: 'booked', updatedAt: stamp(), updatedBy: who() });
      led.holds.set(b.id, holdOf(now));
      writeLedger(tx, led);
    });
  } catch (e) { throw fault(e); }
}
export async function deleteBooking(id) {
  try {
    await port.transaction(async (tx) => {
      const led = await readLedger(tx);
      tx.delete('bookings/' + id);
      led.holds.delete(id);
      writeLedger(tx, led);
    });
  } catch (e) { throw fault(e); }
}
// The furniture list. The count the website shows comes from the ledger and the rest from the catalogue, so the
// piece, the ledger, the catalogue and a new photo are written together.
// photo: undefined leaves the photo as it is, null takes it away, { data, w, h } puts a new one in its place.
function writeCatalog(tx, cat) {
  tx.set(CATALOG, { ...encodeCatalog(cat), at: port.serverTime() });
}
export async function saveItem(id, fields, isNew, photo) {
  if (photo && !isPhotoData(photo.data)) throw fault({ code: 'photo' });
  try {
    return await port.transaction(async (tx) => {
      const s = await tx.get(LEDGER);
      const led = s.exists ? decodeLedger(s.data) : emptyLedger();
      const c = await tx.get(CATALOG);
      const cat = c.exists ? decodeCatalog(c.data) : new Map();
      const cur = await tx.get('items/' + id);
      if (isNew && cur.exists) throw { code: 'changed' };
      if (!isNew && !cur.exists) throw { code: 'gone' };
      const set = { ...fields };
      if (photo) set.pic = newPicMark(); else if (photo === null) set.pic = ''; else if (isNew) set.pic = '';
      if (isNew) tx.set('items/' + id, set); else tx.update('items/' + id, set);
      // anyone can read this document, so it holds the picture and nothing about who put it there
      if (photo) tx.set(picPath(id), { v: 1, data: photo.data, w: photo.w | 0, h: photo.h | 0, at: port.serverTime() });
      else if (photo === null && !isNew) tx.delete(picPath(id));
      const it = cleanItem(id, isNew ? set : { ...cur.data, ...set });
      if (it && it.active) { led.items.set(id, it.qty); cat.set(id, catalogEntry(it)); } else { led.items.delete(id); cat.delete(id); }
      writeLedger(tx, led);
      writeCatalog(tx, cat);
      return { pic: it ? it.pic : '' };
    });
  } catch (e) { throw fault(e); }
}
// The uploaded photo of a piece, as the text a picture can be shown from, or '' when there is none.
export async function loadPhoto(id) {
  let snap;
  try { snap = await port.getDoc(picPath(id)); } catch (e) { throw fault(e); }
  return snap.exists && snap.data && isPhotoData(snap.data.data) ? snap.data.data : '';
}
// First run: the catalogue goes in a dozen pieces at a time, so no single step is large.
export async function seedFurniture(list, onStep) {
  try {
    for (let i = 0; i < list.length; i += 12) {
      const part = list.slice(i, i + 12);
      await port.transaction(async (tx) => {
        const s = await tx.get(LEDGER);
        const led = s.exists ? decodeLedger(s.data) : emptyLedger();
        const c = await tx.get(CATALOG);
        const cat = c.exists ? decodeCatalog(c.data) : new Map();
        const counter = await tx.get('meta/counter');
        const there = [];
        for (const it of part) there.push((await tx.get('items/' + it.id)).exists);
        part.forEach((it, n) => {
          if (there[n]) return; // already there from an earlier, interrupted run
          const { id, ...fields } = it;
          tx.set('items/' + id, fields);
          const clean = cleanItem(id, fields);
          if (clean && clean.active) { led.items.set(id, clean.qty); cat.set(id, catalogEntry(clean)); }
        });
        if (!counter.exists) tx.set('meta/counter', { next: 1 });
        writeLedger(tx, led);
        writeCatalog(tx, cat);
      });
      if (onStep) onStep(Math.min(list.length, i + 12), list.length);
    }
  } catch (e) { throw fault(e); }
}
// Rebuilds the ledger from the furniture list and the bookings themselves, for the rare time the two disagree,
// and the website's catalogue from the furniture list.
export async function recount() {
  try {
    await port.transaction(async (tx) => {
      await tx.get(LEDGER); // read first, so a booking saved while this runs makes it run again
      const floor = ledgerFloor();
      const [it, bk] = await Promise.all([port.runQuery({ col: 'items' }), port.runQuery({ col: 'bookings', where: [['to', '>=', floor]], limit: 5000 })]);
      const items = clean(it.docs, cleanItem);
      const led = ledgerFrom(items, clean(bk.docs, cleanBooking), floor);
      tx.set(LEDGER, { ...encodeLedger(led), at: port.serverTime() });
      writeCatalog(tx, catalogFrom(items));
    });
  } catch (e) { throw fault(e); }
}
// Writes the website's catalogue again from the furniture list when the two differ. True when it wrote.
export async function syncCatalog() {
  try {
    return await port.transaction(async (tx) => {
      await tx.get(LEDGER); // every save of a piece writes the ledger, so one that lands meanwhile makes this run again
      const c = await tx.get(CATALOG);
      if (c.exists && catVersion(c.data) > CATALOG_V) return false;
      const it = await port.runQuery({ col: 'items' });
      const want = catalogFrom(clean(it.docs, cleanItem));
      const have = c.exists ? decodeCatalog(c.data) : new Map();
      if (encodeCatalog(want).items === encodeCatalog(have).items) return false;
      writeCatalog(tx, want);
      return true;
    });
  } catch (e) { throw fault(e); }
}
// Website requests that were not turned into a booking.
export async function removeRequests(ids) {
  try { await port.transaction(async (tx) => { for (const id of ids) tx.delete('requests/' + id); }); } catch (e) { throw fault(e); }
}
// The team list: who may open the desk, and as what.
export async function saveMember(email, role) {
  const key = emailKey(email);
  try {
    await port.transaction(async (tx) => {
      const cur = await tx.get('team/' + key);
      if (cur.exists) tx.update('team/' + key, { role });
      else tx.set('team/' + key, { role, name: '', addedAt: stamp(), addedBy: who() });
    });
  } catch (e) { throw fault(e); }
}
export async function removeMember(email) {
  try { await port.transaction(async (tx) => { tx.delete('team/' + emailKey(email)); }); } catch (e) { throw fault(e); }
}
export function faultText(e) {
  switch (e && e.code) {
    case 'denied': return 'This account is not allowed to make that change.';
    case 'quota': return 'The free daily limit of the database is used up. It resets by itself once a day, around 1 pm. Save again after that.';
    case 'busy': return 'Several saves landed at once. Wait a few seconds and save again.';
    case 'gone': return 'This was deleted on another device.';
    case 'changed': return 'This was changed on another device. Look at it again, then repeat the step.';
    case 'setup': return 'The furniture list has not been loaded yet. Open Stock and load it first.';
    case 'photo': return 'That photo could not be saved. Choose another one.';
    default: return 'That did not save. Check the connection and try again.';
  }
}
