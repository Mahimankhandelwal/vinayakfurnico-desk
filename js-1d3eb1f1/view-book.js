// The booking desk: pick the days, see what is free, set quantities, add the customer, save.
import { state, bus, canSee, canSave, offline, activeItems, allBookings, emptyDraft, keepDraft, maxNo, draftHasContent } from './state.js';
import {
  CATS, EVENT_TYPES, availability, checkDates, checkCustomer, daysInRange, dayCount, rangeText, num, unitWord, plural,
  draftLines, bookingDoc, bookingNo, bookingText, shortfalls, shortDay, pieces,
} from './logic.js';
import { $, h, sync, text, attr, isTyping, paintPhoto, copyText } from './dom.js';
import { photoOf } from './pics.js';
import { saveBooking, faultText } from './store.js';

const el = {};
let avail = new Map();
let undoTimer = 0;
const FIELDS = [
  ['cust-name', 'name'], ['cust-phone', 'phone'], ['event-type', 'eventType'], ['cust-venue', 'venue'],
  ['rent-amount', 'amount'], ['rent-advance', 'advance'], ['cust-notes', 'notes'],
];

export function init() {
  for (const id of ['book', 'h-book', 'draft-clear', 'undo-bar', 'undo-btn', 'dates-form', 'date-from', 'date-to', 'dates-note', 'item-search', 'item-list', 'order', 'order-back',
    'h-order', 'order-when', 'order-lines', 'order-empty', 'booking-form', 'form-msg', 'save-booking', 'saved', 'saved-title', 'saved-sum', 'saved-copy',
    'saved-new', 'saved-msg', 'cartbar', 'cart-sum', 'cart-next', 'book-filters', 'from-request']) el[id] = document.getElementById(id);

  el['dates-form'].addEventListener('submit', (e) => e.preventDefault());
  el['date-from'].addEventListener('change', () => {
    const d = state.draft;
    d.from = el['date-from'].value;
    if (d.from && (!d.to || d.to < d.from)) d.to = d.from;
    changed();
  });
  el['date-to'].addEventListener('change', () => { state.draft.to = el['date-to'].value; changed(); });
  for (const r of document.querySelectorAll('input[name="cat"]')) r.addEventListener('change', () => { state.ui.cat = r.value; bus.render(); });
  el['item-search'].addEventListener('input', () => { state.ui.q = el['item-search'].value; bus.render(); });

  el['item-list'].addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'clear-search') { state.ui.q = ''; state.ui.cat = 'all'; bus.render(); el['item-search'].focus(); return; }
    const id = b.closest('.stockrow').dataset.id;
    if (b.dataset.act === 'photo') { state.ui.openPhoto = state.ui.openPhoto === id ? '' : id; bus.render(); return; }
    const a = avail.get(id);
    const cur = state.draft.qty[id] || 0;
    const top = Math.max(0, a ? a.free : 0);
    setQty(id, b.dataset.act === 'more' ? Math.min(cur + 1, Math.max(top, cur)) : Math.max(0, cur - 1));
  });
  el['item-list'].addEventListener('input', (e) => {
    const inp = e.target.closest('.stepper__input');
    if (!inp) return;
    const v = inp.value.replace(/\D+/g, '').slice(0, 5);
    if (v !== inp.value) inp.value = v;
    setQty(inp.dataset.id, v ? parseInt(v, 10) : 0);
  });
  // leaving a quantity that is more than what is free brings it down to what is free
  el['item-list'].addEventListener('focusout', (e) => {
    const inp = e.target.closest('.stepper__input');
    if (!inp) return;
    const id = inp.dataset.id, a = avail.get(id), cur = state.draft.qty[id] || 0;
    if (!a || checkDates(state.draft.from, state.draft.to)) return;
    const top = Math.max(0, a.free);
    if (cur > top) {
      setQty(id, top);
      state.ui.rowNote[id] = top ? 'Set to ' + num(top) + ', all that is free on these days.' : 'Fully booked on these days.';
      bus.render();
    }
  });

  el['order-lines'].addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove]');
    if (b) setQty(b.dataset.remove, 0);
  });
  // the order heading takes the focus once the order is on screen, so a keyboard or screen reader lands on it
  el['cart-next'].addEventListener('click', () => { state.ui.step = 2; bus.render(); window.scrollTo(0, 0); requestAnimationFrame(() => el['h-order'].focus({ preventScroll: true })); });
  el['order-back'].addEventListener('click', () => { state.ui.step = 1; bus.render(); window.scrollTo(0, 0); });

  for (const [id, key] of FIELDS) {
    const f = document.getElementById(id);
    el[id] = f;
    f.addEventListener('input', () => { state.draft[key] = f.value; keepDraft(); say('', ''); if (state.touched[key]) drawOrder(); });
    f.addEventListener('change', () => { state.draft[key] = f.value; keepDraft(); });
    f.addEventListener('blur', () => { state.touched[key] = true; drawOrder(); });
  }
  el['booking-form'].addEventListener('submit', save);
  el['draft-clear'].addEventListener('click', () => {
    state.undo = state.draft;
    state.draft = emptyDraft();
    state.touched = {}; state.ui.step = 1; state.ui.rowNote = {};
    keepDraft();
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { state.undo = null; bus.render(); }, 9000);
    bus.render();
  });
  el['undo-btn'].addEventListener('click', () => {
    if (state.undo) { state.draft = state.undo; state.undo = null; keepDraft(); bus.render(); }
  });
  el['saved-new'].addEventListener('click', () => { state.saved = null; state.ui.step = 1; bus.render(); window.scrollTo(0, 0); });
  el['saved-copy'].addEventListener('click', async () => {
    const ok = await copyText(bookingText(state.saved));
    text(el['saved-msg'], ok ? 'Copied. Paste it into WhatsApp or a message.' : 'Copying is blocked here. Open the booking in Bookings and select the text.');
  });
}

