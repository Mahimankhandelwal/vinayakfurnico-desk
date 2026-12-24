// Stock on any one day, and the furniture list itself (owner and editors can change it).
import { state, bus, canSee, canAdmin, offline, allBookings, liveCutoff } from './state.js';
import { CATS, availability, parseYmd, num, plural, unitWord, parseQty, slug, today, addDays, usageByDay, shortDay, monthOf } from './logic.js';
import { h, sync, text, attr, isTyping, paintPhoto } from './dom.js';
import { photoOf, rememberPhoto } from './pics.js';
import { shrinkPhoto } from './shrink.js';
import { saveItem, seedFurniture, faultText } from './store.js';
import { SEED } from './seed-items.js';

const el = {};
let warned = '';
let seeding = false, seedNote = '', seedBad = false;
// The photo in the form: undefined leaves the saved one as it is, null takes it away, { data, w, h } is a new one.
let pick, pickSeq = 0, picking = false, pickNote = '', pickBad = false;
function dropPick() { pick = undefined; picking = false; pickNote = ''; pickBad = false; if (el['item-photo']) el['item-photo'].value = ''; }

export function init() {
  for (const id of ['stock-date', 'stock-sum', 'stock-body', 'item-add', 'item-form', 'item-form-title', 'item-name', 'item-cat', 'item-qty', 'item-unit', 'item-active',
    'item-msg', 'item-save', 'item-cancel', 'item-name-help', 'item-qty-help', 'stock-date-help', 'seed', 'seed-text', 'seed-msg', 'seed-go',
    'item-photo', 'item-photo-view', 'item-photo-pick', 'item-photo-remove', 'item-photo-help']) el[id] = document.getElementById(id);
  el['item-photo'].addEventListener('change', choosePhoto);
  el['item-photo-remove'].addEventListener('click', () => { pick = null; pickNote = ''; pickBad = false; bus.render(); el['item-photo'].focus(); });
  el['item-name'].addEventListener('input', () => { if (!el['item-form'].hidden) drawPick(); });
  el['seed-go'].addEventListener('click', loadCatalogue);
  el['stock-date'].addEventListener('change', () => { if (parseYmd(el['stock-date'].value)) { state.ui.stockDate = el['stock-date'].value; bus.render(); } });
  for (const r of document.querySelectorAll('input[name="scat"]')) r.addEventListener('change', () => { state.ui.stockCat = r.value; bus.render(); });
  el['item-add'].addEventListener('click', () => openForm('new'));
  el['item-cancel'].addEventListener('click', () => { state.ui.editItem = ''; dropPick(); bus.render(); });
  el['stock-body'].addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]');
    if (b) openForm(b.dataset.edit);
  });
  el['item-form'].addEventListener('submit', submit);
}

function openForm(id) {
  state.ui.editItem = id;
  warned = '';
  dropPick();
  const it = state.items.find((i) => i.id === id);
  el['item-name'].value = it ? it.name : '';
  el['item-cat'].value = it ? it.cat : (state.ui.stockCat !== 'all' ? state.ui.stockCat : 'chair');
  el['item-qty'].value = it ? String(it.qty) : '';
  el['item-unit'].value = it ? it.unit : 'pcs';
  el['item-active'].checked = it ? it.active : true;
  for (const k of ['item-msg', 'item-name-help', 'item-qty-help']) { text(el[k], ''); el[k].classList.remove('is-error'); }
  bus.render();
  el['item-form'].scrollIntoView({ block: 'nearest' });
  el['item-name'].focus();
}

// A chosen photo is made small in the browser straight away, so what the form shows is what will be saved.
async function choosePhoto() {
  const file = el['item-photo'].files && el['item-photo'].files[0];
  el['item-photo'].value = ''; // so the same file can be chosen again after a change of mind
  if (!file || picking) return;
  const forItem = state.ui.editItem;
  picking = true; pickNote = 'Making the photo smaller\u2026'; pickBad = false;
  bus.render();
  let made = null, note = '';
  try { made = await shrinkPhoto(file); } catch (err) {
    note = err && err.code === 'size' ? 'This photo could not be made small enough. Try another one.' : 'This file is not a photo the browser can read. Choose a JPG or PNG.';
  }
  if (state.ui.editItem !== forItem) return; // the form was closed or opened for another piece meanwhile
  picking = false; pickNote = note; pickBad = !!note;
  if (made) { pick = made; pickSeq++; }
  bus.render();
}
function drawPick() {
  const it = state.items.find((i) => i.id === state.ui.editItem);
  const shown = pick ? pick.data : pick === null ? (it && it.img) || '' : it ? photoOf(it) : '';
  const name = el['item-name'].value.trim() || (it ? it.name : '') || '?';
  paintPhoto(el['item-photo-view'], { name, pic: pick ? 'new' + pickSeq : it ? it.pic : '' }, shown, 240);
  const uploaded = pick ? true : pick === null ? false : !!(it && it.pic);
  el['item-photo-remove'].hidden = !uploaded || picking;
  text(el['item-photo-pick'], uploaded || (it && it.img) ? 'Change the photo' : 'Choose a photo');
  attr(el['item-photo'].closest('.photopick'), 'aria-busy', picking ? 'true' : null);
  el['item-photo'].disabled = picking;
  el['item-photo-help'].classList.toggle('is-error', pickBad);
  text(el['item-photo-help'], pickNote || (pick ? 'New photo. It is saved when you press Save.'
    : pick === null ? (it && it.img ? 'The uploaded photo goes when you press Save, and the catalogue photo shows again.' : 'The photo goes when you press Save.')
      : 'It shows on the website and here. The photo is made smaller before it is saved, and is never cropped.'));
}

