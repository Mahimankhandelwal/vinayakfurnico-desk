// Starts the desk: restores what was on screen, waits for a Google sign-in from someone on the team list,
// then connects to the shared data and keeps the page in step with it.
import { state, bus, restore, isView, liveCutoff, canSee, canSave, canAdmin, forget, forgetAll } from './state.js';
import { connect, watchAuth, signIn, signOut, watchItems, watchBookings, watchRequests, watchTeam, watchLedger, watchCatalog, recount, syncCatalog, faultText } from './store.js';
import { latestRequests, ledgerDrift, ledgerFloor, catalogDrift, num } from './logic.js';
import { text } from './dom.js';
import { forgetPhotos } from './pics.js';
import * as book from './view-book.js';
import * as requests from './view-requests.js';
import * as bookings from './view-bookings.js';
import * as calendar from './view-calendar.js';
import * as stock from './view-stock.js';
import * as team from './view-team.js';

const views = { book, requests, bookings, calendar, stock, team };
const el = {};
const TITLE = document.title;
let queued = false;
let gateBusy = false, gateNote = '', noticeBusy = false, noticeNote = '', lastGate = '';
let wipe = false; // the desk has just closed: every screen is drawn once more, empty

function draw() {
  queued = false;
  const open = canSee();
  if (open && state.view === 'team' && !canAdmin()) state.view = 'book';
  el.gate.hidden = open;
  el.tabs.hidden = !open;
  for (const v of Object.keys(views)) document.getElementById('view-' + v).hidden = !open || v !== state.view;
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.getAttribute('href') === '#' + state.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  el['tab-team'].hidden = !canAdmin();
  const waiting = open && state.requestsReady ? state.requests.length : 0;
  el['req-count'].hidden = !waiting;
  text(el['req-count'], waiting ? num(waiting) : '');
  document.title = (waiting ? '(' + waiting + ') ' : '') + TITLE;
  el.account.hidden = !state.user;
  text(el['account-email'], state.user ? state.user.email : '');
  drawNotice();
  if (open) views[state.view].render();
  else {
    // nothing of the account that just left may stay in the page, not even on the screens that are hidden
    if (wipe) {
      wipe = false;
      for (const v of Object.values(views)) { try { if (v.reset) v.reset(); v.render(); } catch { /* an empty screen is all that is needed */ } }
    }
    drawGate();
  }
}
bus.render = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(draw);
};
bus.go = (v) => {
  if (!isView(v)) return;
  state.view = v;
  if (location.hash !== '#' + v) { try { location.hash = v; } catch { /* the page still switches */ } }
  bus.render();
};

function drawNotice() {
  const n = el.notice;
  let msg = '', bad = false, act = '';
  const waiting = !state.itemsReady || !state.bookingsReady;
  if (!canSee()) msg = '';
  else if (state.conn === 'lost') { msg = 'The link to the booking data dropped. Reload the page to carry on. A booking you were filling in is kept on this device.'; bad = true; }
  else if (state.slow && waiting) msg = 'Still trying to reach the booking data. It loads by itself once the connection is back.';
  else if (state.cached && !waiting) msg = 'The connection dropped. What is on screen was loaded earlier and may be out of date. It catches up by itself once the connection is back.';
  else if (state.denied) msg = 'A save was refused for this account. Ask an owner to check that you are still on the team list.';
  else if ((state.drift || state.catDrift) && canSave()) {
    msg = noticeNote || (state.drift ? 'The stock figures the website shows are out of step with the bookings.' : 'The furniture the website shows is out of step with the furniture list.');
    bad = !!noticeNote;
    act = noticeBusy ? 'Recounting\u2026' : 'Recount now';
  }
  n.hidden = !msg;
  n.classList.toggle('notice--error', bad);
  text(el['notice-text'], msg);
  el['notice-act'].hidden = !act;
  el['notice-act'].disabled = noticeBusy;
  text(el['notice-act'], act);
}

