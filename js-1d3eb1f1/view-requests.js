// Requests sent from the website. Each one waits here until someone makes it a booking or removes it.
import { state, bus, canSee, canSave, offline, activeItems, allBookings } from './state.js';
import { today, availability, rangeText, daysInRange, dayCount, num, plural, digits, stampText } from './logic.js';
import { h, sync, text, attr } from './dom.js';
import { removeRequests, faultText } from './store.js';
import { startFromRequest } from './view-book.js';

const el = {};

export function init() {
  for (const id of ['rq-list', 'rq-count']) el[id] = document.getElementById(id);
  el['rq-list'].addEventListener('click', onClick);
}

// How a request sits against today's stock: every line with what is free on its days.
function fit(r) {
  const items = activeItems();
  const av = availability(items, allBookings(), r.from, r.to);
  const byId = new Map(items.map((i) => [i.id, i]));
  let short = 0, gone = 0;
  const lines = r.lines.map((l) => {
    const it = byId.get(l.id), a = av.get(l.id);
    const free = a ? Math.max(0, a.free) : 0;
    if (!it) gone++; else if (l.qty > free) short++;
    return { id: l.id, name: it ? it.name : l.id, qty: l.qty, known: !!it, free, ok: !!it && l.qty <= free };
  });
  return { lines, short, gone, pieces: r.lines.reduce((s, l) => s + l.qty, 0) };
}

export function render() {
  const list = el['rq-list'];
  const ready = canSee() && state.requestsReady && state.itemsReady && state.bookingsReady;
  if (!ready && offline()) {
    sync(list, [{ id: 'offline' }], (r) => r.id, () => h('p', { class: 'empty' }, 'Website requests show here once the booking data can be reached.'), null);
    text(el['rq-count'], '');
    return;
  }
  if (!ready) {
    sync(list, [1, 2, 3].map((n) => ({ id: 'skel-' + n })), (r) => r.id, () => h('div', { class: 'bk bk--skel', 'aria-hidden': 'true' }, h('span', { class: 'skel skel--text' }), h('span', { class: 'skel skel--text skel--short' })), null);
    text(el['rq-count'], '');
    return;
  }
  const rows = state.requests;
  text(el['rq-count'], rows.length ? plural(rows.length, 'request is', 'requests are') + ' waiting for an answer.' : '');
  if (!rows.length) {
    sync(list, [{ id: 'none' }], (r) => r.id, () => h('p', { class: 'empty' }, 'No website requests are waiting. A new one appears here the moment a visitor sends it.'), null);
    return;
  }
  const now = today();
  sync(list, rows, (r) => r.id, makeRow, (node, r) => patchRow(node, r, now));
}

