// A month at a glance: how many bookings run on each day, which days have a piece fully out, and one day in detail.
import { state, bus, canSee, offline, activeItems, allBookings, liveCutoff } from './state.js';
import {
  today, addMonths, monthOf, monthGrid, monthTitle, monthStart, monthEnd, monthLoad, longDay, shortDay, usageByDay,
  isActive, overlaps, stage, linesSummary, rangeText, bookingNo, num, plural,
} from './logic.js';
import { h, sync, text, attr } from './dom.js';
import { fetchOverlapping } from './store.js';
import { showBooking } from './view-bookings.js';

const el = {};

export function init() {
  for (const id of ['cal-prev', 'cal-next', 'cal-today', 'cal-title', 'cal-body', 'cal-msg', 'day-title', 'day-bookings', 'day-stock', 'day-stock-body', 'day-empty']) el[id] = document.getElementById(id);
  el['cal-prev'].addEventListener('click', () => move(-1));
  el['cal-next'].addEventListener('click', () => move(1));
  el['cal-today'].addEventListener('click', () => { state.ui.calMonth = monthOf(today()); state.ui.calDay = today(); bus.render(); });
  el['cal-body'].addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (b) { state.ui.calDay = b.dataset.day; bus.render(); }
  });
  el['day-bookings'].addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (b) showBooking(b.dataset.open);
  });
}
function move(n) {
  const ym = addMonths(state.ui.calMonth, n);
  state.ui.calMonth = ym;
  if (monthOf(state.ui.calDay) !== ym) state.ui.calDay = ym === monthOf(today()) ? today() : monthStart(ym);
  bus.render();
  loadMonth(ym);
}
// Months that ended before the live set begins are read once, when first opened.
async function loadMonth(ym) {
  if (!canSee() || state.monthsLoaded.has(ym) || monthEnd(ym) >= liveCutoff()) return;
  state.monthsLoaded.add(ym);
  try {
    const got = await fetchOverlapping(monthStart(ym), monthEnd(ym));
    for (const b of got) state.older.set(b.id, b);
    text(el['cal-msg'], '');
  } catch {
    state.monthsLoaded.delete(ym);
    text(el['cal-msg'], 'This month did not load. Check the connection and open it again.');
  }
  bus.render();
}

export function reset() { text(el['cal-msg'], ''); }

export function render() {
  const ym = state.ui.calMonth, now = today();
  const see = canSee() && state.bookingsReady;
  const items = activeItems();
  const bookings = see ? allBookings() : [];
  const load = monthLoad(items, bookings, ym);
  text(el['cal-title'], monthTitle(ym));
  if (see) loadMonth(ym);

  sync(el['cal-body'], monthGrid(ym).map((week, i) => ({ key: ym + '-w' + i, week })), (r) => r.key,
    (r) => h('tr', null, r.week.map((d) => (d
      ? h('td', null, h('button', { class: 'cal__day', type: 'button', dataset: { day: d } },
        h('span', { class: 'cal__num num' }, String(+d.slice(8))),
        h('span', { class: 'cal__count num' })))
      : h('td', { class: 'cal__blank' })))),
    (node, r) => {
      const cells = node.children;
      r.week.forEach((d, i) => {
        if (!d) return;
        const b = cells[i].firstChild, info = load.get(d), count = b.querySelector('.cal__count');
        const n = see && info ? info.bookings : 0;
        attr(b, 'aria-pressed', d === state.ui.calDay ? 'true' : 'false');
        b.classList.toggle('cal__day--today', d === now);
        count.className = 'cal__count num' + (n ? (info.full ? ' cal__count--full' : ' cal__count--some') : '');
        text(count, n ? String(n) : '');
        attr(b, 'aria-label', longDay(d) + (see ? ', ' + (n ? plural(n, 'booking', 'bookings') + (info.full ? ', a piece is fully booked' : '') : 'nothing booked') : ''));
      });
    });

  // the chosen day
  const day = state.ui.calDay;
  text(el['day-title'], longDay(day));
  const running = bookings.filter((b) => isActive(b) && overlaps(b, day, day)).sort((a, b) => a.from.localeCompare(b.from) || a.no - b.no);
  sync(el['day-bookings'], running, (b) => b.id, (b) => h('article', { class: 'bk' },
    h('button', { class: 'bk__head', type: 'button', dataset: { open: b.id } },
      h('span', { class: 'bk__no num', dataset: { part: 'no' } }),
      h('span', { class: 'bk__name', dataset: { part: 'name' } }),
      h('span', { class: 'bk__dates', dataset: { part: 'dates' } }),
      h('span', { class: 'bk__sum', dataset: { part: 'sum' } }),
      h('span', { class: 'pill', dataset: { part: 'pill' } }))),
  (node, b) => {
    const part = (name) => node.querySelector('[data-part="' + name + '"]');
    const st = stage(b, now);
    text(part('no'), bookingNo(b.no));
    text(part('name'), b.name || 'No name');
    text(part('dates'), b.from === b.to ? 'This day only' : (b.from === day ? 'Goes out, back ' + shortDay(b.to) : b.to === day ? 'Comes back, out since ' + shortDay(b.from) : rangeText(b.from, b.to)));
    text(part('sum'), linesSummary(b));
    const pill = part('pill');
    pill.className = 'pill pill--' + st.tone;
    text(pill, st.label);
  });
  el['day-bookings'].hidden = !running.length;

  const used = usageByDay(bookings, day, day);
  const rows = items.filter((it) => used.has(it.id)).map((it) => ({ it, booked: used.get(it.id).get(day) || 0 }));
  sync(el['day-stock-body'], rows, (r) => r.it.id, () => h('tr', null, h('td', null), h('td', { class: 'num' }), h('td', { class: 'num' }, h('span', { class: 'pill' }))),
    (node, r) => {
      const free = r.it.qty - r.booked;
      text(node.children[0], r.it.name);
      text(node.children[1], num(r.booked) + ' of ' + num(r.it.qty));
      const pill = node.children[2].firstChild;
      pill.className = 'pill pill--' + (free <= 0 ? 'full' : 'ok');
      text(pill, free < 0 ? 'Short by ' + num(-free) : free === 0 ? 'Booked' : num(free) + ' free');
    });
  el['day-stock'].hidden = !rows.length;
  el['day-empty'].hidden = running.length > 0;
  text(el['day-empty'], offline() ? 'The bookings for this day show once the booking data can be reached.' : !state.bookingsReady ? 'Loading the bookings for this day.' : 'Nothing is booked on this day. Every piece is free.');
}