const SIGNIN_ERRORS = {
  'popup-blocked': 'The browser blocked the Google window. Allow pop-ups for this page and press the button again.',
  'popup-closed': 'The Google window was closed before the sign-in finished.',
  network: 'No connection. Check the internet and try again.',
  domain: 'This web address has not been approved for sign-in yet. It has to be added in the database settings.',
  'provider-off': 'Google sign-in is not switched on for this database yet.',
  unsupported: 'This browser cannot open the Google sign-in. Open the page in Chrome or Safari.',
  disabled: 'This Google account has been switched off for the desk.',
};
function drawGate() {
  let title = 'Vinayak Furnico team desk', body = 'Checking who is signed in.', key = 'checking';
  const show = { signin: false, retry: false, swap: false, help: false };
  if (state.conn === 'none') {
    key = 'none'; title = 'The desk is not connected yet';
    body = 'This copy of the desk has not been given its database settings. Once the database is set up, the desk opens here with a Google sign-in.';
  } else if (state.auth === 'out') {
    key = 'out'; title = 'Team sign in';
    body = 'Sign in with the Google account that an owner has added to the team list.';
    show.signin = true; show.help = true;
  } else if (state.auth === 'noaccess') {
    key = 'noaccess'; title = 'This account is not on the team list';
    body = (state.user ? state.user.email : 'This account') + ' cannot open the desk yet. Ask an owner to add this address under Team, then check again.';
    show.retry = true; show.swap = true;
  } else if (state.auth === 'error') {
    key = 'error'; title = 'The desk could not be reached';
    body = 'Check the connection, then try again.';
    show.retry = true; show.swap = true;
  }
  text(el['gate-title'], title);
  text(el['gate-text'], body);
  el['gate-signin'].hidden = !show.signin;
  el['gate-signin'].disabled = gateBusy;
  text(el['gate-signin'], gateBusy ? 'Waiting for Google\u2026' : 'Sign in with Google');
  if (gateBusy) el['gate-signin'].setAttribute('aria-busy', 'true'); else el['gate-signin'].removeAttribute('aria-busy');
  el['gate-retry'].hidden = !show.retry;
  text(el['gate-retry'], key === 'noaccess' ? 'Check again' : 'Try again');
  el['gate-switch'].hidden = !show.swap;
  el['gate-help'].hidden = !show.help;
  el['gate-msg'].classList.toggle('is-error', !!gateNote);
  text(el['gate-msg'], key === 'out' ? gateNote : '');
  el.gate.setAttribute('aria-busy', key === 'checking' ? 'true' : 'false');
  // a change of what the gate says moves the focus to its heading, so it is read out
  if (lastGate && lastGate !== key && key !== 'checking') el['gate-title'].focus({ preventScroll: true });
  lastGate = key;
}

// ---- the shared data, only while someone on the team is signed in
let unsubs = [];
let slowTimer = 0, driftTimer = 0, catTimer = 0;
function stopData() {
  for (const u of unsubs) { try { u(); } catch { /* already stopped */ } }
  unsubs = [];
  clearTimeout(slowTimer); clearTimeout(driftTimer); clearTimeout(catTimer);
}
// Closes the desk after it has been open, and leaves nothing of that account behind.
function closeDesk() {
  stopData(); forgetAll(); forgetPhotos();
  noticeBusy = false; noticeNote = '';
  wipe = true;
}
function checkDrift() {
  clearTimeout(driftTimer);
  // the bookings and the ledger arrive on separate lines, so a difference only counts once it has lasted a few seconds
  driftTimer = setTimeout(() => {
    if (!canSee() || !state.itemsReady || !state.bookingsReady || state.ledger === undefined || state.cached) return;
    const live = Array.from(state.live.values());
    const off = state.ledger === null ? state.items.length > 0 : ledgerDrift(state.ledger, state.items, live, ledgerFloor());
    if (off !== state.drift) { state.drift = off; if (!off) noticeNote = ''; bus.render(); }
    checkCatalog();
  }, 4000);
}
// The website's list of pieces follows the furniture list. Every save of a piece writes the two together; when they
// still differ (the first visit after this was added, or a save from a desk left open on an older version) the
// catalogue is written again without anyone having to ask. Only so many times per visit and never in quick
// succession, so two desks can never keep overwriting each other; after that the notice offers the recount instead.
const CAT_TRIES = 6, CAT_GAP = 30000;
let catTries = 0, catLast = 0, catBusy = false;
function checkCatalog() {
  if (state.catalog === undefined) return;
  if (!catalogDrift(state.catalog, state.items)) {
    if (state.catDrift) { state.catDrift = false; if (!state.drift) noticeNote = ''; bus.render(); }
    return;
  }
  if (!canSave() || catBusy) return;
  if (catTries >= CAT_TRIES) { if (!state.catDrift) { state.catDrift = true; bus.render(); } return; }
  clearTimeout(catTimer);
  const wait = CAT_GAP - (Date.now() - catLast);
  if (catLast && wait > 0) { catTimer = setTimeout(checkDrift, wait); return; }
  catBusy = true; catLast = Date.now(); catTries++;
  // whether it went through or not, the lists are compared once more afterwards
  syncCatalog().catch(() => {}).then(() => { catBusy = false; clearTimeout(catTimer); catTimer = setTimeout(checkDrift, CAT_GAP); });
}
function startData() {
  stopData();
  slowTimer = setTimeout(() => { state.slow = true; bus.render(); }, 10000);
  // True when the answer came from the database itself. Until it has answered once, a list is not treated as known:
  // without a connection the first answer is an empty one made up on this device, and an empty desk would be a lie.
  const seen = (meta) => {
    if (meta && meta.fromCache) { state.cached = true; return false; }
    clearTimeout(slowTimer);
    state.slow = false; state.cached = false;
    return true;
  };
  const lost = (e) => {
    clearTimeout(slowTimer);
    // taken off the team list while the desk was open
    if (e && e.code === 'permission-denied') { closeDesk(); state.auth = 'noaccess'; state.role = ''; } else state.conn = 'lost';
    bus.render();
  };
  unsubs.push(watchItems((items, meta) => {
    if (!seen(meta) && !state.itemsReady) { bus.render(); return; }
    state.items = items; state.itemsReady = true;
    checkDrift(); bus.render();
  }, lost));
  unsubs.push(watchBookings(liveCutoff(), (list, meta) => {
    if (!seen(meta) && !state.bookingsReady) { bus.render(); return; }
    state.live = new Map(list.map((b) => [b.id, b]));
    state.bookingsReady = true;
    checkDrift(); bus.render();
  }, lost));
  unsubs.push(watchRequests((list, meta) => {
    if (meta && meta.fromCache && !state.requestsReady) return;
    state.requests = latestRequests(list); state.requestsReady = true; bus.render();
  }, lost));
  unsubs.push(watchLedger((led) => { state.ledger = led; checkDrift(); }, () => {}));
  unsubs.push(watchCatalog((cat) => { state.catalog = cat; checkDrift(); }, () => {}));
  if (state.role === 'owner') unsubs.push(watchTeam((list) => { state.team = list; bus.render(); }, () => {}));
}

