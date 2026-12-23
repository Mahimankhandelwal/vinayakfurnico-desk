// The backend: every booking, what is going out and coming back, and the actions on one booking.
import { state, bus, canSee, canSave, canAdmin, offline, allBookings, liveCutoff } from './state.js';
import {
  today, addDays, stage, bucket, matches, linesSummary, pieces, rangeText, daysInRange, dayCount, dayText,
  bookingNo, bookingText, money, num, plural, toCsv, digits,
} from './logic.js';
import { h, sync, text, attr, isTyping, copyText } from './dom.js';
import { setStatus, restoreBooking, deleteBooking, fetchEndedBetween, faultText } from './store.js';
import { startEdit } from './view-book.js';

const el = {};
const FILTERS = ['upcoming', 'now', 'past', 'cancelled', 'all'];

export function init() {
  for (const id of ['st-out', 'st-back', 'st-now', 'st-next', 'bk-search', 'bk-list', 'bk-older', 'bk-older-note', 'bk-msg', 'export-csv', 'bk-count']) el[id] = document.getElementById(id);
  for (const r of document.querySelectorAll('input[name="bkf"]')) r.addEventListener('change', () => { state.ui.bkFilter = r.value; state.ui.bkOpen = ''; bus.render(); });
  el['bk-search'].addEventListener('input', () => { state.ui.bkQuery = el['bk-search'].value; bus.render(); });
  el['bk-list'].addEventListener('click', onClick);
  el['bk-older'].addEventListener('click', loadOlder);
  el['export-csv'].addEventListener('click', exportCsv);
}

// Opens one booking in the list, from the calendar or the confirmation.
export function showBooking(id) {
  const b = allBookings().find((x) => x.id === id);
  state.ui.bkFilter = b ? bucket(b, today()) : 'all';
  state.ui.bkQuery = '';
  state.ui.bkOpen = id;
  bus.go('bookings');
  requestAnimationFrame(() => {
    const row = el['bk-list'].querySelector('[data-key="' + CSS.escape(id) + '"] .bk__head');
    if (row) { row.scrollIntoView({ block: 'center' }); row.focus({ preventScroll: true }); }
  });
}

function shown() {
  const now = today(), f = state.ui.bkFilter, q = state.ui.bkQuery.trim();
  const list = allBookings().filter((b) => (f === 'all' || bucket(b, now) === f) && matches(b, q));
  // what comes next is listed first; history runs newest first
  if (f === 'upcoming') list.sort((a, b) => a.from.localeCompare(b.from) || a.no - b.no);
  else if (f === 'now') list.sort((a, b) => a.to.localeCompare(b.to) || a.no - b.no);
  else list.sort((a, b) => b.from.localeCompare(a.from) || b.no - a.no);
  return list;
}

export function reset() {
  text(el['bk-msg'], '');
  el['bk-msg'].classList.remove('is-error');
}