function changed() { state.ui.rowNote = {}; keepDraft(); say('', ''); bus.render(); }
function setQty(id, n) {
  if (n > 0) state.draft.qty[id] = n; else delete state.draft.qty[id];
  delete state.ui.rowNote[id];
  state.saved = null;
  keepDraft();
  say('', '');
  bus.render();
}
// Load an existing booking into the desk so it can be changed.
export function startEdit(b) {
  const qty = {};
  for (const l of b.lines) qty[l.id] = l.qty;
  state.draft = {
    from: b.from, to: b.to, qty, name: b.name, phone: b.phone, eventType: b.eventType, venue: b.venue, notes: b.notes,
    amount: b.amount ? String(b.amount) : '', advance: b.advance ? String(b.advance) : '', editId: b.id, editNo: b.no, requestIds: [], requestRef: '',
  };
  state.saved = null; state.undo = null; state.touched = {}; state.ui.step = 1; state.ui.rowNote = {}; state.ui.q = ''; state.ui.cat = 'all';
  keepDraft();
  bus.go('book');
  window.scrollTo(0, 0);
}
// Load a website request into the desk. Saving it as a booking marks the request as answered.
export function startFromRequest(r) {
  const known = new Set(activeItems().map((i) => i.id));
  const qty = {};
  for (const l of r.lines) if (known.has(l.id)) qty[l.id] = l.qty;
  state.draft = {
    from: r.from, to: r.to, qty, name: r.name, phone: r.phone, eventType: EVENT_TYPES.includes(r.eventType) ? r.eventType : '', venue: r.venue, notes: r.notes,
    amount: '', advance: '', editId: '', editNo: 0, requestIds: r.ids.slice(0, 20), requestRef: r.ref,
  };
  state.saved = null; state.undo = null; state.touched = {}; state.ui.step = 1; state.ui.rowNote = {}; state.ui.q = ''; state.ui.cat = 'all';
  keepDraft();
  bus.go('book');
  window.scrollTo(0, 0);
}

// ---- drawing
// When the desk closes: what this screen said about the last account's work goes with it.
export function reset() {
  clearTimeout(undoTimer);
  for (const k of ['saved-title', 'saved-sum', 'saved-msg', 'form-msg']) text(el[k], '');
  el['form-msg'].classList.remove('is-error');
}