function open() {
  if (!connect()) { state.conn = 'none'; bus.render(); return; }
  state.conn = 'ready';
  watchAuth((a) => {
    gateBusy = false;
    const wasOpen = state.auth === 'in';
    const sameUser = wasOpen && !!state.user && !!a.user && state.user.email === a.user.email;
    // the same account being looked up again while the desk is open changes nothing until the answer is in
    if (sameUser && (a.state === 'checking' || a.state === 'error')) return;
    if (a.state === 'in') {
      const same = sameUser && state.role === a.role;
      if (wasOpen && !sameUser) closeDesk(); // another account took over: start from a clean page
      state.user = a.user; state.role = a.role; state.auth = 'in'; gateNote = '';
      if (!same) { forget(); startData(); }
    } else {
      if (wasOpen) closeDesk(); else { stopData(); forget(); }
      state.auth = a.state; state.user = a.user || null; state.role = '';
    }
    bus.render();
  });
}

let started = false;
function start() {
  if (started) return;
  started = true;
  for (const id of ['gate', 'gate-title', 'gate-text', 'gate-signin', 'gate-retry', 'gate-switch', 'gate-msg', 'gate-help', 'tabs', 'tab-team', 'req-count',
    'account', 'account-email', 'sign-out', 'notice', 'notice-text', 'notice-act']) el[id] = document.getElementById(id);
  restore({});
  const fromHash = location.hash.slice(1);
  if (isView(fromHash)) state.view = fromHash;
  for (const v of Object.values(views)) v.init();
  window.addEventListener('hashchange', () => {
    const v = location.hash.slice(1);
    if (isView(v) && v !== state.view) { state.view = v; bus.render(); window.scrollTo(0, 0); }
  });
  el['gate-signin'].addEventListener('click', async () => {
    if (gateBusy) return;
    gateBusy = true; gateNote = '';
    bus.render();
    try { await signIn(); } catch (e) {
      gateBusy = false;
      gateNote = SIGNIN_ERRORS[e && e.code] || 'The sign-in did not go through. Try again.';
      bus.render();
    }
  });
  el['gate-retry'].addEventListener('click', () => location.reload());
  el['gate-switch'].addEventListener('click', () => { gateNote = ''; signOut().catch(() => {}); });
  el['sign-out'].addEventListener('click', () => { signOut().catch(() => {}); });
  el['notice-act'].addEventListener('click', async () => {
    if (noticeBusy) return;
    noticeBusy = true; noticeNote = '';
    bus.render();
    try { await recount(); state.drift = false; state.catDrift = false; } catch (e) { noticeNote = 'The recount did not go through. ' + faultText(e); }
    noticeBusy = false;
    checkDrift();
    bus.render();
  });
  document.documentElement.classList.add('js');
  draw();
  open();
}
start();