export function reset() {
  warned = ''; seedNote = ''; seedBad = false;
  dropPick();
  el['item-form'].reset();
  for (const k of ['item-msg', 'item-name-help', 'item-qty-help', 'seed-msg']) { text(el[k], ''); el[k].classList.remove('is-error'); }
}

export function render() {
  const see = canSee() && state.bookingsReady;
  const date = state.ui.stockDate;
  if (!isTyping(el['stock-date'])) el['stock-date'].value = date;
  for (const r of document.querySelectorAll('input[name="scat"]')) r.checked = r.value === state.ui.stockCat;
  text(el['stock-date-help'], date < liveCutoff() && monthOf(date) !== monthOf(liveCutoff()) && !state.monthsLoaded.has(monthOf(date)) ? 'For a day this far back, open that month in Calendar first so its bookings load.' : '');
  const admin = canAdmin();
  // first run: an empty list can be filled from the catalogue in one go
  const empty = state.itemsReady && state.items.length === 0;
  el.seed.hidden = !(empty || seeding) || !canSee();
  if (!el.seed.hidden) {
    text(el['seed-text'], admin
      ? 'The furniture list is empty. Load the ' + num(SEED.length) + ' pieces from the Vinayak Furnico catalogue, with the quantities printed in it. You can change any of them afterwards.'
      : 'The furniture list is empty. An owner has to load it before bookings can be made.');
    el['seed-go'].hidden = !admin;
    el['seed-go'].disabled = seeding;
    attr(el['seed-go'], 'aria-busy', seeding ? 'true' : null);
    text(el['seed-go'], seeding ? 'Loading\u2026' : 'Load the catalogue');
    el['seed-msg'].classList.toggle('is-error', seedBad);
    text(el['seed-msg'], seedNote);
  }
  el['item-add'].hidden = !admin || !!state.ui.editItem;
  el['item-form'].hidden = !admin || !state.ui.editItem;
  if (!el['item-form'].hidden) {
    const it = state.items.find((i) => i.id === state.ui.editItem);
    text(el['item-form-title'], it ? 'Change ' + it.name : 'Add furniture');
    drawPick();
  }

  const items = state.items.filter((i) => (admin || i.active) && (state.ui.stockCat === 'all' || i.cat === state.ui.stockCat));
  const av = see ? availability(items, allBookings(), date, date) : new Map();
  const inUse = items.filter((i) => i.active);
  text(el['stock-sum'], state.itemsReady ? plural(inUse.length, 'design', 'designs') + ', ' + num(inUse.reduce((s, i) => s + i.qty, 0)) + ' pieces and sets owned.' + (see ? ' ' + num(inUse.reduce((s, i) => s + Math.min(i.qty, (av.get(i.id) || { booked: 0 }).booked), 0)) + ' are out on this day.' : '') : '');

  const body = el['stock-body'];
  if (!state.itemsReady && offline()) {
    sync(body, [{ id: 'offline' }], (r) => r.id, () => h('tr', null, h('td', { colspan: '3' }, h('p', { class: 'empty' }, 'The stock list shows here once the booking data can be reached.'))), null);
    return;
  }
  if (!state.itemsReady) {
    sync(body, [1, 2, 3, 4, 5].map((n) => ({ id: 'skel-' + n })), (r) => r.id, () => h('tr', { 'aria-hidden': 'true' }, h('td', { colspan: '3' }, h('span', { class: 'skel skel--text' }))), null);
    return;
  }
  if (!items.length) {
    sync(body, [{ id: 'none' }], (r) => r.id, () => h('tr', null, h('td', { colspan: '3' }, h('p', { class: 'empty' }, 'No furniture here yet. Pieces you add show up with their count and what is free.'))), null);
    return;
  }
  sync(body, items, (it) => it.id, (it) => h('tr', null,
    h('td', null, h('div', { class: 'stockitem' },
      h('span', { class: 'stockitem__photo', dataset: { part: 'photo' } }),
      h('span', { class: 'stockitem__text' }, h('span', { class: 'stockitem__name', dataset: { part: 'name' } }), h('span', { class: 'stockitem__note', dataset: { part: 'note' } })),
      h('button', { class: 'btn btn--text', type: 'button', hidden: true, 'aria-label': 'Change ' + it.name, dataset: { edit: it.id } }, 'Change'))),
    h('td', { class: 'num', dataset: { part: 'booked' } }),
    h('td', { class: 'num' }, h('span', { class: 'pill', dataset: { part: 'pill' } }))),
  (node, it) => {
    const part = (name) => node.querySelector('[data-part="' + name + '"]');
    const a = av.get(it.id);
    paintPhoto(part('photo'), it, photoOf(it), 480);
    text(part('name'), it.name);
    text(part('note'), [CATS.find((c) => c.id === it.cat).label.replace(/s$/, ''), it.unit === 'sets' ? 'counted in sets' : '', it.note, it.active ? '' : 'not offered for booking'].filter(Boolean).join(', '));
    text(part('booked'), a ? num(a.booked) + ' of ' + num(it.qty) : num(it.qty) + ' owned');
    const pill = part('pill');
    pill.hidden = !a || !it.active;
    if (a) {
      pill.className = 'pill pill--' + (a.free <= 0 ? 'full' : a.booked > 0 && a.free <= Math.max(1, it.qty * 0.2) ? 'warn' : 'ok');
      text(pill, a.free < 0 ? 'Short by ' + num(-a.free) : a.free === 0 ? 'Booked' : num(a.free) + ' free');
    }
    node.querySelector('[data-edit]').hidden = !admin;
    node.classList.toggle('is-off', !it.active);
  });
}