export function render() {
  const d = state.draft;
  const dateError = checkDates(d.from, d.to);
  const see = canSee(), write = canSave();
  const items = activeItems();
  // quantities for pieces that left the list are dropped once the list is known
  if (state.itemsReady) for (const id of Object.keys(d.qty)) if (!items.some((i) => i.id === id)) delete d.qty[id];
  avail = see && !dateError ? availability(items, allBookings(), d.from, d.to, d.editId || undefined) : new Map();

  text(el['h-book'], d.editId ? 'Change ' + bookingNo(d.editNo) : 'New booking');
  el['dates-form'].hidden = offline();
  const fromWeb = !d.editId && d.requestIds.length > 0 && !state.saved;
  el['from-request'].hidden = !fromWeb;
  text(el['from-request'], fromWeb ? 'Answering website request ' + d.requestRef + (d.name ? ' from ' + d.name : '') + '. Check the days and quantities, add the rent, and save. Saving marks the request as done.' : '');
  el['draft-clear'].hidden = !draftHasContent(d) || !!state.saved;
  text(el['draft-clear'], d.editId ? 'Discard changes' : 'Start over');
  el['undo-bar'].hidden = !state.undo;
  if (!isTyping(el['date-from'])) el['date-from'].value = d.from;
  if (!isTyping(el['date-to'])) el['date-to'].value = d.to;
  attr(el['date-to'], 'min', d.from || null);
  attr(el['date-from'], 'aria-invalid', dateError ? 'true' : null);
  attr(el['date-to'], 'aria-invalid', dateError ? 'true' : null);
  const days = dateError ? 0 : daysInRange(d.from, d.to);
  el['dates-note'].classList.toggle('is-error', !!dateError);
  text(el['dates-note'], dateError || (days === 1 ? 'One day. The pieces are held for ' + rangeText(d.from, d.to) + '.' : dayCount(days) + '. The pieces are held on every day from the first to the last.'));
  for (const r of document.querySelectorAll('input[name="cat"]')) r.checked = r.value === state.ui.cat;
  if (!isTyping(el['item-search'])) el['item-search'].value = state.ui.q;

  drawList(items, dateError, see, write);
  drawOrder();
}

function drawList(items, dateError, see, write) {
  const list = el['item-list'];
  if (!state.itemsReady && offline()) {
    sync(list, [{ key: 'offline' }], (r) => r.key, () => h('p', { class: 'empty' }, 'The furniture list shows here once the booking data can be reached.'), null);
    attr(list, 'aria-busy', null);
    return;
  }
  if (!state.itemsReady) {
    sync(list, [1, 2, 3, 4, 5, 6].map((n) => ({ key: 'skel-' + n })), (r) => r.key, () => h('div', { class: 'stockrow stockrow--skel', 'aria-hidden': 'true' }, h('span', { class: 'skel skel--photo' }), h('span', { class: 'skel skel--text' })), null);
    attr(list, 'aria-busy', 'true');
    return;
  }
  attr(list, 'aria-busy', null);
  const q = state.ui.q.trim().toLowerCase();
  const rows = [];
  for (const c of CATS) {
    if (state.ui.cat !== 'all' && state.ui.cat !== c.id) continue;
    const group = items.filter((i) => i.cat === c.id && (!q || i.name.toLowerCase().includes(q)));
    if (!group.length) continue;
    rows.push({ key: 'head-' + c.id, head: c, count: group.length, units: group.reduce((s, i) => s + i.qty, 0) });
    for (const it of group) rows.push({ key: it.id, it });
  }
  if (!rows.length) rows.push({ key: items.length ? 'none' : 'empty', none: true, empty: !items.length });
  sync(list, rows, (r) => r.key, makeRow, (node, r) => patchRow(node, r, dateError, see, write));
}

function makeRow(r) {
  if (r.none) {
    return r.empty
      ? h('p', { class: 'empty' }, 'No furniture is on the stock list yet. Add pieces in the Stock tab and they appear here.')
      : h('div', { class: 'empty' }, h('p', null, 'No piece matches that search.'), h('button', { class: 'btn', type: 'button', dataset: { act: 'clear-search' } }, 'Show every piece'));
  }
  if (r.head) return h('div', { class: 'group__head' }, h('h2', { class: 'group__title' }, r.head.label), h('p', { class: 'group__count', dataset: { part: 'count' } }));
  const it = r.it;
  return h('article', { class: 'stockrow', dataset: { id: it.id } },
    h('button', { class: 'stockrow__photo', type: 'button', 'aria-label': 'Larger photo of ' + it.name, 'aria-expanded': 'false', dataset: { act: 'photo' } }),
    h('div', { class: 'stockrow__text' },
      h('h3', { class: 'stockrow__name', dataset: { part: 'name' } }),
      h('p', { class: 'stockrow__meta' }, h('span', { class: 'pill', dataset: { part: 'pill' } }), h('span', { dataset: { part: 'of' } })),
      h('div', { class: 'meter', 'aria-hidden': 'true' }, h('span', { class: 'meter__fill', dataset: { part: 'fill' } })),
      h('p', { class: 'stockrow__note', id: 'note-' + it.id, dataset: { part: 'note' } }),
    ),
    h('div', { class: 'stepper', dataset: { part: 'stepper' } },
      h('button', { class: 'stepper__btn', type: 'button', 'aria-label': 'One less ' + it.name, dataset: { act: 'less' } }, '\u2212'),
      h('input', { class: 'input stepper__input', id: 'qty-' + it.id, name: 'qty-' + it.id, type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '0', 'aria-label': 'How many ' + it.name, 'aria-describedby': 'note-' + it.id, dataset: { id: it.id } }),
      h('button', { class: 'stepper__btn', type: 'button', 'aria-label': 'One more ' + it.name, dataset: { act: 'more' } }, '+'),
    ),
    h('div', { class: 'stockrow__big', hidden: true, dataset: { part: 'big' } }),
  );
}