function makeRow(r) {
  const bodyId = 'rq-body-' + r.id;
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

function patchRow(node, r, now) {
  const part = (name) => node.querySelector('[data-part="' + name + '"]');
  const f = fit(r);
  const past = r.from < now;
  text(part('no'), r.ref);
  text(part('name'), r.name || 'No name');
  text(part('dates'), rangeText(r.from, r.to));
  text(part('sum'), plural(r.lines.length, 'design', 'designs') + ', ' + plural(f.pieces, 'piece', 'pieces') + (r.at ? ', sent ' + stampText(r.at) : ''));
  const pill = part('pill');
  const tone = past ? 'muted' : f.short || f.gone ? 'full' : 'ok';
  pill.className = 'pill pill--' + tone;
  text(pill, past ? 'Days passed' : f.short || f.gone ? 'Short on stock' : 'Stock is free');
  const open = state.ui.rqOpen === r.id;
  const head = node.querySelector('.bk__head'), body = node.querySelector('.bk__body');
  attr(head, 'aria-expanded', open ? 'true' : 'false');
  body.hidden = !open;
  if (!open) { if (body.firstChild) { body.replaceChildren(); delete body.dataset.sig; } return; }
  // the open panel is rebuilt only when something in it changed, so a focused button stays put
  const sig = JSON.stringify([r, f, state.ui.rqAsk, state.ui.rqBusy, state.ui.rqNote[r.id] || '', canSave(), past]);
  if (body.dataset.sig === sig) return;
  body.dataset.sig = sig;
  body.replaceChildren(...detail(r, f, past));
}

function fact(label, value) { return h('div', null, h('dt', null, label), h('dd', null, value)); }
// Indian mobile numbers arrive as ten digits; WhatsApp wants the country code in front.
function waNumber(phone) {
  const d = digits(phone);
  if (d.length === 10) return '91' + d;
  if (d.length >= 11 && d.length <= 13) return d.replace(/^0+/, '');
  return '';
}

function detail(r, f, past) {
  const days = daysInRange(r.from, r.to);
  const tel = digits(r.phone), wa = waNumber(r.phone);
  const hello = 'Hello' + (r.name ? ' ' + r.name : '') + ', this is Vinayak Furnico about your furniture request ' + r.ref + ' for ' + rangeText(r.from, r.to) + '.';
  const phone = !r.phone ? 'Not given' : [
    tel.length >= 10 ? h('a', { href: 'tel:' + (r.phone.trim().startsWith('+') ? '+' : '') + tel }, r.phone) : r.phone,
    wa ? ' ' : null,
    wa ? h('a', { href: 'https://wa.me/' + wa + '?text=' + encodeURIComponent(hello), target: '_blank', rel: 'noopener' }, 'Reply on WhatsApp') : null,
  ];
  const facts = h('dl', { class: 'facts' },
    fact('Phone', phone),
    fact('Days', rangeText(r.from, r.to) + ', ' + dayCount(days)),
    r.eventType ? fact('Event', r.eventType) : null,
    r.venue ? fact('Venue', r.venue) : null,
    r.notes ? fact('Notes', r.notes) : null,
    r.at ? fact('Sent', stampText(r.at) + (r.ids.length > 1 ? ', after ' + plural(r.ids.length - 1, 'earlier version', 'earlier versions') : '')) : null,
  );
  const table = h('table', { class: 'stocktable stocktable--lines' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Furniture'), h('th', { scope: 'col', class: 'num' }, 'Asked'), h('th', { scope: 'col', class: 'num' }, 'Free'))),
    h('tbody', null, f.lines.map((l) => h('tr', { class: l.ok ? null : 'is-short' },
      h('td', null, l.name + (l.known ? '' : ' (no longer on the list)')),
      h('td', { class: 'num' }, num(l.qty)),
      h('td', { class: 'num' }, l.known ? num(l.free) : '0')))),
    h('tfoot', null, h('tr', null, h('td', null, 'Total'), h('td', { class: 'num' }, num(f.pieces)), h('td', null, ''))),
  );
  const out = [facts, table];
  if (past) out.push(h('p', { class: 'ask' }, 'The first day of this request has passed. If it still stands, make it a booking and set the right days.'));
  else if (f.short || f.gone) out.push(h('p', { class: 'ask' }, 'Not everything asked for is free on these days. Make it a booking to change the quantities or the days, after talking to the customer.'));
  const busy = state.ui.rqBusy === r.id;
  const btn = (label, act, cls) => h('button', { class: 'btn ' + (cls || ''), type: 'button', disabled: busy, dataset: { act, id: r.id } }, label);
  const actions = h('div', { class: 'bk__actions' });
  if (canSave()) {
    if (state.ui.rqAsk === r.id) {
      out.push(h('p', { class: 'ask' }, 'Remove request ' + r.ref + '? It leaves this list for good. Nothing was held for it.'));
      actions.append(btn('Yes, remove it', 'remove-yes', 'btn--danger'), btn('Keep it', 'ask-no'));
    } else {
      actions.append(btn('Make it a booking', 'book', 'btn--primary'), btn('Remove', 'remove-ask', 'btn--danger'));
    }
  }
  const note = state.ui.rqNote[r.id];
  out.push(actions, h('p', { class: 'status' + (note ? ' is-error' : ''), role: 'status' }, note || ''));
  return out;
}

async function onClick(e) {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'toggle') {
    const id = t.closest('.bk').dataset.key;
    state.ui.rqOpen = state.ui.rqOpen === id ? '' : id;
    state.ui.rqAsk = '';
    bus.render();
    return;
  }
  const id = t.dataset.id;
  const r = state.requests.find((x) => x.id === id);
  if (!r) return;
  if (act === 'book') { startFromRequest(r); return; }
  if (act === 'remove-ask') { state.ui.rqAsk = id; state.ui.rqNote[id] = ''; bus.render(); return; }
  if (act === 'ask-no') { state.ui.rqAsk = ''; bus.render(); return; }
  if (act === 'remove-yes') {
    state.ui.rqBusy = id; state.ui.rqAsk = ''; state.ui.rqNote[id] = '';
    bus.render();
    try {
      await removeRequests(r.ids);
      state.ui.rqOpen = '';
    } catch (err) {
      if (err.code === 'denied') state.denied = true;
      state.ui.rqNote[id] = faultText(err);
    }
    state.ui.rqBusy = '';
    bus.render();
  }
}