// The busiest coming day for a piece, to warn before its count is cut below what is promised.
function busiest(id) {
  const from = today(), to = addDays(from, 730);
  const days = usageByDay(allBookings(), from, to).get(id);
  let peak = 0, day = '';
  if (days) for (const [d, q] of days) if (q > peak) { peak = q; day = d; }
  return { peak, day };
}

async function submit(e) {
  e.preventDefault();
  const id = state.ui.editItem;
  const isNew = id === 'new';
  const name = el['item-name'].value.replace(/\s+/g, ' ').trim().slice(0, 80);
  const qty = parseQty(el['item-qty'].value);
  const bad = (key, msg) => { const help = el[key + '-help']; text(help, msg); help.classList.toggle('is-error', !!msg); attr(el[key], 'aria-invalid', msg ? 'true' : null); return !!msg; };
  const e1 = bad('item-name', name ? '' : 'Write the name of the piece.');
  const e2 = bad('item-qty', Number.isNaN(qty) || el['item-qty'].value.trim() === '' ? 'Write how many you own, digits only.' : '');
  if (e1) { el['item-name'].focus(); return; }
  if (e2) { el['item-qty'].focus(); return; }
  const say = (msg, isBad) => { text(el['item-msg'], msg); el['item-msg'].classList.toggle('is-error', !!isBad); };
  if (picking) { say('The photo is still being made smaller. Save in a moment.', true); return; }
  if (!isNew) {
    const b = busiest(id);
    const key = id + ':' + qty;
    if (qty < b.peak && warned !== key) {
      warned = key;
      say(num(b.peak) + ' are already booked on ' + shortDay(b.day) + '. Saving ' + num(qty) + ' leaves that day short by ' + num(b.peak - qty) + '. Press Save again to go ahead.', true);
      return;
    }
  }
  const fields = { name, cat: el['item-cat'].value, qty, unit: el['item-unit'].value === 'sets' ? 'sets' : 'pcs', active: el['item-active'].checked };
  let docId = id;
  if (isNew) {
    docId = slug(name);
    let n = 2;
    while (state.items.some((i) => i.id === docId)) docId = slug(name) + '-' + n++;
    fields.note = ''; fields.img = '';
    fields.sort = state.items.filter((i) => i.cat === fields.cat).reduce((m, i) => Math.max(m, i.sort), 0) + 1;
  }
  el['item-save'].disabled = true;
  attr(el['item-save'], 'aria-busy', 'true');
  try {
    const sent = pick;
    const res = await saveItem(docId, fields, isNew, sent);
    if (sent && res && res.pic) rememberPhoto(docId, res.pic, sent.data); // no need to fetch back what was just sent
    state.ui.editItem = '';
    dropPick();
    say('', false);
  } catch (err) {
    say(err.code === 'denied' ? 'Only an owner can change the furniture list.' : faultText(err), true);
  }
  el['item-save'].disabled = false;
  attr(el['item-save'], 'aria-busy', null);
  bus.render();
}

async function loadCatalogue() {
  if (seeding) return;
  seeding = true; seedNote = ''; seedBad = false;
  bus.render();
  try {
    await seedFurniture(SEED, (done, all) => { seedNote = num(done) + ' of ' + num(all) + ' pieces loaded.'; bus.render(); });
    seedNote = '';
  } catch (err) {
    seedBad = true;
    seedNote = err.code === 'denied' ? 'Only an owner can load the furniture list.' : faultText(err) + ' Press the button again to carry on from where it stopped.';
  }
  seeding = false;
  bus.render();
}