function patchRow(node, r, dateError, see, write) {
  if (r.none) return;
  const part = (name) => node.querySelector('[data-part="' + name + '"]');
  if (r.head) { text(part('count'), plural(r.count, 'design', 'designs') + ', ' + num(r.units) + ' in all'); return; }
  const it = r.it, a = avail.get(it.id), cur = state.draft.qty[it.id] || 0;
  const unit = unitWord(it.unit, it.qty);
  text(part('name'), it.name);
  const pill = part('pill'), of = part('of'), fill = part('fill'), note = part('note'), stepper = part('stepper');
  let tone = 'plain', label = '', rest = '', ratio = 0, problem = '';
  if (!a) {
    label = num(it.qty) + ' owned';
    rest = it.unit === 'sets' ? 'sets' : '';
  } else {
    ratio = it.qty > 0 ? Math.min(1, Math.max(0, a.booked / it.qty)) : 1;
    const when = a.day && state.draft.from !== state.draft.to ? ' on ' + shortDay(a.day) : '';
    if (a.free < 0) { tone = 'full'; label = 'Short by ' + num(-a.free); rest = num(a.booked) + ' booked' + when + ', ' + num(it.qty) + ' owned'; }
    else if (a.free === 0) { tone = 'full'; label = 'Booked'; rest = 'all ' + num(it.qty) + ' out' + when; }
    else { tone = a.booked > 0 && a.free <= Math.max(1, it.qty * 0.2) ? 'warn' : 'ok'; label = num(a.free) + ' free'; rest = 'of ' + num(it.qty) + ' ' + unit; }
    if (cur > Math.max(0, a.free)) problem = a.free > 0 ? 'Only ' + num(a.free) + ' free' + when + '.' : 'Fully booked' + when + '.';
  }
  if (it.note) rest = rest ? rest + '. ' + it.note : it.note;
  pill.className = 'pill pill--' + tone;
  text(pill, label);
  text(of, rest);
  fill.style.setProperty('--fill', String(ratio));
  fill.classList.toggle('meter__fill--full', tone === 'full');
  note.classList.toggle('is-error', !!problem);
  text(note, problem || state.ui.rowNote[it.id] || '');

  stepper.hidden = !write;
  const input = stepper.querySelector('input'), less = stepper.querySelector('[data-act="less"]'), more = stepper.querySelector('[data-act="more"]');
  if (!isTyping(input)) input.value = cur ? String(cur) : '';
  const blocked = !!dateError || !a;
  const top = a ? Math.max(0, a.free) : 0;
  input.disabled = blocked || (top === 0 && cur === 0);
  less.disabled = blocked || cur === 0;
  more.disabled = blocked || cur >= top;
  attr(input, 'aria-invalid', problem ? 'true' : null);
  node.classList.toggle('stockrow--chosen', cur > 0);

  const src = photoOf(it);
  const open = state.ui.openPhoto === it.id && !!src;
  const big = part('big'), btn = node.querySelector('.stockrow__photo');
  paintPhoto(btn, it, src, 480);
  attr(btn, 'aria-expanded', open ? 'true' : 'false');
  btn.disabled = !src;
  const shows = src.startsWith('data:') ? 'pic:' + it.pic : src;
  if (open && big.dataset.shows !== shows) {
    big.dataset.shows = shows;
    big.classList.toggle('is-whole', src.startsWith('data:'));
    big.replaceChildren(h('img', { src, alt: it.name, width: 480, height: 480, decoding: 'async' }));
  }
  big.hidden = !open;
}

