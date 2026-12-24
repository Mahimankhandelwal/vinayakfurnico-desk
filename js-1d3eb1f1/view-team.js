// Who may open the desk. Only owners see this tab.
import { state, bus, canAdmin } from './state.js';
import { emailKey, looksLikeEmail } from './logic.js';
import { h, sync, text, attr } from './dom.js';
import { saveMember, removeMember, faultText } from './store.js';

const el = {};
let busy = '', ask = '', note = '', noteBad = false;
const ROLES = { owner: 'Do everything, as an owner', editor: 'Make and change bookings' };

export function init() {
  for (const id of ['team-form', 'team-email', 'team-role', 'team-email-help', 'team-msg', 'team-add', 'team-body']) el[id] = document.getElementById(id);
  el['team-form'].addEventListener('submit', add);
  el['team-email'].addEventListener('input', () => { bad(''); say('', false); });
  el['team-body'].addEventListener('click', onClick);
}
const say = (msg, isBad) => { note = msg; noteBad = !!isBad; text(el['team-msg'], msg); el['team-msg'].classList.toggle('is-error', !!isBad); };
function bad(msg) {
  text(el['team-email-help'], msg);
  el['team-email-help'].classList.toggle('is-error', !!msg);
  attr(el['team-email'], 'aria-invalid', msg ? 'true' : null);
  return !!msg;
}

export function reset() {
  busy = ''; ask = ''; note = ''; noteBad = false;
  el['team-form'].reset();
  bad('');
}

export function render() {
  const me = state.user ? emailKey(state.user.email) : '';
  const owners = state.team.filter((m) => m.role === 'owner').length;
  el['team-add'].disabled = busy === 'add';
  attr(el['team-add'], 'aria-busy', busy === 'add' ? 'true' : null);
  text(el['team-msg'], note);
  el['team-msg'].classList.toggle('is-error', noteBad);
  const body = el['team-body'];
  if (!state.team.length) {
    sync(body, [{ email: 'none' }], (m) => m.email, () => h('tr', null, h('td', { colspan: '2' }, h('p', { class: 'empty' }, 'The team list is loading.'))), null);
    return;
  }
  sync(body, state.team, (m) => m.email, (m) => h('tr', null,
    h('td', null, h('span', { class: 'stockitem__name', dataset: { part: 'email' } }), h('span', { class: 'stockitem__note', dataset: { part: 'role' } }),
      h('span', { class: 'stockitem__note', dataset: { part: 'who' } })),
    h('td', { class: 'num', dataset: { part: 'act' } })),
  (node, m) => {
    const part = (name) => node.querySelector('[data-part="' + name + '"]');
    const mine = m.email === me;
    text(part('email'), m.email);
    text(part('who'), mine ? 'This is you' : '');
    text(part('role'), ROLES[m.role]);
    const cell = part('act');
    // an owner cannot remove themselves, and the last owner stays
    const sig = [mine, m.role, owners, ask === m.email, busy === m.email].join('|');
    if (cell.dataset.sig === sig) return;
    cell.dataset.sig = sig;
    if (mine || (m.role === 'owner' && owners <= 1)) { cell.replaceChildren(); return; }
    const btn = (label, act, cls) => h('button', { class: 'btn btn--text ' + (cls || ''), type: 'button', disabled: busy === m.email, dataset: { act, email: m.email } }, label);
    cell.replaceChildren(...(ask === m.email
      ? [btn('Yes, remove', 'remove-yes'), document.createTextNode(' '), btn('Keep', 'ask-no')]
      : [btn('Remove', 'remove-ask')]));
    const first = cell.querySelector('button');
    if (first && ask === m.email) first.setAttribute('aria-label', 'Yes, remove ' + m.email);
    else if (first) first.setAttribute('aria-label', 'Remove ' + m.email);
  });
}

async function add(e) {
  e.preventDefault();
  if (busy || !canAdmin()) return;
  const email = emailKey(el['team-email'].value);
  if (bad(!email ? 'Write their Google account email.' : !looksLikeEmail(email) ? 'That does not look like an email address.' : '')) { el['team-email'].focus(); return; }
  const role = el['team-role'].value === 'owner' ? 'owner' : 'editor';
  const had = state.team.some((m) => m.email === email);
  busy = 'add'; say('', false);
  bus.render();
  try {
    await saveMember(email, role);
    el['team-email'].value = '';
    say(had ? email + ' is updated.' : email + ' is added. They can sign in now.', false);
  } catch (err) {
    say(err.code === 'denied' ? 'Only an owner can change the team list.' : faultText(err), true);
  }
  busy = '';
  bus.render();
}

async function onClick(e) {
  const t = e.target.closest('[data-act]');
  if (!t || busy) return;
  const email = t.dataset.email, act = t.dataset.act;
  if (act === 'remove-ask') { ask = email; say('', false); bus.render(); return; }
  if (act === 'ask-no') { ask = ''; bus.render(); return; }
  if (act === 'remove-yes') {
    busy = email; ask = '';
    bus.render();
    try {
      await removeMember(email);
      say(email + ' is removed and can no longer open the desk.', false);
    } catch (err) {
      say(err.code === 'denied' ? 'Only an owner can change the team list.' : faultText(err), true);
    }
    busy = '';
    bus.render();
  }
}