export function render() {
  const now = today();
  const see = canSee();
  const all = see ? allBookings() : [];
  const live = all.filter((b) => b.status !== 'cancelled');
  const ready = state.bookingsReady && see;
  text(el['st-out'], ready ? num(live.filter((b) => b.from === now).length) : '');
  text(el['st-back'], ready ? num(live.filter((b) => b.to === now).length) : '');
  text(el['st-now'], ready ? num(live.filter((b) => b.from <= now && b.to >= now).length) : '');
  text(el['st-next'], ready ? num(live.filter((b) => b.from > now).length) : '');
  for (const r of document.querySelectorAll('input[name="bkf"]')) r.checked = r.value === state.ui.bkFilter;
  if (!isTyping(el['bk-search'])) el['bk-search'].value = state.ui.bkQuery;

  const list = el['bk-list'];
  if (!state.bookingsReady && offline()) {
    sync(list, [{ id: 'offline' }], (r) => r.id, () => h('p', { class: 'empty' }, 'Bookings show here once the booking data can be reached.'), null);
  } else if (!state.bookingsReady) {
    sync(list, [1, 2, 3, 4].map((n) => ({ id: 'skel-' + n })), (r) => r.id, () => h('div', { class: 'bk bk--skel', 'aria-hidden': 'true' }, h('span', { class: 'skel skel--text' }), h('span', { class: 'skel skel--text skel--short' })), null);
  } else {
    const rows = shown();
    if (!rows.length) {
      const none = all.length === 0;
      const key = none ? 'none' : 'nomatch-' + state.ui.bkFilter + (state.ui.bkQuery ? '-q' : '');
      sync(list, [{ id: key }], (r) => r.id, () => (none
        ? h('div', { class: 'empty' }, h('p', null, 'No bookings yet. The first one you save shows up here with its pieces and dates.'), h('a', { class: 'btn', href: '#book' }, 'Make a booking'))
        : h('div', { class: 'empty' }, h('p', null, emptyLine()), h('button', { class: 'btn', type: 'button', dataset: { act: 'show-all' } }, 'Show all bookings'))), null);
    } else {
      sync(list, rows, (b) => b.id, makeRow, (node, b) => patchRow(node, b, now));
    }
  }
  const n = ready ? shown().length : 0;
  text(el['bk-count'], ready && n ? plural(n, 'booking', 'bookings') : '');
  el['export-csv'].hidden = !(ready && n);
  el['bk-older'].hidden = !ready;
  text(el['bk-older-note'], ready ? 'Showing bookings that ended on or after ' + dayText(state.olderFrom || liveCutoff()) + '.' : '');
}
function emptyLine() {
  if (state.ui.bkQuery.trim()) return 'No booking matches that search here.';
  return { upcoming: 'Nothing is booked ahead of today.', now: 'Nothing is out today.', past: 'No finished bookings in this period.', cancelled: 'No cancelled bookings.', all: 'No bookings in this period.' }[state.ui.bkFilter];
}

function makeRow(b) {
  const bodyId = 'bk-body-' + b.id;
  return h('article', { class: 'bk' },
    h('button', { class: 'bk__head', type: 'button', 'aria-expanded': 'false', 'aria-controls': bodyId, dataset: { act: 'toggle' } },
      h('span', { class: 'bk__no num', dataset: { part: 'no' } }),
      h('span', { class: 'bk__name', dataset: { part: 'name' } }),
      h('span', { class: 'bk__dates', dataset: { part: 'dates' } }),
      h('span', { class: 'bk__sum', dataset: { part: 'sum' } }),
      h('span', { class: 'pill', dataset: { part: 'pill' } }),
    ),
    h('div', { class: 'bk__body', id: bodyId, hidden: true }),
  );
}

function patchRow(node, b, now) {
  const part = (name) => node.querySelector('[data-part="' + name + '"]');
  const st = stage(b, now);
  text(part('no'), bookingNo(b.no));
  text(part('name'), b.name || 'No name');
  text(part('dates'), rangeText(b.from, b.to));
  text(part('sum'), linesSummary(b));
  const pill = part('pill');
  pill.className = 'pill pill--' + st.tone;
  text(pill, st.label);
  node.classList.toggle('bk--off', b.status === 'cancelled');
  const open = state.ui.bkOpen === b.id;
  const head = node.querySelector('.bk__head'), body = node.querySelector('.bk__body');
  attr(head, 'aria-expanded', open ? 'true' : 'false');
  body.hidden = !open;
  if (!open) { if (body.firstChild) { body.replaceChildren(); delete body.dataset.sig; } return; }
  // the open panel is rebuilt only when something in it changed, so a focused button stays put
  const sig = JSON.stringify([b, st.key, state.ui.bkAsk, state.ui.bkBusy, state.ui.bkNote[b.id] || '', canSave(), canAdmin()]);
  if (body.dataset.sig === sig) return;
  body.dataset.sig = sig;
  body.replaceChildren(...detail(b, st));
}