function drawOrder() {
  const d = state.draft;
  const see = canSee(), write = canSave();
  const dateError = checkDates(d.from, d.to);
  const lines = draftLines(d.qty, activeItems());
  const total = lines.reduce((s, l) => s + l.qty, 0);
  const showSaved = !!state.saved;

  if (!showSaved && !lines.length) state.ui.step = 1;
  el.book.dataset.step = String(state.ui.step);
  el.order.hidden = !write && !showSaved;
  el.book.classList.toggle('book--solo', el.order.hidden);
  el.saved.hidden = !showSaved;
  el['booking-form'].hidden = showSaved;
  el['order-lines'].hidden = showSaved || !lines.length;
  el['order-empty'].hidden = showSaved || lines.length > 0;
  el['order-when'].hidden = showSaved;
  text(el['h-order'], showSaved ? 'Booking' : d.editId ? 'Changes to ' + bookingNo(d.editNo) : 'This booking');
  if (showSaved) {
    const b = state.saved;
    text(el['saved-title'], bookingNo(b.no) + (b.edited ? ' is updated' : ' is saved'));
    text(el['saved-sum'], b.name + ', ' + rangeText(b.from, b.to) + ', ' + plural(pieces(b), 'piece', 'pieces') + ' held.');
  } else {
    text(el['saved-msg'], '');
    text(el['order-when'], dateError ? 'Pick the days first.' : rangeText(d.from, d.to) + ', ' + dayCount(daysInRange(d.from, d.to)));
    sync(el['order-lines'], lines, (l) => l.id, (l) => h('li', null,
      h('span', { class: 'lines__name', dataset: { part: 'name' } }),
      h('span', { class: 'lines__qty num', dataset: { part: 'qty' } }),
      h('button', { class: 'btn btn--text', type: 'button', 'aria-label': 'Remove ' + l.name, dataset: { remove: l.id } }, 'Remove'),
    ), (node, l) => {
      const a = avail.get(l.id);
      const over = a && l.qty > Math.max(0, a.free);
      text(node.querySelector('[data-part="name"]'), l.name);
      text(node.querySelector('[data-part="qty"]'), num(l.qty) + (over ? ' (only ' + num(Math.max(0, a.free)) + ' free)' : ''));
      node.classList.toggle('is-error', !!over);
    });
    const errs = checkCustomer(d);
    for (const [id, key] of FIELDS) {
      const f = el[id];
      if (!isTyping(f) && f.value !== d[key]) f.value = d[key];
      const help = document.getElementById(id + '-help');
      if (!help) continue;
      const msg = state.touched[key] ? errs[key] || '' : '';
      attr(f, 'aria-invalid', msg ? 'true' : null);
      help.classList.toggle('is-error', !!msg);
      text(help, msg);
    }
    el['save-booking'].disabled = state.saving;
    attr(el['save-booking'], 'aria-busy', state.saving ? 'true' : null);
    text(el['save-booking'], state.saving ? 'Saving\u2026' : d.editId ? 'Save changes' : 'Save booking');
  }
  el.cartbar.hidden = !write || showSaved || !lines.length;
  text(el['cart-sum'], plural(lines.length, 'design', 'designs') + ', ' + plural(total, 'piece', 'pieces'));
  el['book-filters'].classList.toggle('is-readonly', !see);
}

function say(msg, tone) {
  el['form-msg'].classList.toggle('is-error', tone === 'error');
  text(el['form-msg'], msg);
}
const shortText = (list) => list.map((s) => s.name + ': ' + num(s.wanted) + ' wanted, ' + num(s.free) + ' free' + (s.day ? ' on ' + shortDay(s.day) : '')).join('. ') + '.';

async function save(e) {
  e.preventDefault();
  if (state.saving) return;
  const d = state.draft;
  for (const [, key] of FIELDS) state.touched[key] = true;
  const dateError = checkDates(d.from, d.to);
  const lines = draftLines(d.qty, activeItems());
  const errs = checkCustomer(d);
  drawOrder();
  if (dateError) { say(dateError, 'error'); state.ui.step = 1; bus.render(); el['date-from'].focus(); return; }
  if (!lines.length) { say('Choose at least one piece before saving.', 'error'); return; }
  const firstBad = FIELDS.find(([, key]) => errs[key]);
  if (firstBad) { say(errs[firstBad[1]], 'error'); el[firstBad[0]].focus(); return; }
  const short = shortfalls(activeItems(), allBookings(), d.from, d.to, lines, d.editId || undefined);
  if (short.length) { say('Not enough stock. ' + shortText(short), 'error'); return; }

  state.saving = true;
  say('', '');
  drawOrder();
  const doc = bookingDoc(d, lines);
  try {
    const r = await saveBooking({ id: d.editId, doc, knownMaxNo: maxNo(), requestIds: d.editId ? [] : d.requestIds, requestRef: d.requestRef });
    state.saved = { ...doc, id: r.id, no: r.no || d.editNo, status: 'booked', edited: !!d.editId };
    state.draft = emptyDraft();
    state.touched = {}; state.undo = null; state.ui.rowNote = {};
    keepDraft();
    say('', '');
  } catch (err) {
    if (err.code === 'denied') state.denied = true;
    say(err.code === 'short' ? 'Someone booked part of this while you were filling it in. ' + shortText(err.short) : faultText(err), 'error');
  } finally {
    state.saving = false;
    bus.render();
    if (state.saved) el['saved-title'].focus();
  }
}