function fact(label, value) { return h('div', null, h('dt', null, label), h('dd', null, value)); }

function detail(b, st) {
  const days = daysInRange(b.from, b.to);
  const tel = digits(b.phone);
  const facts = h('dl', { class: 'facts' },
    fact('Phone', tel.length >= 10 ? h('a', { href: 'tel:' + (b.phone.trim().startsWith('+') ? '+' : '') + tel }, b.phone) : b.phone || 'Not given'),
    fact('Days', rangeText(b.from, b.to) + ', ' + dayCount(days)),
    b.eventType ? fact('Event', b.eventType) : null,
    b.venue ? fact('Venue', b.venue) : null,
    b.amount ? fact('Rent', money(b.amount)) : null,
    b.advance ? fact('Advance received', money(b.advance)) : null,
    b.amount ? fact('Balance', money(Math.max(0, b.amount - b.advance))) : null,
    b.notes ? fact('Notes', b.notes) : null,
    b.source === 'web' ? fact('Came from', 'Website request' + (b.requestRef ? ' ' + b.requestRef : '')) : null,
  );
  const table = h('table', { class: 'stocktable stocktable--lines' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Furniture'), h('th', { scope: 'col', class: 'num' }, 'Quantity'))),
    h('tbody', null, b.lines.map((l) => h('tr', null, h('td', null, l.name), h('td', { class: 'num' }, num(l.qty))))),
    h('tfoot', null, h('tr', null, h('td', null, 'Total'), h('td', { class: 'num' }, num(pieces(b))))),
  );
  const out = [facts, table];
  const busy = state.ui.bkBusy === b.id;
  const btn = (label, act, cls) => h('button', { class: 'btn ' + (cls || ''), type: 'button', disabled: busy, dataset: { act, id: b.id } }, label);
  const actions = h('div', { class: 'bk__actions' });
  if (canSave()) {
    if (state.ui.bkAsk === 'cancel:' + b.id) {
      out.push(h('p', { class: 'ask' }, 'Cancel ' + bookingNo(b.no) + '? Its ' + plural(pieces(b), 'piece', 'pieces') + ' go back to free stock. The booking stays in the Cancelled list and can be restored.'));
      actions.append(btn('Yes, cancel it', 'cancel-yes', 'btn--danger'), btn('Keep the booking', 'ask-no'));
    } else if (state.ui.bkAsk === 'delete:' + b.id) {
      out.push(h('p', { class: 'ask' }, 'Delete ' + bookingNo(b.no) + ' for good? This cannot be undone.'));
      actions.append(btn('Yes, delete it', 'delete-yes', 'btn--danger'), btn('Keep it', 'ask-no'));
    } else {
      if (b.status === 'booked') actions.append(btn('Mark delivered', 'delivered'), btn('Change', 'edit'));
      if (b.status === 'delivered') actions.append(btn('Mark returned', 'returned'), btn('Not delivered yet', 'booked'));
      if (b.status === 'returned') actions.append(btn('Not returned yet', 'delivered'));
      if (b.status === 'cancelled') actions.append(btn('Restore booking', 'restore'));
      actions.append(btn('Copy details', 'copy'));
      if (b.status === 'booked') actions.append(btn('Cancel booking', 'cancel-ask', 'btn--danger'));
      if (b.status === 'cancelled' && canAdmin()) actions.append(btn('Delete for good', 'delete-ask', 'btn--danger'));
    }
  } else {
    actions.append(btn('Copy details', 'copy'));
  }
  out.push(actions, h('p', { class: 'status' + (state.ui.bkNote[b.id] && state.ui.bkNote[b.id].bad ? ' is-error' : ''), role: 'status' }, state.ui.bkNote[b.id] ? state.ui.bkNote[b.id].text : ''));
  return out;
}

async function onClick(e) {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'show-all') { state.ui.bkFilter = 'all'; state.ui.bkQuery = ''; bus.render(); return; }
  if (act === 'toggle') {
    const id = t.closest('.bk').dataset.key;
    state.ui.bkOpen = state.ui.bkOpen === id ? '' : id;
    state.ui.bkAsk = '';
    bus.render();
    return;
  }
  const id = t.dataset.id;
  const b = allBookings().find((x) => x.id === id);
  if (!b) return;
  const note = (msg, bad) => { state.ui.bkNote[id] = msg ? { text: msg, bad: !!bad } : null; bus.render(); };
  if (act === 'copy') { note((await copyText(bookingText(b))) ? 'Copied. Paste it into WhatsApp or a message.' : 'Copying is blocked here. Select the text above and copy it by hand.'); return; }
  if (act === 'edit') { startEdit(b); return; }
  if (act === 'cancel-ask') { state.ui.bkAsk = 'cancel:' + id; note(''); return; }
  if (act === 'delete-ask') { state.ui.bkAsk = 'delete:' + id; note(''); return; }
  if (act === 'ask-no') { state.ui.bkAsk = ''; bus.render(); return; }
  state.ui.bkBusy = id;
  state.ui.bkAsk = '';
  note('');
  try {
    if (act === 'cancel-yes') await setStatus(id, 'cancelled');
    else if (act === 'delete-yes') { await deleteBooking(id); state.older.delete(id); state.ui.bkOpen = ''; }
    else if (act === 'restore') await restoreBooking(b);
    else if (['booked', 'delivered', 'returned'].includes(act)) await setStatus(id, act);
    patchOlder(id, act);
    state.ui.bkBusy = '';
    note('');
  } catch (err) {
    state.ui.bkBusy = '';
    if (err.code === 'denied') state.denied = true;
    note(err.code === 'short'
      ? 'This cannot be restored: ' + err.short.map((s) => s.name + ' has ' + num(s.free) + ' free, ' + num(s.wanted) + ' needed').join('; ') + '.'
      : faultText(err), true);
  }
}
// Older bookings are a one-off read, so a change made to one of them is mirrored here by hand.
function patchOlder(id, act) {
  const b = state.older.get(id);
  if (!b || state.live.has(id)) return;
  const status = act === 'cancel-yes' ? 'cancelled' : act === 'restore' ? 'booked' : act;
  if (['booked', 'delivered', 'returned', 'cancelled'].includes(status)) state.older.set(id, { ...b, status });
}

async function loadOlder() {
  const end = addDays(state.olderFrom || liveCutoff(), -1);
  const start = addDays(end, -182);
  el['bk-older'].disabled = true;
  attr(el['bk-older'], 'aria-busy', 'true');
  text(el['bk-msg'], '');
  try {
    const got = await fetchEndedBetween(start, end);
    for (const b of got) state.older.set(b.id, b);
    state.olderFrom = start;
    el['bk-msg'].classList.remove('is-error');
    text(el['bk-msg'], got.length ? plural(got.length, 'older booking', 'older bookings') + ' added. Look under Past or All.' : 'No bookings ended between ' + dayText(start) + ' and ' + dayText(end) + '.');
  } catch {
    el['bk-msg'].classList.add('is-error');
    text(el['bk-msg'], 'Older bookings did not load. Check the connection and try again.');
  }
  el['bk-older'].disabled = false;
  attr(el['bk-older'], 'aria-busy', null);
  bus.render();
}

// The list on screen as a file a spreadsheet opens.
function exportCsv() {
  const rows = shown();
  if (!rows.length) return;
  try {
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: 'vinayak-furnico-bookings-' + today() + '.csv' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    el['bk-msg'].classList.remove('is-error');
    text(el['bk-msg'], plural(rows.length, 'booking', 'bookings') + ' saved to your downloads.');
  } catch {
    el['bk-msg'].classList.add('is-error');
    text(el['bk-msg'], 'The file did not save. Try again in a moment.');
  }
}
