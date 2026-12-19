import * as store from './store.js';
import * as G from './google.js';
import * as TS from './tripscan.js';
import { setupQuickAdd } from './quickadd.js';
import * as SG from './suggest.js';
import * as V from './vault.js';
import * as H from './home.js';
import * as PK from './packing.js';
import { evIcon } from './evicons.js';
import * as GR from './groceries.js';
import * as M from './modules.js';
import * as P from './projects.js';
import * as J from './journeys.js';
import * as W from './where.js';

// No family's names live in the code. Try-it-out mode starts with one person; a new family starts with
// the person who set it up, and everyone else is added on the Family tab.
const COLOURS = ['#2f6fde', '#d6336c', '#0f9b8e', '#e8780c', '#7a4fd6', '#c2410c', '#0e7490', '#4d7c0f'];
const DEF_MEMBERS = [{ id: 'p1', name: 'Me', color: COLOURS[0], role: '' }];
// A first name from a sign-in email, such as "sam.lee@…" → "Sam". Only a starting point: it can be changed.
const nameFromEmail = (e) => { const w = String(e || '').split('@')[0].split(/[^A-Za-z]+/).find((x) => x.length > 1); return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : 'Me'; };
const nextPersonId = () => { let n = 1; while (S.members.some((m) => m.id === 'p' + n)) n++; return 'p' + n; };
// To-do lists. Groceries used to be one of them; grocery items are still todos with list 'Groceries' (so
// nothing had to move in the database), but they now live on the Meals tab, not in To-dos.
const LISTS = ['Home', 'School', 'Errands'];
const GROC = 'Groceries';
const isGroc = (x) => !!x && !x.trip && x.list === GROC;
const COLS = store.COLS;
// mode: loading | local (this device only) | auth (signed out) | setup (no family yet) | db (shared)
const S = { members: DEF_MEMBERS.map((m) => ({ ...m })), events: [], todos: [], reminders: [], who: 'all', view: 'home', weekOff: 0, mode: 'loading', hh: null, user: null, authView: 'in', authMsg: '', authErr: '' };
try { S.who = localStorage.getItem('fh-who') || 'all'; } catch (e) {}
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtT = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return ((h + 11) % 12 + 1) + ':' + pad(m) + (h < 12 ? ' am' : ' pm'); };
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtD = (s) => { const d = parse(s); return DOW[d.getDay()].slice(0, 3) + ' ' + MON[d.getMonth()] + ' ' + d.getDate(); };
const mem = (id) => S.members.find((m) => m.id === id);
const ini = (n) => esc((n || '?').trim().charAt(0).toUpperCase());
const errText = (e) => String(e?.message || e || 'Something went wrong.');

/* ---------- storage: shared family data when signed in, this device otherwise ---------- */
function banner(msg) { const b = $('banner'); b.textContent = msg || ''; b.hidden = !msg; }
function useLocal() {
  S.mode = 'local';
  const j = store.loadLocal();
  for (const c of COLS) S[c] = Array.isArray(j[c]) ? j[c] : [];
  if (Array.isArray(j.members) && j.members.length) S.members = j.members;
  migrateReminders();
  banner('Try-it-out mode: changes are saved on this device only. Follow SETUP.md to turn on family logins and sharing.');
  render();
}
// Reminders are now to-dos with a due date and an optional time. Any reminder still saved the old way
// (or added by an older copy of the app) is turned into a to-do with the same id, keeping its date,
// time, people and trip, so nothing is lost and it is never shown twice.
function migrateReminders() {
  const old = S.reminders || []; if (!old.length) return;
  S.reminders = [];
  for (const r of old) {
    const { date, ...rest } = r;
    put('todos', { ...rest, list: r.list || (r.trip ? 'Trip' : 'Home'), due: date || '', time: date ? r.time || '' : '', created: r.created || Date.now() });
  }
}
const saveLocal = () => store.saveLocal({ events: S.events, todos: S.todos, reminders: S.reminders, members: S.members });

let unwatchHH = null, reloadT = null, pollT = null;
async function initStore() {
  if (!store.sb) { useLocal(); return; }
  if (/type=recovery/.test(location.hash + location.search)) S.authView = 'newpw';
  store.onAuth((event, session) => {
    if (event === 'PASSWORD_RECOVERY') { S.user = session?.user || null; S.mode = 'auth'; S.authView = 'newpw'; render(); return; }
    if (event === 'SIGNED_IN' && S.mode === 'auth' && S.authView !== 'newpw') afterSignIn(session);
    if (event === 'SIGNED_OUT') { stopWatching(); S.user = null; S.hh = null; S.mode = 'auth'; S.authView = 'in'; render(); }
  });
  const session = await store.getSession();
  if (!session) { S.mode = 'auth'; render(); return; }
  afterSignIn(session);
}
async function afterSignIn(session) {
  S.user = session.user;
  if (S.authView === 'newpw') { S.mode = 'auth'; render(); return; }
  try {
    const hh = await store.myHousehold();
    if (!hh) { S.mode = 'setup'; render(); return; }
    await openHousehold(hh);
  } catch (e) { S.mode = 'auth'; S.authErr = 'Couldn’t load your family: ' + errText(e); render(); }
}
async function openHousehold(hh) {
  S.hh = hh;
  if (Array.isArray(hh.members) && hh.members.length) S.members = hh.members.map((x) => ({ ...x }));
  Object.assign(S, await store.loadItems(hh.id));
  S.mode = 'db'; migrateReminders(); banner(''); render();
  QA.onReady();
  startGoogle();
  setTimeout(() => { if (!G.configured() || S.g.state !== 'ok') askClaudeForSuggestions(); }, 8000);
  stopWatching();
  unwatchHH = store.watchHousehold(hh.id, scheduleReload);
  pollT = setInterval(scheduleReload, 120000); // safety net if the live connection drops
}
function stopWatching() { if (unwatchHH) { try { unwatchHH(); } catch (e) {} unwatchHH = null; } clearInterval(pollT); }
function scheduleReload() { clearTimeout(reloadT); reloadT = setTimeout(reloadShared, 400); }
async function reloadShared() {
  if (S.mode !== 'db' || !S.hh) return;
  try {
    const hh = await store.myHousehold();
    if (hh) { S.hh = hh; if (Array.isArray(hh.members) && hh.members.length) S.members = hh.members.map((x) => ({ ...x })); }
    Object.assign(S, await store.loadItems(S.hh.id));
    migrateReminders(); banner(''); render();
  } catch (e) { banner('Can’t reach the family data right now. Showing what was last loaded.'); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { scheduleReload(); refreshGoogle(); } });

async function put(c, obj) {
  const i = S[c].findIndex((x) => x.id === obj.id), prev = i >= 0 ? S[c][i] : null; if (i >= 0) S[c][i] = obj; else S[c].push(obj);
  if (c === 'events') mealChanged(prev, obj);
  render();
  if (S.mode === 'db') { try { await store.putItem(S.hh.id, c, obj); } catch (e) { toast('Couldn’t save that. Check your connection.'); } } else saveLocal();
}
async function del(c, id, quiet) {
  const obj = S[c].find((x) => x.id === id); S[c] = S[c].filter((x) => x.id !== id);
  if (c === 'events' && obj) mealChanged(obj, null);
  render();
  if (S.mode === 'db') { try { await store.deleteItem(S.hh.id, id); } catch (e) { toast('Couldn’t delete that.'); } } else saveLocal();
  if (obj && !quiet) toast('Deleted “' + (obj.type === 'vault' ? vName(obj) : obj.type === 'meal' ? mealName(obj) || 'that' : obj.title || obj.text || 'that') + '”', () => put(c, obj));
}
async function saveMembers(m) {
  S.members = m; render();
  if (S.mode === 'db') { try { await store.saveHouseholdMembers(S.hh.id, m); } catch (e) { toast('Couldn’t save the family names.'); return; } } else saveLocal();
  toast('Family saved');
}
let tt; function toast(msg, undo) { $('toastMsg').textContent = msg; const u = $('toastUndo'); u.hidden = !undo; u.onclick = () => { undo && undo(); $('toast').hidden = true; }; $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => ($('toast').hidden = true), 5000); }

/* ---------- Google (read only): the family's shared accounts plus this person's own ---------- */
// g.state: off (not set up) | idle (not connected) | loading | ok | expired | err
const MAILQ_DEF = 'newer_than:14d -category:promotions -category:social (school OR appointment OR booking OR reminder OR invitation OR confirmed OR dentist OR doctor OR club OR party OR "parents evening")';
S.mailQ = MAILQ_DEF; try { S.mailQ = localStorage.getItem('fh-mailq') || MAILQ_DEF; } catch (e) {}
S.g = { state: !G.configured() ? 'off' : G.serverMode() || G.hasToken() ? 'loading' : G.wasConnected() ? 'expired' : 'idle', msg: '' };
S.mail = { items: null, at: 0 };
S.cal = { cals: null, ev: {}, at: 0 };
S.calSel = null; S.calMap = {};
S.calSeen = [];
try { S.calSel = JSON.parse(localStorage.getItem('fh-calsel') || 'null'); S.calMap = JSON.parse(localStorage.getItem('fh-calmap') || '{}') || {}; S.calSeen = JSON.parse(localStorage.getItem('fh-calseen') || '[]') || []; } catch (e) {}
let calRange = null, gTimer = null, gBusy = false;
function saveCalPrefs() { try { localStorage.setItem('fh-calsel', JSON.stringify(S.calSel)); localStorage.setItem('fh-calmap', JSON.stringify(S.calMap)); localStorage.setItem('fh-calseen', JSON.stringify(S.calSeen)); } catch (e) {} }
const calByDefault = (x) => x.primary || /family/i.test(x.summary || '');
function selectedCals() { const c = S.cal.cals || []; if (Array.isArray(S.calSel)) return c.filter((x) => S.calSel.includes(x.id)); return c.filter(calByDefault); }
// A newly connected account's main and "Family" calendars show straight away, even after ticking choices.
function noteNewCals() {
  const cals = S.cal.cals || [], seen = new Set(S.calSeen);
  const fresh = cals.filter((c) => !seen.has(c.id));
  if (!fresh.length) return;
  if (Array.isArray(S.calSel) && S.calSeen.length) for (const c of fresh) if (calByDefault(c) && !S.calSel.includes(c.id)) S.calSel.push(c.id);
  S.calSeen = [...seen, ...fresh.map((c) => c.id)]; saveCalPrefs();
}
function weekStart(off) { const n = new Date(), b = new Date(n.getFullYear(), n.getMonth(), n.getDate()); return addDays(b, -((b.getDay() + 6) % 7) + off * 7); }
function wantRange() { const a = weekStart(Math.min(0, S.weekOff)); const b = addDays(weekStart(Math.max(0, S.weekOff)), 7); if (calRange && a >= calRange[0] && b <= calRange[1]) return calRange; return [addDays(a, -7), addDays(b, 35)]; }
function gFail(e) { S.g = { state: G.isExpired(e) ? (G.serverMode() ? 'idle' : 'expired') : 'err', msg: G.isExpired(e) ? '' : errText(e) }; render(); }
function parseEvents(list, cal) {
  const out = [];
  for (const e of list || []) {
    if (e.status === 'cancelled') continue;
    if (Array.isArray(e.attendees) && e.attendees.some((a) => a && a.self && a.responseStatus === 'declined')) continue;
    const st = e.start || {}, en = e.end || {}; const link = String(e.htmlLink || '');
    const base = { src: 'g', rec: !!e.recurringEventId, gid: String(e.id || uid()), title: String(e.summary || '(busy)'), notes: String(e.location || ''), cal: String(cal.summary || 'Google'), calId: cal.id, link: link.startsWith('https://') ? link : '' };
    if (st.dateTime) { const a = new Date(st.dateTime), b = en.dateTime ? new Date(en.dateTime) : null; if (isNaN(a)) continue; out.push({ ...base, date: ymd(a), time: pad(a.getHours()) + ':' + pad(a.getMinutes()), end: b && !isNaN(b) && ymd(b) === ymd(a) ? pad(b.getHours()) + ':' + pad(b.getMinutes()) : '' }); }
    else if (st.date) { let d = parse(st.date); const last = en.date ? addDays(parse(en.date), -1) : d; for (let i = 0; d <= last && i < 31; i++, d = addDays(d, 1)) out.push({ ...base, date: ymd(d), time: '', end: '' }); }
  }
  return out;
}
async function loadCalEvents() {
  calRange = wantRange(); const ev = {};
  await Promise.all(selectedCals().map(async (c) => { ev[c.id] = parseEvents(await G.listEvents(c, calRange[0], calRange[1]), c); }));
  S.cal.ev = ev; S.cal.at = Date.now();
}
async function loadMail() { S.mail = { items: await G.searchMail(S.mailQ), at: Date.now() }; }
async function refreshGoogle() {
  if (!G.configured() || gBusy) return;
  if (G.serverMode() && S.mode !== 'db') return; // wait until signed in to Family Hub
  gBusy = true;
  try {
    if (!(await G.ready())) {
      const st = G.serverMode() ? 'idle' : G.wasConnected() ? 'expired' : 'idle';
      if (S.g.state !== st) { S.g = { state: st, msg: S.g.msg || '' }; render(); }
      return;
    }
    if (!S.cal.cals) { S.cal.cals = await G.listCalendars(); noteNewCals(); }
    await Promise.all([loadCalEvents(), loadMail(), loadAhead()]);
    S.g = { state: 'ok' }; render();
    setTimeout(askClaudeForSuggestions, 4000);
    setTimeout(scanMailJobs, 9000);
    setTimeout(() => { if (modOn('trips')) scanTrips(); }, 1500); // at most every few hours for the whole family, and only new emails
    clearInterval(gTimer); gTimer = setInterval(refreshGoogle, 600000);
  } catch (e) { gFail(e); } finally { gBusy = false; }
}
// Signed in: finish a Google connection that has just come back from Google's page, then load.
async function startGoogle() {
  if (!G.configured()) return;
  try { const r = await G.finishRedirect(); if (r) { S.cal.cals = null; toast(r.shared ? 'Family Google account connected. Everyone in the family will see it.' : 'Your Google account is connected. Only you will see it.'); } }
  catch (e) { S.g = { state: 'idle', msg: errText(e) }; render(); }
  refreshGoogle();
}
async function connectGoogle(shared) {
  try { await G.connect({ shared }); S.g = { state: 'loading' }; S.cal.cals = null; render(); refreshGoogle(); }
  catch (e) { S.g = { state: G.wasConnected() ? 'expired' : 'idle', msg: errText(e) }; render(); }
}
async function disconnectGoogle(id) {
  clearInterval(gTimer); S.g = { state: 'loading' }; S.cal = { cals: null, ev: {}, at: 0 }; S.mail = { items: null, at: 0 }; S.ahead = { ev: [], at: 0 }; render();
  try { await G.disconnect(id); } catch (e) { toast('Couldn’t fully disconnect Google: ' + errText(e)); }
  if (!G.serverMode()) { S.g = { state: 'idle' }; render(); return; }
  refreshGoogle();
}
function gEventsOn(d) { const k = ymd(d); const out = [], seen = new Set(); for (const c of selectedCals()) for (const e of (S.cal.ev[c.id] || [])) if (e.date === k && !seen.has(e.gid)) { seen.add(e.gid); const w = S.calMap[c.id]; const ev = { ...e, who: w && w !== 'all' ? [w] : [] }; if (forWho(ev)) out.push(ev); } return out; }
function gPrompt(what) {
  const g = S.g;
  if (g.state === 'off') return '<p class="note">Google ' + what + ' isn’t set up for this app yet. SETUP.md, step 5, explains how.</p>';
  if (g.state === 'idle') return (G.serverMode()
    ? '<p class="note">Show Google ' + what + ' here? It only reads. Connect the family’s Google account once and everyone sees it, or connect your own, which only you see. <button class="btn small ghost" data-gconnect="family">Connect family account</button> <button class="btn small ghost" data-gconnect="own">Connect my own</button></p>'
    : '<p class="note">Show your Google ' + what + ' here? It only reads. Only on this device. <button class="btn small ghost" data-gconnect="own">Connect Google</button></p>') + (g.msg ? '<p class="note err">' + esc(g.msg) + '</p>' : '');
  if (g.state === 'expired') return '<p class="note">Google needs a quick tap to keep showing your ' + what + '. <button class="btn small ghost" data-gconnect="1">Refresh Google</button></p>' + (g.msg ? '<p class="note err">' + esc(g.msg) + '</p>' : '');
  if (g.state === 'err') return '<p class="note">Couldn’t load Google ' + what + ' just now: ' + esc(g.msg) + ' <button class="btn small ghost" data-gretry="1">Try again</button></p>';
  return '';
}
function calNote() { return S.g.state === 'loading' || S.g.state === 'ok' ? '' : gPrompt('Calendar'); }
function mailHTML() {
  let h = '';
  if (S.g.state === 'loading' && !S.mail.items) return '<p class="empty">Checking your email…</p>';
  if (S.g.state !== 'ok' && S.g.state !== 'loading') h += gPrompt('email');
  const m = S.mail;
  if (m.items) {
    h += m.items.length ? '<ul class="items">' + m.items.map((x, i) => '<li class="it"><span class="tx">' + esc(x.subject) + '<span class="sn">' + (x.account ? '<span class="gtag">' + esc(x.account) + '</span> ' : '') + esc(x.from) + (x.snippet ? ' · ' + esc(x.snippet) : '') + '</span></span><div class="ma"><button class="btn small ghost" data-mailrem="' + i + '">+ To-do</button><button class="btn small ghost" data-mailev="' + i + '">+ Event</button>' + (x.url ? '<a class="btn small ghost" href="' + esc(x.url) + '" target="_blank" rel="noopener">Open</a>' : '') + '</div></li>').join('') + '</ul>' : '<p class="empty">No family emails in the last two weeks.</p>';
    if (m.at) h += '<p class="note">Checked ' + esc(new Date(m.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) + '</p>';
  }
  if (S.g.state !== 'off') h += '<details><summary class="note" style="cursor:pointer;min-height:32px">Change what to look for</summary><form id="mailForm"><input name="q" value="' + esc(S.mailQ) + '" aria-label="Gmail search"><div class="acts" style="justify-content:flex-start"><button class="btn small">Save</button><button type="button" class="btn small ghost" data-mailreset="1">Reset</button></div></form></details>';
  return h;
}
function openGDlg(e) { cur = null; df.innerHTML = '<h2>' + esc(e.title) + '</h2><p><b>' + esc(fmtD(e.date)) + '</b> ' + (e.time ? esc(fmtT(e.time)) + (e.end ? ' to ' + esc(fmtT(e.end)) : '') : 'All day') + '</p>' + (e.notes ? '<p>' + esc(e.notes) + '</p>' : '') + '<p class="note">From Google Calendar · ' + esc(e.cal) + '. Change it in Google Calendar.</p><div class="acts">' + (e.link ? '<a class="btn ghost" style="text-decoration:none;display:inline-flex;align-items:center" href="' + esc(e.link) + '" target="_blank" rel="noopener">Open in Google Calendar</a>' : '') + '<button type="button" class="btn" id="dCancel">Close</button></div>'; try { dlg.showModal(); } catch (x) { dlg.setAttribute('open', ''); } }
let gIndex = [];

/* ---------- helpers ---------- */
const whoArr = (x) => Array.isArray(x.who) ? x.who : (x.who && x.who !== 'all' ? [x.who] : []);
const forWho = (x) => S.who === 'all' || whoArr(x).length === 0 || whoArr(x).includes(S.who);
// A small round face with the person's initial (or the whole family's colours for everyone).
const face = (m) => (m ? '<span class="mav" style="background:' + esc(m.color) + '" aria-hidden="true">' + ini(m.name) + '</span>' : '<span class="mav all" aria-hidden="true"></span>');
const faceFor = (col, nm) => (col && !/var\(--fam\)/.test(col) ? face({ color: col, name: nm }) : face(null));
function whoTags(x) { const a = whoArr(x); if (!a.length) return '<span>' + face(null) + 'Everyone</span>'; return a.map((id) => { const m = mem(id); return m ? '<span>' + face(m) + esc(m.name) + '</span>' : ''; }).join(''); }
function firstColor(x) { const m = mem(whoArr(x)[0]); return m ? m.color : 'var(--fam)'; }
/* ---------- school: term dates live in one settings record (kind events, type terms) ---------- */
const REPEATS = [['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Every week'], ['schoolday', 'School days (term time)'], ['termweekly', 'Weekly in term time']];
const REPEAT_LABEL = { daily: 'daily', weekdays: 'weekdays', weekly: 'weekly', schoolday: 'school days', termweekly: 'weekly in term' };
const TERM_ID = 'school-terms';
const termsRec = () => S.events.find((e) => e.id === TERM_ID);
const breaks = () => (termsRec()?.breaks || []).filter((b) => b && b.start).map((b) => ({ ...b, end: b.end || b.start })).sort((a, b) => a.start.localeCompare(b.start));
const breakOn = (d) => { const k = ymd(d); return breaks().find((b) => b.start <= k && k <= b.end); };
const isSchoolRepeat = (e) => e.repeat === 'schoolday' || e.repeat === 'termweekly';
function saveBreaks(list) { put('events', { ...(termsRec() || {}), id: TERM_ID, type: 'terms', title: 'School term dates', breaks: list }); }
function breakTag(d) { if (!modOn('school')) return ''; const b = breakOn(d); return b ? (b.start === b.end ? b.name || 'No school' : (b.name || 'School holiday')) : ''; }

function occurs(e, d) {
  if (e.type && e.type !== 'trip') return false;
  const s = parse(e.date); if (d < s) return false; if (e.until && d > parse(e.until)) return false;
  const r = e.repeat || 'none';
  if (r === 'none') return ymd(d) === e.date;
  if (r === 'daily') return true;
  if (r === 'weekdays') return d.getDay() > 0 && d.getDay() < 6;
  if (r === 'weekly') return d.getDay() === s.getDay();
  if (r === 'schoolday') return d.getDay() > 0 && d.getDay() < 6 && !breakOn(d);
  if (r === 'termweekly') return d.getDay() === s.getDay() && !breakOn(d);
  return false;
}
const eventsOn = (d) => S.events.filter((e) => forWho(e) && occurs(e, d)).concat(gEventsOn(d), celebrationsOn(d), houseDatesOn(d)).sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
const optMembers = (sel, allLabel) => '<option value="all"' + (sel === 'all' || !sel ? ' selected' : '') + '>' + allLabel + '</option>' + S.members.map((m) => '<option value="' + esc(m.id) + '"' + (sel === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('');

/* ---------- header ---------- */
function tick() { const n = new Date(); $('dayName').textContent = DOW[n.getDay()]; $('dateLine').textContent = n.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }); $('clock').textContent = n.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); const bc = $('bclock'); if (bc) bc.textContent = $('clock').textContent; }
let lastDay = ymd(new Date());
setInterval(() => { tick(); const d = ymd(new Date()); if (d !== lastDay || S.view === 'board') { lastDay = d; render(); } }, 15000);
function renderChips() {
  S.members.slice(0, 4).forEach((m, i) => document.documentElement.style.setProperty('--m' + (i + 1), m.color));
  $('chips').innerHTML = '<button class="chip" data-who="all" aria-pressed="' + (S.who === 'all') + '">' + face(null) + 'Everyone</button>' +
    S.members.map((m) => '<button class="chip" data-who="' + esc(m.id) + '" aria-pressed="' + (S.who === m.id) + '">' + face(m) + esc(m.name) + '</button>').join('');
}

/* ---------- sign in and family setup ---------- */
function vAuth() {
  const a = S.authView, msg = S.authMsg ? '<p class="note">' + esc(S.authMsg) + '</p>' : '', err = S.authErr ? '<p class="err" role="alert">' + esc(S.authErr) + '</p>' : '';
  if (a === 'newpw') return '<div class="auth panel"><h2>Choose a new password</h2>' + err + '<form id="pwForm"><label for="a_p">New password</label><input id="a_p" type="password" name="password" minlength="8" autocomplete="new-password" required><div class="acts"><button class="btn">Save password</button></div></form></div>';
  if (a === 'reset') return '<div class="auth panel"><h2>Forgot your password?</h2><p class="note">We’ll email you a link to choose a new one.</p>' + msg + err + '<form id="resetForm"><label for="a_e">Email</label><input id="a_e" type="email" name="email" autocomplete="email" required><div class="acts"><button class="btn">Send link</button><button type="button" class="linkish" data-auth="in">Back to sign in</button></div></form></div>';
  const up = a === 'up';
  return '<div class="auth panel"><h2>' + (up ? 'Create your account' : 'Sign in to Family Hub') + '</h2><p class="note">' + (up ? 'Each grown-up (and older kid) can have their own login. Everyone sees the same family calendar and lists.' : 'Welcome back. This device will stay signed in.') + '</p>' + msg + err +
    '<form id="authForm" data-up="' + (up ? 1 : '') + '"><label for="a_e">Email</label><input id="a_e" type="email" name="email" autocomplete="email" required><label for="a_p">Password</label><input id="a_p" type="password" name="password" minlength="8" autocomplete="' + (up ? 'new-password' : 'current-password') + '" required>' +
    '<div class="acts"><button class="btn">' + (up ? 'Create account' : 'Sign in') + '</button></div></form>' +
    '<p>' + (up ? '<button class="linkish" data-auth="in">I already have an account</button>' : '<button class="linkish" data-auth="up">New here? Create an account</button><br><button class="linkish" data-auth="reset">Forgot password</button>') + '</p></div>';
}
function vSetup() {
  const err = S.authErr ? '<p class="err" role="alert">' + esc(S.authErr) + '</p>' : '';
  return '<div class="auth"><h2>Set up your family</h2><p class="note">Signed in as ' + esc(S.user?.email) + '. <button class="linkish" data-signout="1">Sign out</button></p>' + err +
    '<section class="panel" style="margin-top:16px"><h3>Joining your family?</h3><p class="note">Ask whoever set it up for the invite code. It’s on their Family tab.</p><form id="joinForm"><label for="j_c">Invite code</label><input id="j_c" name="code" autocomplete="off" autocapitalize="characters" required><div class="acts"><button class="btn">Join family</button></div></form></section>' +
    '<section class="panel" style="margin-top:16px"><h3>First one here?</h3><p class="note">Start a new family. You can change names and colours afterwards, then share the invite code.</p><form id="createForm"><label for="c_n">Family name</label><input id="c_n" name="name" value="Our family" required><div class="acts"><button class="btn">Start our family</button></div></form></section></div>';
}

/* ---------- views ---------- */
function evRow(e, d, now) {
  const today = ymd(d) === ymd(new Date()); let cls = 'ev';
  if (today && e.time) { const nm = now.getHours() * 60 + now.getMinutes(); const [sh, sm] = e.time.split(':').map(Number); const st = sh * 60 + sm; let en = st + 60; if (e.end) { const [eh, em] = e.end.split(':').map(Number); en = eh * 60 + em; } if (nm >= en) cls += ' past'; else if (nm >= st) cls += ' now'; }
  const act = e.src === 'g' ? 'data-gev="' + (gIndex.push(e) - 1) + '"' : 'data-edit="events" data-id="' + esc(e.id) + '"';
  return '<li class="' + cls + '" ' + act + ' style="--c:' + esc(firstColor(e)) + '" tabindex="0">' + evIcon(e) + '<div class="t">' + (e.time ? esc(fmtT(e.time)) : 'All day') + (e.end ? '<small>to ' + esc(fmtT(e.end)) + '</small>' : '') + '</div><div><div class="what">' + esc(e.title) + '</div><div class="who">' + whoTags(e) + (e.repeat && e.repeat !== 'none' && !e.type ? '<span>↻ ' + esc(REPEAT_LABEL[e.repeat] || e.repeat) + '</span>' : '') + (e.src === 'g' ? '<span class="gtag">Google · ' + esc(e.cal) + '</span>' : '') + (e.notes ? '<span>' + esc(e.notes) + '</span>' : '') + '</div></div></li>';
}
// A to-do can have a due date and, optionally, a time to be reminded at (what used to be a separate reminder).
const todoLate = (t) => { if (t.done || !t.due) return false; const n = new Date(), td = ymd(n); return t.due < td || (t.due === td && !!t.time && t.time < pad(n.getHours()) + ':' + pad(n.getMinutes())); };
const todoSort = (a, b) => ((a.due || '9') + (a.time || '')).localeCompare((b.due || '9') + (b.time || ''));
function todoItem(t, inTrip) {
  const td = ymd(new Date()), tm = ymd(addDays(new Date(), 1));
  const due = t.due ? '<span class="meta' + (todoLate(t) ? ' late' : '') + '">' + esc(t.due === td ? 'Today' : t.due === tm ? 'Tomorrow' : fmtD(t.due)) + (t.time ? ' ' + esc(fmtT(t.time)) : '') + '</span>' : '';
  return '<li class="it' + (t.done ? ' done' : '') + '"><input type="checkbox" data-tog="todos" data-id="' + esc(t.id) + '"' + (t.done ? ' checked' : '') + ' aria-label="Done"><span class="tx" data-edit="todos" data-id="' + esc(t.id) + '">' + esc(t.text) + '<span class="who">' + whoTags(t) + (inTrip === true ? '' : tripTag(t) + projTag(t)) + '</span></span>' + due + '<button class="x" data-del="todos" data-id="' + esc(t.id) + '" aria-label="Delete">×</button></li>';
}


// The Diary is the calendar: today and the days after it. Suggestions, to-dos, dates coming up, the next
// trip and dinner live on Home and in their own modules, so they aren't repeated here (REV-68).
function vToday() {
  const now = new Date(), d = new Date(now.getFullYear(), now.getMonth(), now.getDate()), td = ymd(d);
  const evs = eventsOn(d);
  let soon = '', lastTag = breakTag(d);
  for (let i = 1; i <= 6; i++) {
    const dd = addDays(d, i), l = eventsOn(dd), bt = breakTag(dd);
    // A holiday is named on its first day, not under every day of it.
    const tag = bt && bt !== lastTag ? ' <span class="htag">' + esc(bt) + '</span>' : ''; lastTag = bt;
    if (l.length || tag) soon += '<h3 class="daylabel">' + (i === 1 ? 'Tomorrow' : DOW[dd.getDay()] + ' ' + dd.getDate()) + tag + '</h3>' + (l.length ? '<ul class="sched">' + l.map((e) => evRow(e, dd, now)).join('') + '</ul>' : '');
  }
  return '<div class="grid2"><section class="sec"><div class="sechead"><h2>' + (S.who === 'all' ? 'Family diary' : esc(mem(S.who)?.name || '') + '’s diary') + '</h2><button class="btn" data-new="events" data-date="' + td + '">+ Event</button></div>' + calNote() + (breakTag(d) ? '<p class="note"><span class="htag">' + esc(breakTag(d)) + '</span> No school today.</p>' : '') +
    '<h3 class="daylabel">Today</h3>' + (evs.length ? '<ul class="sched">' + evs.map((e) => evRow(e, d, now)).join('') + '</ul>' : '<div class="panel"><p class="empty">Nothing on the calendar today.</p></div>') +
    (soon ? '<div>' + soon + '</div>' : '<p class="empty">Nothing else in the diary this week.</p>') + '</section>' +
    '<aside><section class="sec panel mail"><div class="sechead"><h2>From your email</h2></div><div id="mailBox">' + mailHTML() + '</div></section></aside></div>';
}
/* weekly planner: dinner and what's due, under each day's events */
function planExtras(d, k) {
  const ms = SLOTS.map(([sl, l]) => [sl, l, mealName(mealAt(k, sl))]).filter(([sl, , nm]) => nm || sl === 'dinner'), multi = ms.length > 1;
  const due = S.todos.filter((t) => t.due === k && !isGroc(t) && forWho(t)).sort(todoSort).map((t) => ['todos', t, t.text + (t.time ? ' · ' + fmtT(t.time) : '')]);
  let h = '<div class="wplan">' + (modOn('meals') ? '<div class="wsec"><span class="wlab">' + (multi ? 'Meals' : 'Dinner') + '</span>' + ms.map(([sl, l, nm]) => '<button class="wdin' + (nm ? '' : ' empty') + '" data-meal="' + k + '|' + sl + '">' + (nm ? (multi ? '<span class="wsl">' + l + '</span>' : '') + esc(nm) : awayTrip(k) ? 'Away' : 'Plan dinner') + '</button>').join('') + (packedOn(d).length ? '<span class="wpack">Packed lunch: ' + esc(packedOn(d).map((m) => m.name).join(', ')) + '</span>' : '') + '</div>' : '');
  if (due.length) h += '<div class="wsec"><span class="wlab">Due</span>' + due.map(([c, o, tx]) => '<label class="cb' + (o.done ? ' on' : '') + '"><input type="checkbox" data-tog="' + c + '" data-id="' + esc(o.id) + '"' + (o.done ? ' checked' : '') + '><span>' + esc(tx) + '</span></label>').join('') + '</div>';
  return h + '</div>';
}
function vWeek() {
  const n = new Date(), base = new Date(n.getFullYear(), n.getMonth(), n.getDate()); const start = addDays(base, -((base.getDay() + 6) % 7) + S.weekOff * 7); const td = ymd(base);
  let cols = ''; for (let i = 0; i < 7; i++) {
    const d = addDays(start, i), k = ymd(d); const l = eventsOn(d);
    cols += '<div class="wd' + (k === td ? ' today' : '') + '"><h3><span>' + DOW[d.getDay()].slice(0, 3) + ' <b>' + d.getDate() + '</b></span><button class="x" data-new="events" data-date="' + k + '" aria-label="Add event on ' + esc(fmtD(k)) + '">+</button></h3>' + (breakTag(d) ? '<span class="htag">' + esc(breakTag(d)) + '</span>' : '') +
      l.map((e) => '<button class="we" style="--c:' + esc(firstColor(e)) + '" ' + (e.src === 'g' ? 'data-gev="' + (gIndex.push(e) - 1) + '"' : 'data-edit="events" data-id="' + esc(e.id) + '"') + '><small>' + (e.time ? esc(fmtT(e.time)) : 'All day') + '</small>' + esc(e.title) + '</button>').join('') + planExtras(d, k) + '</div>';
  }
  const end = addDays(start, 6);
  return '<div class="sechead"><h2>' + MON[start.getMonth()] + ' ' + start.getDate() + ' to ' + MON[end.getMonth()] + ' ' + end.getDate() + '</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small ghost" data-wk="-1">← Prev</button><button class="btn small ghost" data-wk="0">This week</button><button class="btn small ghost" data-wk="1">Next →</button><button class="btn small" data-new="events" data-date="' + ymd(S.weekOff ? start : base) + '">+ Event</button></div></div>' + calNote() + '<div class="week">' + cols + '</div>';
}
// The To-dos tab can be narrowed to one category: a list name (Home, School…) or 'trip:<id>'.
S.todoCat = '';
const todoCatOf = (t) => (t.trip ? 'trip:' + t.trip : t.project ? 'proj:' + t.project : t.list || 'Home');
const upcomingTrips = () => { const td = ymd(new Date()); return trips().filter((t) => tripEnd(t) >= td); };
function vTodos() {
  const all = S.todos.filter((t) => !isPack(t) && !isGroc(t) && (!t.trip || tripById(t.trip)) && (!t.project || projById(t.project)));
  const lists = [...new Set([...LISTS, ...all.filter((t) => !t.trip && !t.project).map((t) => t.list || 'Home')])];
  const tripCats = trips().filter((t) => all.some((x) => x.trip === t.id) || S.todoCat === 'trip:' + t.id);
  const projCats = projects().filter((p) => all.some((x) => x.project === p.id && !x.done) || S.todoCat === 'proj:' + p.id);
  if (S.todoCat && !lists.includes(S.todoCat) && !tripCats.some((t) => 'trip:' + t.id === S.todoCat) && !projCats.some((p) => 'proj:' + p.id === S.todoCat)) S.todoCat = '';
  const cat = S.todoCat, sel = S.who === 'all' ? 'all' : S.who;
  const shown = all.filter((t) => forWho(t) && (!cat || todoCatOf(t) === cat));
  const now = new Date(), td = ymd(now), tm = ymd(addDays(now, 1)), sun = ymd(addDays(mondayOf(now), 6));
  const groups = [['Overdue', (t) => t.due && t.due < td], ['Today', (t) => t.due === td], ['Tomorrow', (t) => t.due === tm], ['Later this week', (t) => t.due > tm && t.due <= sun], ['Later', (t) => t.due > sun], ['No date', (t) => !t.due]];
  const open = shown.filter((t) => !t.done).sort(todoSort), done = shown.filter((t) => t.done);
  const tagCat = (t) => (cat || t.trip || t.project ? '' : '<span class="ltag">' + esc(t.list || 'Home') + '</span>');
  const row = (t) => todoItem(t, !!cat).replace('<span class="who">', '<span class="who">' + tagCat(t));
  const sec = (title, it, extra) => '<section class="panel tgroup' + (title === 'Overdue' ? ' overdue' : '') + '"><div class="sechead"><h3>' + title + ' <span class="meta">' + it.length + '</span></h3>' + (extra || '') + '</div><ul class="items">' + it.map(row).join('') + '</ul></section>';
  const body = groups.map(([title, f]) => { const it = open.filter(f); return it.length ? sec(title, it) : ''; }).join('') +
    (done.length ? sec('Done', done, '<button class="btn small ghost" data-clear="done">Clear done</button>') : '');
  const chip = (v, label) => '<button class="chip" data-tcat="' + esc(v) + '" aria-pressed="' + (cat === v) + '">' + label + '</button>';
  const catBar = '<div class="chips tcats">' + chip('', 'All') + lists.map((l) => chip(l, esc(l))).join('') + tripCats.map((t) => chip('trip:' + t.id, esc(t.title) + ' trip')).join('') + projCats.map((p) => chip('proj:' + p.id, esc(p.title))).join('') + '</div>';
  const curTrip = cat.startsWith('trip:') ? tripById(cat.slice(5)) : null;
  return '<div class="sechead"><h2>To-dos</h2></div>' + catBar +
    '<form class="add" id="addTodo"><input name="text" placeholder="Add a to-do…" required aria-label="To-do"><select name="list" aria-label="Category">' + lists.map((l) => '<option' + (cat === l ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + upcomingTrips().concat(curTrip && !upcomingTrips().includes(curTrip) ? [curTrip] : []).map((t) => '<option value="trip:' + esc(t.id) + '"' + (cat === 'trip:' + t.id ? ' selected' : '') + '>' + esc(t.title) + ' trip</option>').join('') + projects().filter((p) => !p.done || cat === 'proj:' + p.id).map((p) => '<option value="proj:' + esc(p.id) + '"' + (cat === 'proj:' + p.id ? ' selected' : '') + '>' + esc(p.title) + '</option>').join('') + '</select><select name="who" aria-label="For">' + optMembers(sel, 'Anyone') + '</select><input type="date" name="due" aria-label="Due date" title="Due"><input type="time" name="time" aria-label="Remind me at (optional)" title="Remind me at (optional)"><button class="btn">Add</button></form>' +
    (cat.startsWith('proj:') && projById(cat.slice(5)) ? '<p class="note"><a href="#project-' + esc(cat.slice(5)) + '">Open the project</a></p>' : '') + (curTrip ? '<p class="note">' + esc(fmtD(curTrip.date)) + (tripEnd(curTrip) !== curTrip.date ? ' to ' + esc(fmtD(tripEnd(curTrip))) : '') + ' · <a href="#trips">Trip plan</a></p>' : '') +
    '<div class="tgroups">' + (body || '<div class="panel"><p class="empty">' + (cat ? 'Nothing in this category yet.' : 'Nothing to do. Add a to-do above.') + '</p></div>') + '</div>' +
    // Suggestions come after the family's own list, so the list is what you see first (REV-68).
    (cat ? '' : sugPanel(sugFor(null).filter((s) => s.kind !== 'events'), { limit: 3 }));
}
/* ---------- links between modules ---------- */
// Each link shows only when both of its modules are on, and the data stays in the module that owns it.
//   School + Meals: packed-lunch days (set per child on School) show in the meal plan and the week, and
//                   offer the lunch-box basics for the shopping list.
//   Trips + Meals:  days the whole family is away show "Away" instead of asking for meals, and meals
//                   planned for those days are pointed out with a one-tap clear (their groceries go too).
//   House + Planner: renewal and expiry dates show in the diary, week and board on the day (Planner is
//                   always on, so this needs House only). Their to-dos were already suggested.
//   School + Planner: holidays and school routines were already in the diary.
const linkOn = (a, b) => modOn(a) && modOn(b);
// The whole family is away on k. The first and last days of a trip are travel days, so they still count
// as home days for meals.
function awayTrip(k) {
  if (!linkOn('trips', 'meals')) return null;
  const t = trips().find((x) => x.date < k && k < tripEnd(x)); if (!t) return null;
  const w = whoArr(t);
  return !w.length || S.members.every((m) => w.includes(m.id)) ? t : null;
}
const lunchDays = (id) => (termsRec()?.lunches || {})[id] || [];
// Who needs a packed lunch on day d: their packed-lunch weekday, in term time, and not away on a trip.
function packedOn(d) {
  if (!linkOn('school', 'meals')) return [];
  const wd = d.getDay(); if (wd === 0 || wd === 6 || breakOn(d)) return [];
  const t = tripOn(ymd(d));
  return S.members.filter((m) => lunchDays(m.id).includes(wd) && !(t && (!whoArr(t).length || whoArr(t).includes(m.id))));
}
function setLunch(id, wd, on) {
  const r = termsRec() || {}, l = { ...(r.lunches || {}) }, s = new Set(l[id] || []);
  if (on) s.add(wd); else s.delete(wd);
  l[id] = [...s].sort();
  put('events', { ...r, id: TERM_ID, type: 'terms', title: 'School term dates', breaks: r.breaks || [], lunches: l });
}
function weekLunches(mon) {
  const td = ymd(todayStart()), out = [];
  for (let i = 0; i < 7; i++) { const d = addDays(mon, i); if (ymd(d) < td) continue; for (const m of packedOn(d)) out.push({ m, d }); }
  return out;
}
const LUNCH_BASICS = ['Bread or wraps', 'Sandwich fillings', 'Fruit for lunch boxes', 'Lunch-box snacks'];
function lunchPanel(mon) {
  const l = weekLunches(mon), key = 'lunchgroc:' + ymd(mon);
  if (!l.length || (sugRec().done || []).includes(key)) return '';
  const by = S.members.map((m) => [m, l.filter((x) => x.m.id === m.id).map((x) => DOW[x.d.getDay()].slice(0, 3))]).filter(([, ds]) => ds.length).map(([m, ds]) => m.name + ' ' + ds.join(', ')).join(' · ');
  return '<div class="panel sec groc lunchp"><div><h3>' + l.length + (l.length === 1 ? ' packed lunch in ' : ' packed lunches in ') + esc(weekWord(mon)) + '</h3><p class="note">' + esc(by) + '. Add the lunch-box basics to Groceries?</p></div><div class="acts" style="margin:0"><button class="btn small" data-lunchgroc="' + ymd(mon) + '">Add them</button><button class="x" data-sugno="' + esc(key) + '" aria-label="Not needed" title="Not needed">×</button></div></div>';
}
function addLunchGroc(mon) {
  const have = new Set(openGroc().map((t) => normI(t.text))), added = [];
  for (const x of LUNCH_BASICS) if (!have.has(normI(x))) { const t = { id: uid(), text: x, list: GROC, who: [], due: '', done: false, created: Date.now(), lunch: mon }; added.push(t); put('todos', t); }
  markSuggestions(['lunchgroc:' + mon], true);
  toast(added.length ? added.length + ' lunch-box basics added to Groceries' : 'They’re already on the list', added.length ? () => added.forEach((t) => del('todos', t.id, true)) : null);
}
// Meals planned for days the whole family is away (from today on).
function awayMeals(mon) {
  const td = ymd(todayStart()), out = [];
  for (let i = 0; i < 7; i++) { const k = ymd(addDays(mon, i)); if (k < td || !awayTrip(k)) continue; for (const [s] of SLOTS) { const m = mealAt(k, s); if (m && mealName(m)) out.push(m); } }
  return out;
}
function awayPanel(mon) {
  const l = awayMeals(mon); if (!l.length) return '';
  const t = awayTrip(l[0].date);
  return '<div class="panel sec groc awayp"><div><h3>' + l.length + (l.length === 1 ? ' meal planned' : ' meals planned') + ' while you’re away</h3><p class="note">The whole family is on the ' + esc(t.title) + ' trip then. Clearing ' + (l.length === 1 ? 'it' : 'them') + ' takes ' + (l.length === 1 ? 'its' : 'their') + ' ingredients off Groceries too.</p></div><button class="btn small" data-clearaway="' + ymd(mon) + '">Clear ' + (l.length === 1 ? 'it' : 'them') + '</button></div>';
}
// House dates on the day itself, in the diary, the week and the board.
function houseDatesOn(d) {
  if (!modOn('house')) return [];
  const k = ymd(d);
  return vaultItems().filter((v) => !V.isCelebration(v) && forWho(v) && V.nextDate(v, d) === k).map((v) => {
    const c = V.catOf(v), verb = c.expires ? 'runs out' : c.renews ? 'renews' : 'due';
    const title = c.name === 'Car' && v.title ? c.label + ' ' + verb + ' · ' + v.title : vName(v) + ' ' + verb;
    return { id: v.id, title, date: k, time: '', end: '', who: whoArr(v), type: 'vault' };
  });
}
/* ---------- projects (Planner): a goal with its own to-dos, target date, notes and progress (see projects.js) ---------- */
S.projOpen = '';
const projects = () => S.events.filter(P.isProject).sort(P.projectSort);
const projById = (id) => (id ? S.events.find((e) => e.id === id && P.isProject(e)) : null);
function projTag(x) { const p = projById(x.project); return p ? '<a class="ttag" href="#project-' + esc(p.id) + '" title="Part of the project ' + esc(p.title) + '">' + esc(p.title) + '</a>' : ''; }
const projBar = (pr) => '<span class="hbar" role="img" aria-label="' + pr.done + ' of ' + pr.total + ' done"><span style="width:' + pr.pct + '%"></span></span>';
const projWho = (p) => (whoArr(p).length ? whoArr(p).map(mem).filter(Boolean).map((m) => m.name).join(', ') : 'Everyone');
const projWhen = (p) => (p.target ? 'By ' + fmtD(p.target) + ' · ' + P.targetWhen(p, ymd(new Date())) : 'No target date');
// Deleting a project takes its to-dos with it; Undo puts everything back.
function deleteProject(p) {
  const kids = S.todos.filter((x) => x.project === p.id);
  kids.forEach((x) => del('todos', x.id, true)); del('events', p.id, true);
  if (S.projOpen === p.id) location.hash = '#projects';
  toast(p.title + (kids.length ? ' and its ' + kids.length + (kids.length === 1 ? ' to-do' : ' to-dos') : '') + ' deleted', () => { put('events', p); kids.forEach((x) => put('todos', x)); });
}
// The project gaps for Home's "Worth thinking about": each says what's wrong and what to do.
function projectLook() {
  const td = ymd(new Date()), done = new Set(sugRec().done || []);
  return projects().flatMap((p) => P.projectGaps(p, S.todos, td)).filter((g) => !done.has(g.key))
    .map((g) => ({ ...g, when: 'Project', href: '#project-' + g.key.split(':')[1] }));
}
function vProjects() {
  const p = projById(S.projOpen);
  if (S.projOpen && p) return projectPage(p);
  const all = projects(), act = all.filter((x) => !x.done && forWho(x)), fin = all.filter((x) => x.done && forWho(x));
  const card = (x) => {
    const pr = P.progress(x, S.todos), next = P.projectTodos(x, S.todos).filter((t) => !t.done).sort(todoSort)[0], late = x.target && x.target < ymd(new Date()) && pr.open;
    return '<a class="panel proj" href="#project-' + esc(x.id) + '"><div class="sechead"><h3>' + esc(x.title) + '</h3><span class="meta' + (late ? ' late' : '') + '">' + esc(projWhen(x)) + '</span></div>' +
      '<p class="note">' + esc(projWho(x)) + ' · ' + esc(pr.total ? pr.done + ' of ' + pr.total + (pr.total === 1 ? ' to-do done' : ' to-dos done') : 'No steps yet') + '</p>' + projBar(pr) +
      (next ? '<p class="hnext"><b>Next:</b> ' + esc(next.text) + (next.due ? ' · ' + esc(fmtD(next.due)) : '') + '</p>' : '') + '</a>';
  };
  return '<div class="sechead"><h2>Projects</h2><button class="btn" data-newproj="1">+ Project</button></div>' +
    '<p class="note">A project is something bigger than one to-do, such as redoing the garden or planning a party. Its steps are ordinary to-dos, so they show in To-dos too.</p>' +
    (act.length ? '<div class="projs">' + act.map(card).join('') + '</div>' : '<div class="panel"><p class="empty">' + (all.length ? 'Nothing open right now.' : 'No projects yet. Start one with a name and, if there is one, a date it needs to be done by.') + '</p></div>') +
    (fin.length ? '<details style="margin-top:20px"><summary style="cursor:pointer;font-weight:600;min-height:44px">Finished (' + fin.length + ')</summary><ul class="items">' + fin.map((x) => '<li class="it"><a class="tx" href="#project-' + esc(x.id) + '">' + esc(x.title) + '<span class="sn">' + esc(P.progress(x, S.todos).total + ' to-dos') + '</span></a></li>').join('') + '</ul></details>' : '');
}
function projectPage(p) {
  const td = ymd(new Date()), pr = P.progress(p, S.todos), l = P.projectTodos(p, S.todos);
  const open = l.filter((t) => !t.done).sort(todoSort), done = l.filter((t) => t.done);
  const gaps = P.projectGaps(p, S.todos, td).filter((g) => g.rule !== 'steps');
  return '<p class="note"><a href="#projects">← All projects</a></p>' +
    '<div class="sechead"><div><h2>' + esc(p.title) + (p.done ? ' <span class="meta">Finished</span>' : '') + '</h2><p class="note">' + esc(projWhen(p)) + ' · ' + esc(projWho(p)) + '</p></div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small ghost" data-edit="events" data-id="' + esc(p.id) + '">Edit</button><button class="btn small' + (p.done || (pr.total && !pr.open) ? '' : ' ghost') + '" data-projdone="' + esc(p.id) + '">' + (p.done ? 'Reopen' : 'Mark finished') + '</button></div></div>' +
    '<section class="panel sec"><div class="hprog" style="grid-template-columns:1fr"><div><span class="meta">Progress</span><b>' + (pr.total ? pr.done + ' of ' + pr.total + (pr.total === 1 ? ' to-do done' : ' to-dos done') : 'No steps yet') + '</b>' + projBar(pr) + '</div></div></section>' +
    gaps.map((g) => '<section class="panel sec pgap"><p class="hsrc warn">Worth a look</p><h3>' + esc(g.title) + '</h3><p class="note">' + esc(g.sub) + '</p></section>').join('') +
    (p.notes ? '<section class="panel sec"><span class="wlab">Notes</span><p class="pnotes">' + esc(p.notes) + '</p></section>' : '') +
    '<form class="add" id="addPTodo" data-proj="' + esc(p.id) + '"><input name="text" placeholder="' + (l.length ? 'Add a step…' : 'First step, such as “Measure the garden”') + '" required aria-label="Step"><select name="who" aria-label="Who">' + '<option value="">Anyone</option>' + S.members.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>').join('') + '</select><input type="date" name="due" aria-label="Due (optional)"' + (p.target ? ' max="' + esc(p.target) + '"' : '') + '><button class="btn">Add</button></form>' +
    (open.length ? '<section class="panel tgroup"><div class="sechead"><h3>To do <span class="meta">' + open.length + '</span></h3></div><ul class="items">' + open.map((t) => todoItem(t, true)).join('') + '</ul></section>' : !l.length ? '<div class="panel"><p class="empty">Break it into steps. Two or three small to-dos are enough to get going, and each can have a day and a person.</p></div>' : '') +
    (done.length ? '<section class="panel tgroup"><div class="sechead"><h3>Done <span class="meta">' + done.length + '</span></h3></div><ul class="items">' + done.map((t) => todoItem(t, true)).join('') + '</ul></section>' : '');
}
function vFamily() {
  return '<div class="sechead"><h2>Your family</h2></div><p class="note">Add everyone in the family, change the names and pick a colour for each person, then press Save. A role such as Mum, Dad, Son or Daughter helps the briefing and what-to-wear tips. Kids don’t need their own login to appear here.</p><form id="famForm"><div class="fam">' +
    S.members.map((m, i) => '<div class="panel"><div style="display:flex;align-items:center;gap:10px"><span class="av" style="background:' + esc(m.color) + '">' + ini(m.name) + '</span><h3>Person ' + (i + 1) + '</h3>' + (S.members.length > 1 ? '<button type="button" class="linkish famdel" data-famdel="' + esc(m.id) + '">Remove</button>' : '') + '</div><label for="n' + i + '">Name</label><input id="n' + i + '" name="n' + i + '" value="' + esc(m.name) + '" required><div class="row2"><div><label for="r' + i + '">Role</label><input id="r' + i + '" name="r' + i + '" value="' + esc(m.role || '') + '"></div><div><label for="c' + i + '">Colour</label><input type="color" id="c' + i + '" name="c' + i + '" value="' + esc(m.color) + '"></div></div></div>').join('') +
    '</div><div class="acts" style="justify-content:flex-start"><button class="btn">Save family</button><button type="button" class="btn ghost" data-famadd="1">+ Add person</button></div></form>' +
    whereSettings() + celebrationsSettings() + modulesSettings() + accountSettings() + homeTownSettings() + calSettings() + deviceSettings();
}
/* week starts on Monday */
const mondayOf = (d) => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));

/* ---------- meals: a plan for each day, the groceries list and recipes ---------- */
// Recipes are items kind events, type recipe. A planned meal is type meal, one per day and slot. Dinner keeps
// the original id meal-YYYY-MM-DD, so dinners planned before there were slots need no change; breakfast, lunch
// and snacks are meal-YYYY-MM-DD-breakfast (and so on) with slot set.
// Groceries are todos with list 'Groceries'. Ones the app adds from a planned recipe carry auto: true and
// meals: [ids of the planned meals that need them]. When a meal is changed or cleared, an auto item no other
// meal needs is taken off again, unless it was ticked. Things typed in by hand are never removed by the app.
const SLOTS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['snacks', 'Snacks']];
const SLOT_LABEL = Object.fromEntries(SLOTS);
const SLOT_PH = { breakfast: 'Porridge, toast, eggs…', lunch: 'Sandwiches, soup, leftovers…', dinner: 'Takeaway, leftovers, eating out…', snacks: 'Fruit, crackers, yoghurt…' };
const mealId = (k, slot) => 'meal-' + k + (slot && slot !== 'dinner' ? '-' + slot : '');
const slotOf = (m) => (m && SLOT_LABEL[m.slot] ? m.slot : 'dinner');
const recipes = () => S.events.filter((e) => e.type === 'recipe').sort((a, b) => (a.title || '').localeCompare(b.title || ''));
const mealAt = (k, slot) => S.events.find((e) => e.id === mealId(k, slot));
const mealOn = (d, slot) => mealAt(ymd(d), slot);
const mealRecipe = (m) => (m && m.recipe ? S.events.find((e) => e.id === m.recipe) : null);
const mealName = (m) => (m ? (mealRecipe(m)?.title || m.title || '') : '');
const ingList = (r) => String(r?.ingredients || '').split('\n').map((x) => x.replace(/^[-*•\s]+/, '').trim()).filter(Boolean);
const tagList = (r) => String(r?.tags || '').split(',').map((x) => x.trim()).filter(Boolean);
const normI = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
const openGroc = () => S.todos.filter((t) => isGroc(t) && !t.done);
const autoGroc = () => homeSet().autoGroc !== false;
let mealOff = 0, recipeTag = '';
S.mealTab = 'plan';

// Keeps the Groceries list in step when a planned meal (or a planned recipe's ingredients) changes.
// Runs only on the device where the change was made, so the list is never filled twice.
function mealChanged(prev, obj) {
  const o = obj || prev; if (!o) return;
  const td = ymd(todayStart());
  if (o.type === 'recipe') {
    if (!prev || !obj) return;
    const a = ingList(prev), b = ingList(obj); if (a.join('\n') === b.join('\n')) return;
    let n = 0; for (const m of S.events.filter((e) => e.type === 'meal' && e.recipe === obj.id && e.date >= td)) n += syncGroc(m.id, a, b);
    if (n) toast(n + (n === 1 ? ' ingredient' : ' ingredients') + ' added to Groceries');
    return;
  }
  if (o.type !== 'meal') return;
  const n = syncGroc(o.id, prev ? ingList(mealRecipe(prev)) : [], obj && obj.date >= td ? ingList(mealRecipe(obj)) : []);
  if (n) toast(n + (n === 1 ? ' ingredient' : ' ingredients') + ' for ' + mealName(obj) + ' added to Groceries', () => { for (const x of ingList(mealRecipe(obj))) dropGrocPart(obj.id, normI(x)); });
}
// Auto grocery items add the same ingredient up across dishes: "500g beef mince" for Lasagne and
// "400g beef mince" for Chilli become one item "900g beef mince". Each item keeps one part per dish line
// ({m: meal id, l: the line, n: name, q: amount, u: unit}) so a dish's share can come off again on its own.
const grocKey = (t) => t.key || GR.keyOf(GR.parseIng(t.text).name);
const toPart = (m, x) => { const p = GR.parseIng(x); return { m, l: normI(x), n: p.name, q: p.q, u: p.u }; };
// Older auto items (from before amounts were added up) get parts from their own text.
const partsOf = (t) => t.parts || (t.meals || []).map((m) => toPart(m, t.text));
const withParts = (t, parts) => ({ ...t, parts, key: t.key || grocKey(t), meals: [...new Set(parts.map((p) => p.m))], text: GR.lineFor(parts) });
// Adds one dish line to the list. Returns true when it made a new item.
function addGrocPart(id, x) {
  const k = normI(x), key = GR.parseIng(x).key, open = openGroc();
  const hand = open.find((t) => !t.auto && normI(t.text) === k); // typed in by hand: just note the dish
  if (hand) { if (!(hand.meals || []).includes(id)) put('todos', { ...hand, meals: [...(hand.meals || []), id] }); return false; }
  const have = open.find((t) => t.auto && grocKey(t) === key);
  if (have) {
    const parts = partsOf(have); if (parts.some((p) => p.m === id && p.l === k)) return false;
    put('todos', withParts(have, [...parts, toPart(id, x)])); return false;
  }
  put('todos', withParts({ id: uid(), list: GROC, who: [], due: '', done: false, created: Date.now(), auto: true, key }, [toPart(id, x)]));
  return true;
}
// Takes one dish line off the list again, leaving the other dishes' amounts.
function dropGrocPart(id, k) {
  for (const t of openGroc().filter((x) => (x.meals || []).includes(id))) {
    if (!t.auto) { if (normI(t.text) === k) put('todos', { ...t, meals: t.meals.filter((x) => x !== id) }); continue; }
    const parts = partsOf(t), left = parts.filter((p) => !(p.m === id && p.l === k));
    if (left.length === parts.length) continue;
    if (!left.length) del('todos', t.id, true); else put('todos', withParts(t, left));
  }
}
function syncGroc(id, before, after) {
  const B = new Map(before.map((x) => [normI(x), x])), A = new Map(after.map((x) => [normI(x), x]));
  for (const k of B.keys()) if (!A.has(k)) dropGrocPart(id, k);
  if (!autoGroc()) return 0;
  let n = 0;
  for (const [k, x] of A) if (!B.has(k) && addGrocPart(id, x)) n++;
  return n;
}
// Is this dish line already counted on the open list?
function grocHas(id, x) {
  const k = normI(x);
  return openGroc().some((t) => (t.auto ? partsOf(t).some((p) => p.m === id && p.l === k) || (!t.parts && normI(t.text) === k) : normI(t.text) === k));
}
// Ingredients of the meals planned for a week (from today on) that aren't on the list yet, added up the same way.
function weekMissing(mon) {
  const td = ymd(todayStart()), out = new Map();
  for (let i = 0; i < 7; i++) {
    const k = ymd(addDays(mon, i)); if (k < td) continue;
    for (const [s] of SLOTS) {
      const m = mealAt(k, s);
      for (const x of ingList(mealRecipe(m))) {
        if (grocHas(m.id, x)) continue;
        const key = GR.parseIng(x).key; if (!out.has(key)) out.set(key, { lines: [], parts: [] });
        const g = out.get(key); if (g.parts.some((p) => p.m === m.id && p.l === normI(x))) continue;
        g.lines.push([m.id, x]); g.parts.push(toPart(m.id, x));
      }
    }
  }
  return [...out.values()].map((g) => ({ ...g, text: GR.lineFor(g.parts) }));
}
function addWeekToGroceries(mon) {
  const miss = weekMissing(mon);
  if (!miss.length) { toast('Groceries already has everything for these meals.'); return; }
  const before = new Map(openGroc().map((t) => [t.id, t]));
  let n = 0; for (const g of miss) for (const [id, x] of g.lines) if (addGrocPart(id, x)) n++;
  const changed = S.todos.filter((t) => isGroc(t) && (!before.has(t.id) || before.get(t.id) !== t));
  toast((n ? 'Added ' + n + (n === 1 ? ' item' : ' items') : 'Updated amounts') + ' on Groceries', () => changed.forEach((t) => (before.has(t.id) ? put('todos', before.get(t.id)) : del('todos', t.id, true))));
}
// Meals show 7 days from today, not from Monday, so a Friday isn't mostly days already gone (REV-68).
const mealStart = () => addDays(todayStart(), mealOff * 7);
const weekWord = (mon) => (mealOff === 0 ? 'the next 7 days' : 'the 7 days from ' + fmtD(ymd(mon)));
function vMeals() {
  const tab = S.mealTab, n = openGroc().length;
  const seg = '<div class="seg mtabs" role="group" aria-label="Meals">' + [['meals', 'plan', 'Plan'], ['groceries', 'groceries', 'Groceries' + (n ? ' <span class="cnt">' + n + '</span>' : '')], ['recipes', 'recipes', 'Recipes']].map(([h, v, l]) => '<a class="chip" href="#' + h + '" aria-pressed="' + (tab === v) + '">' + l + '</a>').join('') + '</div>';
  return '<div class="sechead"><h2>Meals</h2>' + seg + '</div>' + (tab === 'groceries' ? vGroceries() : tab === 'recipes' ? vRecipes() : vMealPlan());
}
function vMealPlan() {
  const today = todayStart(), td = ymd(today), mon = mealStart(), end = addDays(mon, 6);
  const used = new Set(S.events.filter((e) => e.type === 'meal' && e.slot && e.slot !== 'dinner' && e.date >= ymd(addDays(today, -30))).map((e) => e.slot));
  const allSlots = S.mealSlots || used.size > 0;
  const cards = [...Array(7)].map((_, i) => {
    const d = addDays(mon, i), k = ymd(d), pk = k >= td ? packedOn(d) : [], aw = awayTrip(k), tr = linkOn('trips', 'meals') ? tripOn(k) : null;
    // Past days, and days the family is away, only show what was planned. Breakfast, lunch and snacks show
    // when they're planned that day, when the family has planned them in the last month, or after
    // "Plan breakfast, lunch and snacks too" (REV-68).
    const shown = k < td || aw ? SLOTS.filter(([s]) => mealName(mealAt(k, s))) : SLOTS.filter(([s]) => s === 'dinner' || allSlots || mealName(mealAt(k, s)));
    return '<div class="wd meal' + (k === td ? ' today' : '') + (k < td ? ' past' : '') + '"><h3><span>' + DOW[d.getDay()].slice(0, 3) + ' <b>' + d.getDate() + '</b></span>' + (tr ? '<span class="htag">' + esc(tr.title) + '</span>' : '') + '</h3>' + (pk.length ? '<p class="mpack">Packed lunch · ' + esc(pk.map((m) => m.name).join(', ')) + '</p>' : '') + '<div class="mslots">' + (shown.length ? '' : '<p class="mnone">' + (aw ? 'Away' : 'Nothing planned') + '</p>') + shown.map(([s, l]) => {
      const m = mealAt(k, s), r = mealRecipe(m), nm = mealName(m);
      return '<div class="mslot' + (nm ? '' : ' mfree') + '"><span class="wlab">' + l + '</span>' + (nm
        ? '<button class="mealname" data-meal="' + k + '|' + s + '">' + esc(nm) + (r && tagList(r).length ? '<small>' + esc(tagList(r).join(' · ')) + '</small>' : '') + '</button>' + (r?.link ? '<a class="mlink" href="' + esc(r.link) + '" target="_blank" rel="noopener" aria-label="Open the ' + esc(nm) + ' recipe">↗</a>' : '')
        : '<button class="mealadd" data-meal="' + k + '|' + s + '" aria-label="Plan ' + l.toLowerCase() + ' for ' + esc(fmtD(k)) + '">+</button>') + '</div>';
    }).join('') + '</div></div>';
  }).join('');
  const n = openGroc().length, miss = weekMissing(mon).length;
  return '<div class="sechead mweek"><h3>' + MON[mon.getMonth()] + ' ' + mon.getDate() + ' to ' + MON[end.getMonth()] + ' ' + end.getDate() + '</h3><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small ghost" data-mwk="-1">← Prev</button><button class="btn small ghost" data-mwk="0">Today</button><button class="btn small ghost" data-mwk="1">Next →</button></div></div>' +
    '<div class="week">' + cards + '</div>' + (allSlots ? '' : '<p class="note"><button class="linkish" data-mslots="1">Plan breakfast, lunch and snacks too</button></p>') + awayPanel(mon) + lunchPanel(mon) +
    '<a class="panel sec groc" href="#groceries"><div><h3>Groceries</h3><p class="note">' + (n ? n + (n === 1 ? ' thing' : ' things') + ' to buy' : 'Nothing to buy yet') + (miss ? ' · ' + miss + ' for meals in ' + weekWord(mon) + ' not on the list' : autoGroc() ? ' · planned recipes add their ingredients' : '') + '</p></div><span class="btn small ghost">Open list</span></a>';
}
// Which planned meals a grocery item is for, such as "Lasagne Tue 500g, Chilli Fri 400g". Amounts are
// shown per dish only when the item adds up more than one dish.
function grocFor(t) {
  const meal = (id) => S.events.find((e) => e.id === id), lab = (m) => mealName(m) + ' ' + DOW[parse(m.date).getDay()].slice(0, 3);
  const parts = t.parts && t.auto ? t.parts.filter((p) => meal(p.m)) : null;
  if (parts && parts.length > 1) {
    const by = new Map();
    for (const p of parts.slice().sort((a, b) => meal(a.m).date.localeCompare(meal(b.m).date))) { const L = lab(meal(p.m)); if (!by.has(L)) by.set(L, []); by.get(L).push(p); }
    return [...by].map(([L, ps]) => { const a = GR.sumParts(ps).join(' + '); return L + (a ? ' ' + (/^[\d½⅓⅔¼¾]+$/.test(a) ? '×' + a : a) : ''); }).join(' · ');
  }
  const seen = new Set();
  return (t.meals || []).map(meal).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date))
    .map(lab).filter((x) => !seen.has(x) && seen.add(x)).join(', ');
}
function grocRow(t) {
  const f = grocFor(t);
  return '<li class="it' + (t.done ? ' done' : '') + '"><input type="checkbox" data-tog="todos" data-id="' + esc(t.id) + '"' + (t.done ? ' checked' : '') + ' aria-label="Got it"><span class="tx" data-edit="todos" data-id="' + esc(t.id) + '">' + esc(t.text) + (f ? '<span class="sn">For ' + esc(f) + '</span>' : '') + '</span><button class="x" data-del="todos" data-id="' + esc(t.id) + '" aria-label="Remove ' + esc(t.text) + '">×</button></li>';
}
function vGroceries() {
  const mon = mealStart(), miss = weekMissing(mon);
  const open = openGroc().sort((a, b) => (a.created || 0) - (b.created || 0)), got = S.todos.filter((t) => isGroc(t) && t.done);
  return '<form class="add addgroc" id="addGroc"><input name="text" placeholder="Add something to buy…" required aria-label="Something to buy" autocomplete="off"><button class="btn">Add</button></form>' +
    (miss.length ? '<div class="panel sec groc"><div><h3>' + miss.length + ' for meals in ' + weekWord(mon) + ' not on the list</h3><p class="note">' + esc(miss.slice(0, 6).map((x) => x.text).join(', ')) + (miss.length > 6 ? ' and ' + (miss.length - 6) + ' more' : '') + '</p></div><button class="btn small" data-groc="' + ymd(mon) + '">Add them</button></div>' : '') + lunchPanel(mon) +
    '<section class="panel sec"><div class="sechead"><h3>To buy <span class="meta">' + open.length + '</span></h3></div>' + (open.length ? '<ul class="items">' + open.map(grocRow).join('') + '</ul>' : '<p class="empty">Nothing to buy. Add things above, or plan meals from your recipes and their ingredients appear here.</p>') + '</section>' +
    (got.length ? '<section class="panel sec tgroup"><div class="sechead"><h3>Ticked <span class="meta">' + got.length + '</span></h3><button class="btn small ghost" data-clear="groc">Clear ticked</button></div><ul class="items">' + got.map(grocRow).join('') + '</ul></section>' : '') +
    '<div class="panel sec"><label class="switch"><input type="checkbox" data-autogroc="1"' + (autoGroc() ? ' checked' : '') + '> Add ingredients when a recipe is planned</label><p class="note">Ingredients a meal no longer needs come off again. Anything you type in yourself stays until you tick it or remove it.</p></div>';
}
function vRecipes() {
  const tags = [...new Set(recipes().flatMap(tagList))].sort();
  const rl = recipes().filter((r) => !recipeTag || tagList(r).includes(recipeTag));
  return '<div class="sechead"><h3>' + (recipes().length ? recipes().length + (recipes().length === 1 ? ' recipe' : ' recipes') : 'Recipes') + '</h3><button class="btn" data-newrecipe="1">+ Recipe</button></div>' +
    (tags.length ? '<div class="chips" style="margin:0 0 12px">' + ['', ...tags].map((t) => '<button class="chip" data-rtag="' + esc(t) + '" aria-pressed="' + (recipeTag === t) + '">' + esc(t || 'All') + '</button>').join('') + '</div>' : '') +
    (rl.length ? '<div class="lists">' + rl.map((r) => '<button class="panel recipe" data-edit="events" data-id="' + esc(r.id) + '"><h3>' + esc(r.title) + '</h3><p class="note">' + ingList(r).length + ' ingredients' + (tagList(r).length ? ' · ' + esc(tagList(r).join(', ')) : '') + '</p></button>').join('') + '</div>'
      : '<div class="panel"><p class="empty">No recipes yet. Add the family favourites with their ingredients, then plan them into the week.</p></div>');
}

/* ---------- suggested to-dos from the diary (see suggest.js) ---------- */
// One shared record (kind events, type suggester) remembers, for the whole family:
//   done    keys of suggestions someone added or dismissed. They are never offered again.
//   ai      Claude's ideas for unusual upcoming events, kept until the event has passed.
//   asked   events already sent to Claude, so none is read twice.
//   asking  when a device last asked Claude, so two devices don't ask at once.
const SUG_ID = 'suggester';
const sugRec = () => S.events.find((e) => e.id === SUG_ID) || {};
S.ahead = { ev: [], at: 0 }; // Google events for the next few weeks (wider than the calendar views)
S.sugAll = false; S.sgAi = store.sb ? null : false;
async function loadAhead() {
  if (Date.now() - S.ahead.at < 3600000) return;
  const from = new Date(); from.setHours(0, 0, 0, 0); const to = addDays(from, SG.TRIP_AHEAD + 1);
  const ev = [];
  await Promise.all(selectedCals().map(async (c) => { try { ev.push(...parseEvents(await G.listEventsWide(c, from, to), c)); } catch (e) { if (G.isExpired(e)) throw e; } }));
  S.ahead = { ev, at: Date.now() };
}
const tripOn = (k) => (modOn('trips') ? trips().find((t) => t.date <= k && k <= tripEnd(t)) : undefined);
// Every one-day event in the next few weeks, from the app and the chosen Google calendars.
function diaryOcc() {
  const n = new Date(), d0 = new Date(n.getFullYear(), n.getMonth(), n.getDate()), out = [];
  const local = S.events.filter((e) => !e.type && e.date);
  for (let i = 1; i <= SG.LOOK_AHEAD; i++) {
    const d = addDays(d0, i), k = ymd(d);
    for (const e of local) if (occurs(e, d)) out.push({ ...e, src: 'l', date: k, who: whoArr(e), rec: (e.repeat || 'none') !== 'none' });
  }
  const sel = new Set(selectedCals().map((c) => c.id));
  for (const e of S.ahead.ev) if (sel.has(e.calId)) { const w = S.calMap[e.calId]; out.push({ ...e, who: w && w !== 'all' ? [w] : [] }); }
  for (const e of out) { const t = SG.isTravel(e) && tripOn(e.date); if (t) e.trip = t.id; } // a flight during a trip belongs to it
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
function suggestions() {
  const r = sugRec();
  return SG.suggest({ today: new Date(), occ: diaryOcc(), trips: modOn('trips') ? trips() : [], ai: r.ai, mail: r.mail, skip: r.done, items: S.todos, vault: V.vaultSuggestions({ today: new Date(), vault: vaultVisible(), names: memNames }) });
}
const sugFor = (kind) => suggestions().filter((s) => (!kind || s.kind === kind) && forWho(s));
const cap1 = (x) => (x ? String(x).charAt(0).toUpperCase() + String(x).slice(1) : '');
function sugRow(s) {
  const td = ymd(new Date());
  if (s.src === 'mail' && s.kind === 'events') {
    const from = s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.why) + '</a>' : esc(s.why);
    return '<li class="it sug"><span class="tx">' + esc(s.text) + '<span class="sn">Not in your diary yet: ' + esc(fmtD(s.date)) + (s.time ? ', ' + esc(fmtT(s.time)) : '') + ' · from the email ' + from + '</span></span>' +
      '<button class="btn small" data-sugadd="' + esc(s.key) + '">Add to diary</button><button class="x" data-sugno="' + esc(s.key) + '" aria-label="Not needed" title="Not needed">×</button></li>';
  }
  if (s.src === 'mail') {
    const due = !s.date ? 'No date' : (s.late ? 'Was due ' + fmtD(s.date) + ', so do it today' : s.date === td ? 'Do it today' : 'Do it by ' + fmtD(s.date)) + (s.time ? ', ' + fmtT(s.time) : '');
    const from = s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.why) + '</a>' : esc(s.why);
    return '<li class="it sug"><span class="tx">' + esc(s.text) + '<span class="sn">' + esc(due) + ' · from the email ' + from + '</span>' + (s.trip ? '<span class="who">' + tripTag(s) + '</span>' : '') + '</span>' +
      '<button class="btn small" data-sugadd="' + esc(s.key) + '">Add</button><button class="x" data-sugno="' + esc(s.key) + '" aria-label="Not needed" title="Not needed">×</button></li>';
  }
  // Plain words (REV-68): "Time to do it. MOT for the Golf is due Tue Jan 12", not "To-do by today · …".
  // A reminder written for the night before ("Dentist tomorrow at 9:40") is shown without "tomorrow"
  // until that night, so it doesn't read as tomorrow on the wrong day.
  const early = s.time && s.date !== td, text = early ? s.text.replace(/ tomorrow\b/i, '') : s.text;
  const when = s.late ? 'Overdue, so do it today' : s.time ? 'Reminder ' + (s.date === td ? 'today' : fmtD(s.date)) + ' at ' + fmtT(s.time) : s.date <= td ? 'Time to do it' : 'Do it by ' + fmtD(s.date);
  const ev = (s.time ? 'for ' + fmtD(s.on) : s.sn ? s.sn + ' ' + fmtD(s.on) : s.text.toLowerCase().includes(String(s.why).toLowerCase().slice(0, 20)) ? 'on ' + fmtD(s.on) : s.why + ' is ' + fmtD(s.on)) + (s.before ? '. Best done before the ' + s.before + ' trip' : '');
  return '<li class="it sug"><span class="tx">' + esc(text) + '<span class="sn">' + esc(when) + '. ' + esc(cap1(ev)) + '</span>' + (s.who.length || s.trip ? '<span class="who">' + (s.who.length ? whoTags(s) : '') + tripTag(s) + '</span>' : '') + '</span>' +
    '<button class="btn small" data-sugadd="' + esc(s.key) + '">Add</button><button class="x" data-sugno="' + esc(s.key) + '" aria-label="Not needed" title="Not needed">×</button></li>';
}
function sugPanel(list, { limit, more } = {}) {
  if (!list.length || S.mode === 'loading') return '';
  const shown = S.sugAll ? list : list.slice(0, limit || 6), rest = list.length - shown.length;
  return '<section class="sec panel diarysug"><div class="sechead"><h2>Suggested</h2><span class="meta">From your diary, email and dates</span></div><ul class="items">' + shown.map(sugRow).join('') + '</ul>' +
    (rest > 0 ? '<button class="linkish" data-sugall="1">Show ' + rest + ' more</button>' : S.sugAll && list.length > (limit || 6) ? '<button class="linkish" data-sugall="1">Show fewer</button>' : '') + '</section>';
}
function markSuggestions(keys, on) {
  const r = sugRec(), done = new Set(r.done || []);
  keys.forEach((k) => (on ? done.add(k) : done.delete(k)));
  put('events', { ...r, id: SUG_ID, type: 'suggester', title: 'Suggestions', done: [...done].slice(-1500) });
}
function addSuggestion(key) {
  const s = suggestions().find((x) => x.key === key); if (!s) return;
  if (s.kind === 'events') { // an appointment from an email goes in the diary, not on the to-do list
    const ev = { id: uid(), title: s.text, date: s.date, time: s.time || '', end: '', who: s.who || [], repeat: 'none', notes: 'From the email “' + s.why + '”.' };
    put('events', ev); markSuggestions([key], true);
    toast('In the diary: ' + s.text + ', ' + fmtD(s.date) + (s.time ? ' ' + fmtT(s.time) : ''), () => { del('events', ev.id, true); markSuggestions([key], false); });
    return;
  }
  const base = { id: uid(), text: s.text, who: s.who, done: false, sug: s.key, ...(s.trip ? { trip: s.trip } : {}) };
  put('todos', { ...base, list: s.list || (s.trip ? 'Trip' : 'Home'), due: s.date, time: s.time || '', created: Date.now() });
  markSuggestions([key], true);
  toast('Added “' + s.text + '”');
}
function dismissSuggestion(key) {
  markSuggestions([key], true);
  toast('Won’t suggest that again', () => markSuggestions([key], false));
}
// Unusual one-off events (no built-in rule fits) go to Claude, a batch at a time, each event only once.
async function askClaudeForSuggestions() {
  if (S.mode !== 'db' || S.sgAi === false || S.sgBusy) return;
  const r0 = sugRec();
  if (Date.now() - (r0.asking || 0) < 1800000) return; // asked in the last half hour, from here or another device
  const events = SG.forClaude({ today: new Date(), occ: diaryOcc(), asked: r0.asked }).slice(0, 25);
  if (!events.length) return;
  S.sgBusy = true;
  put('events', { ...r0, id: SUG_ID, type: 'suggester', title: 'Suggestions', asking: Date.now() });
  try {
    const { data } = await store.sb.auth.getSession(); const tok = data.session?.access_token; if (!tok) return;
    const res = await fetch('/api/ai/suggest', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ events, today: ymd(new Date()), where: whereLines() }) });
    if (!res.ok) return; // out of AI reads this month, or Claude unavailable: the built-in rules carry on
    const j = await res.json().catch(() => ({}));
    if (!j.enabled) { S.sgAi = false; return; }
    const td = ymd(new Date()), date = Object.fromEntries(events.map((e) => [e.key, e.date]));
    const by = new Map();
    for (const s of j.suggestions || []) { if (!by.has(s.event)) by.set(s.event, []); if (by.get(s.event).length < 2) by.get(s.event).push({ kind: s.kind, text: s.text, days: s.days, time: s.time }); }
    const r = sugRec();
    const ai = (r.ai || []).filter((a) => a.d > td && !by.has(a.k)).concat([...by].map(([k, s]) => ({ k, d: date[k], s })));
    put('events', { ...r, id: SUG_ID, type: 'suggester', title: 'Suggestions', ai: ai.slice(-300), asked: [...new Set([...(r.asked || []), ...(j.read || [])])].slice(-1000) });
  } catch (e) { /* try again later */ } finally { S.sgBusy = false; }
}
// New emails are read once by Claude for jobs to do (forms, assessments, payments, documents to keep, replies).
// The shared record keeps the jobs found (mail), the emails already read (mailSeen) and when anyone last looked
// (mailAt). At most every few hours per family; each batch of up to 15 emails is one AI read.
const MAIL_JOBS_Q = 'newer_than:10d -category:promotions -category:social -category:forums -in:chats';
const MAIL_JOBS_EVERY = 3 * 3600000;
async function scanMailJobs() {
  if (S.mode !== 'db' || S.sgAi === false || S.mjBusy || S.g.state !== 'ok' || !G.hasToken()) return;
  const r0 = sugRec();
  if (Date.now() - (r0.mailAt || 0) < MAIL_JOBS_EVERY || Date.now() - (r0.mailScanning || 0) < 300000) return;
  S.mjBusy = true;
  put('events', { ...r0, id: SUG_ID, type: 'suggester', title: 'Suggestions', mailScanning: Date.now() }); // tells other devices a check is under way
  const read = [], found = [];
  let stopped = false;
  try {
    const seen = new Set(r0.mailSeen || []);
    const mail = (await G.bookingMail(MAIL_JOBS_Q, (k) => seen.has(k), 25)).filter((m) => !m.cached).sort((a, b) => a.at - b.at).slice(-30);
    const { data } = await store.sb.auth.getSession(); const tok = data.session?.access_token; if (!tok) return;
    const td = ymd(new Date()), up = (modOn('trips') ? trips() : []).filter((t) => tripEnd(t) >= td).map((t) => ({ id: t.id, title: t.title, date: t.date, until: tripEnd(t) }));
    for (let i = 0; i < mail.length; i += 15) {
      const part = mail.slice(i, i + 15);
      const res = await fetch('/api/ai/suggest', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ today: td, trips: up, where: whereLines(), emails: part.map((m) => ({ id: m.id, subject: m.subject, from: m.from, date: m.at ? ymd(new Date(m.at)) : '', text: (TS.htmlToText(m.html) || m.text).slice(0, 4000) })) }) });
      if (!res.ok) { stopped = true; break; } // out of AI reads this month, or Claude unavailable: try again later
      const j = await res.json().catch(() => ({}));
      if (!j.enabled) { S.sgAi = false; stopped = true; break; }
      read.push(...(j.read || []));
      const info = Object.fromEntries(part.map((m) => [m.id, m]));
      const by = new Map();
      for (const x of j.jobs || []) { if (!by.has(x.email)) by.set(x.email, []); if (by.get(x.email).length < 3) by.get(x.email).push({ kind: x.kind || 'todo', text: x.text, date: x.date, time: x.time, trip: x.trip }); }
      for (const [k, list] of by) found.push({ k, d: info[k]?.at ? ymd(new Date(info[k].at)) : td, subj: String(info[k]?.subject || '').slice(0, 120), url: info[k]?.url || '', s: list });
    }
  } catch (e) { stopped = true; } finally {
    const r = sugRec(), old = ymd(addDays(new Date(), -45)), gone = ymd(addDays(new Date(), -7));
    // Keep jobs until their deadline is a week gone, or six weeks for jobs with no date.
    const keep = (r.mail || []).filter((m) => (m.s || []).some((x) => (x.date ? x.date >= gone : m.d >= old)));
    put('events', { ...r, id: SUG_ID, type: 'suggester', title: 'Suggestions', mail: [...keep, ...found].slice(-200), mailSeen: [...new Set([...(r.mailSeen || []), ...read])].slice(-1500), mailAt: stopped && !read.length ? Date.now() - MAIL_JOBS_EVERY + 3600000 : Date.now(), mailScanning: 0 }); // after a hiccup, try again in an hour
    S.mjBusy = false;
  }
}

/* ---------- trips: type trip, date..until shown as all-day on the calendar; packing items are to-dos with a trip id ---------- */
const trips = () => S.events.filter((e) => e.type === 'trip' && e.date).sort((a, b) => a.date.localeCompare(b.date));
const tripEnd = (t) => (t.until && t.until >= t.date ? t.until : t.date);
// Trip planning: a trip's to-dos are ordinary to-dos with a trip id, so they are the same items as in
// the main To-dos list (tick one anywhere, it's ticked everywhere).
// Packing items are to-dos with list "Packing" and stay on the trip only.
// Each destination gets its own colour, picked from hues that read well behind white text.
const TRIP_HUES = [[12, 335], [205, 250], [262, 305], [172, 215], [332, 282], [26, 352], [228, 192]];
const tripHue = (t) => { let h = 0; for (const c of String(t?.title || '')) h = (h * 31 + c.charCodeAt(0)) % 9973; const [a, b] = TRIP_HUES[h % TRIP_HUES.length]; return a + ';--h2:' + b; };
const tripById = (id) => (id ? S.events.find((e) => e.id === id && e.type === 'trip') : null);
const isPack = (x) => !!x.trip && (x.list || 'Packing') === 'Packing';
const tripTodos = (t) => S.todos.filter((x) => x.trip === t.id && !isPack(x));
function tripTag(x) { const t = tripById(x.trip); return t ? '<a class="ttag" href="#trips" title="Part of the ' + esc(t.title) + ' trip">' + esc(t.title) + ' trip</a>' : ''; }
// Common jobs before a trip, offered as one-tap to-dos (due a few days before) until they've been added.
// [to-do, days before the trip, only when flying, only when abroad]
const TRIP_JOBS = [['Check in online', 1, true], ['Book airport parking or a lift', 7, true], ['Travel insurance', 14, false, true], ['Get some currency', 5, false, true], ['Check passports are in date', 30, false, true], ['Arrange pet or plant care', 7], ['Download tickets and boarding passes', 2]];
// A flight is named, or there's a flight number such as BA 1234 or U2 8001.
const tripFlying = (t) => /\bflight|\bfly|airport|airways|airlines/i.test(t.bookings || '') || /\b(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{2,4}\b/.test(t.bookings || '') || (t.srcKeys || []).some((k) => String(k).startsWith('flight'));
// Is the trip abroad? true or false once the place is found on the map (packing.js), otherwise true if
// it involves a flight, ferry or Eurostar, and null when there's no way to tell. A UK break such as
// Center Parcs then gets no passport check or currency (REV-68).
function tripAbroad(t) {
  ensurePackWx(t);
  const p = S.pk[t.id] || {};
  if (p.place?.cc && p.home?.cc) return p.place.cc !== p.home.cc;
  return tripFlying(t) || /ferry|eurostar/i.test(t.bookings || '') ? true : null;
}
const nextTrip = () => { if (!modOn('trips')) return null; const td = ymd(new Date()); return trips().find((t) => tripEnd(t) >= td); };
function tripWhen(t) {
  const td = parse(ymd(new Date())), a = parse(t.date), b = parse(tripEnd(t)), n = Math.round((a - td) / 864e5), len = Math.round((b - a) / 864e5) + 1;
  if (n > 1) return 'in ' + n + ' days'; if (n === 1) return 'tomorrow';
  if (td <= b) return 'day ' + (Math.round((td - a) / 864e5) + 1) + ' of ' + len; return 'done';
}
/* ---------- trip finder: trips from booking emails and calendar events (see tripscan.js) ---------- */
// New bookings are saved as trips by themselves, for the family to edit or delete like any other trip.
// One shared record (kind events, type tripfinder) remembers, for the whole family:
//   seen      booking keys already turned into (or added to) a trip. They are never added again, so a trip
//             someone deleted, or a booking someone removed, stays gone.
//   mail      email ids already read, so no device fetches or sends them to Claude again.
//   bookings  the bookings found so far (upcoming ones), so a booking that arrives later (the flight home,
//             a hotel) joins the trip it belongs to.
//   at        when anyone last checked. Checks happen at most every few hours, and only read new emails.
const FINDER_ID = 'trip-finder';
const TF_EVERY = 6 * 3600000;
const finderRec = () => S.events.find((e) => e.id === FINDER_ID);
S.tf = { at: 0, busy: false, err: '', ai: null };
if (!store.sb) S.tf.ai = false; // Claude reading needs the app's own server (signed-in mode)
const norm1 = (v) => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]+/g, '');
const hash = (str) => { let h = 5381; for (const ch of String(str)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0; return h.toString(36); };
const BOOKING_FIELDS = ['key', 'kind', 'start', 'end', 'arr', 'at', 'from', 'to', 'place', 'name', 'no', 'ref', 'line', 'travellers', 'who', 'src', 'url'];
const slim = (b) => Object.fromEntries(BOOKING_FIELDS.filter((k) => b[k] !== undefined && b[k] !== '' && !(Array.isArray(b[k]) && !b[k].length)).map((k) => [k, b[k]]));
async function aiRead(emails) {
  const { data } = await store.sb.auth.getSession(); const tok = data.session?.access_token; if (!tok) return null;
  const r = await fetch('/api/trips/read', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ emails }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 429) return null; // this month's AI reads are used up: carry on without Claude, try again later
  if (!r.ok) throw new Error(j.error || 'Couldn’t read booking emails (' + r.status + ').');
  return j;
}
async function scanTrips(force) {
  if (S.tf.busy || S.g.state !== 'ok' || !G.hasToken() || S.mode === 'loading' || S.mode === 'auth' || S.mode === 'setup') return;
  const rec0 = finderRec() || {};
  if (!force && Date.now() - Math.max(rec0.at || 0, S.tf.at || 0) < TF_EVERY) return;
  if (!force && Date.now() - (rec0.scanning || 0) < 120000) return; // another device is checking right now
  S.tf.busy = true; S.tf.err = ''; if (S.view === 'trips') render();
  if (S.mode === 'db') put('events', { ...rec0, id: FINDER_ID, type: 'tripfinder', title: 'Trip finder', scanning: Date.now() }); // tells other devices a check is under way
  try {
    const mailDone = new Set(rec0.mail || []);
    const mail = await G.bookingMail(TS.MAIL_QUERY, (k) => mailDone.has(k), 40);
    const found = [], cancelled = [], read = [], waiting = [];
    for (const m of mail) {
      if (m.cached) continue;
      const r = TS.bookingsFromData(TS.structuredData(m.html));
      if (r.bookings.length || r.cancelled.length) { found.push(...r.bookings.map((b) => ({ ...b, src: 'mail', url: m.url }))); cancelled.push(...r.cancelled); read.push(m.id); }
      else waiting.push(m);
    }
    // Emails without booking data: Claude reads each one once, in batches of ten (each batch is one AI read).
    if (waiting.length && store.sb && S.tf.ai !== false) {
      for (let i = 0; i < waiting.length && i < 30; i += 10) {
        const part = waiting.slice(i, i + 10);
        const j = await aiRead(part.map((m) => ({ id: m.id, subject: m.subject, from: m.from, date: m.at ? ymd(new Date(m.at)) : '', text: (TS.htmlToText(m.html) || m.text).slice(0, 8000) })));
        if (!j) break;
        S.tf.ai = !!j.enabled; if (!j.enabled) break;
        const r = TS.bookingsFromAI(j.bookings || []);
        const url = Object.fromEntries(part.map((m) => [m.id, m.url]));
        found.push(...r.bookings.map((b) => ({ ...b, src: 'mail', url: url[b.email] || '' }))); cancelled.push(...r.cancelled);
        read.push(...part.map((m) => m.id));
      }
    }
    const today = new Date(), td = ymd(today), from = addDays(today, -14), to = addDays(today, 400);
    const cal = (await Promise.all(selectedCals().map(async (c) => { try { return TS.bookingsFromCalendar(await G.listEventsWide(c, from, to), c.summary, c.id); } catch (e) { if (G.isExpired(e)) throw e; return []; } }))).flat();
    // Who is travelling: names on the booking that match the family's first names, or the person a calendar belongs to.
    const byName = (n) => { const f = norm1(n); return S.members.find((m) => f && norm1(m.name) === f.split(' ')[0]); };
    for (const b of cal) { const w = S.calMap[b.calId]; b.who = w && w !== 'all' ? [w] : []; }
    for (const b of found) b.who = [...new Set((b.travellers || []).map(byName).filter(Boolean).map((m) => m.id))];

    // Everything known so far, newest copy of each booking winning; cancelled ones and long-past ones dropped.
    const rec = finderRec() || rec0;
    const gone = new Set(cancelled), keep = ymd(addDays(today, -60));
    const byKey = new Map((rec.bookings || []).map((b) => [b.key, b]));
    for (const b of found) byKey.set(b.key, slim(b));
    const stored = [...byKey.values()].filter((b) => !gone.has(b.key) && (b.end || b.start) >= keep).slice(-400);
    const seen = new Set([...(rec.seen || []), ...(rec.dismissed || [])]);
    const sugg = TS.suggestions(TS.groupTrips([...stored, ...cal.filter((b) => !gone.has(b.key))], td), trips(), [...seen]);
    const added = [], updated = [];
    for (const s of sugg) {
      s.add.forEach((b) => seen.add(b.key));
      // Part of a trip someone deleted: leave it deleted.
      if (s.kind === 'new' && s.items.some((b) => !s.add.includes(b) && seen.has(b.key))) continue;
      if (s.kind === 'new') { const t = TS.applySuggestion(s, () => 'trip-auto-' + hash(s.add[0].key)); t.auto = true; put('events', t); added.push(t.title); }
      else { put('events', TS.applySuggestion(s)); updated.push(s.trip.title); }
    }
    put('events', { ...(finderRec() || rec), id: FINDER_ID, type: 'tripfinder', title: 'Trip finder', seen: [...seen].slice(-2000), mail: [...new Set([...(rec.mail || []), ...read])].slice(-1000), bookings: stored, at: Date.now(), scanning: 0, dismissed: undefined });
    S.tf.at = Date.now();
    if (added.length || updated.length) toast([added.length ? 'New ' + (added.length > 1 ? 'trips' : 'trip') + ' from your bookings: ' + added.join(', ') + '.' : '', updated.length ? 'Bookings added to ' + updated.join(', ') + '.' : ''].filter(Boolean).join(' '));
  } catch (e) { S.tf.err = G.isExpired(e) ? '' : errText(e); }
  finally { S.tf.busy = false; render(); }
}
function tfHTML() {
  const tf = S.tf, at = Math.max(finderRec()?.at || 0, tf.at || 0);
  if (S.g.state !== 'ok') return S.g.state === 'loading' ? '' : '<div class="panel finder"><p class="note">Connect Google and trips from your booking emails and calendar are added here by themselves.</p>' + gPrompt('email and calendar') + '</div>';
  const when = at ? 'Last checked ' + esc(new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : '';
  return '<div class="finder quiet"><p class="note">' + (tf.busy ? 'Checking for new bookings…' : 'New flights, hotels and other bookings in your email and calendar are added as trips automatically. ' + when + ' · <button class="linkish" data-tfscan="1">Check now</button>') + '</p>' + (tf.err ? '<p class="note err">' + esc(tf.err) + '</p>' : '') + '</div>';
}
// The trip's own to-dos. They're the same items as in the main To-dos list.
function tripPlan(t, trav) {
  const td = tripTodos(t).sort((a, b) => (a.done - b.done) || todoSort(a, b));
  // A job counts as done or planned if a trip to-do has all its main words ("Online check-in" = "Check in online").
  const words = (x) => String(x).toLowerCase().replace(/[^a-z]+/g, ' ').split(' ').filter((w) => w.length > 3);
  const mine = td.map((x) => new Set(words(x.text)));
  const flying = tripFlying(t), abroad = tripAbroad(t) === true;
  const jobs = TRIP_JOBS.filter(([txt, , fly, away]) => !mine.some((w) => words(txt).every((x) => w.has(x))) && (!fly || flying) && (!away || abroad));
  const who = '<select name="who" aria-label="For"><option value="">Anyone</option>' + trav.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>').join('') + '</select>';
  const left = td.filter((x) => !x.done).length;
  return '<div class="plan">' +
    '<div><div class="sechead"><span class="wlab">To-dos · ' + (td.length ? left + ' left' : 'none yet') + '</span></div>' +
      '<form class="add addtt" data-trip="' + esc(t.id) + '"><input name="text" placeholder="Book parking, get currency…" required aria-label="To-do">' + who + '<input type="date" name="due" aria-label="Due" max="' + esc(tripEnd(t)) + '"><input type="time" name="time" aria-label="Remind me at (optional)" title="Remind me at (optional)"><button class="btn">Add</button></form>' +
      (td.length ? '<ul class="items">' + td.map((x) => todoItem(x, true)).join('') + '</ul>' : '') +
      (jobs.length ? '<div class="jobs"><span class="note">Often needed:</span> ' + jobs.map(([txt, days]) => '<button class="chip" data-tjob="' + esc(t.id) + '" data-text="' + esc(txt) + '" data-days="' + days + '">+ ' + esc(txt) + '</button>').join('') + '</div>' : '') + '</div>' +
    '</div>';
}
/* ---------- packing suggestions (see packing.js) ---------- */
// Worked out on this device from who's going, how long for, where to and the weather there. Dismissed
// suggestions are kept on the trip (packNo) so they don't come back; added ones carry their key (sug).
S.pk = {}; S.pkOpen = {};
document.addEventListener('toggle', (e) => { const d = e.target; if (d.classList?.contains('psug')) S.pkOpen[d.dataset.ptrip] = d.open; }, true);
const PK_TTL = { forecast: 6 * 3600000, 'last-year': 7 * 864e5, none: 864e5 };
function ensurePackWx(t) {
  const sig = [t.title, t.date, tripEnd(t), homeSet().town?.lat || ''].join('|'), lk = 'fh-pack:' + t.id;
  const cur = S.pk[t.id];
  if (cur && cur.sig === sig && (cur.state === 'loading' || Date.now() - cur.at < 600000)) return;
  try { const c = JSON.parse(localStorage.getItem(lk) || 'null'); if (c && c.sig === sig && Date.now() - c.at < PK_TTL[c.wx ? c.wx.src : 'none']) { S.pk[t.id] = { ...c, state: 'ok' }; return; } } catch (e) {}
  S.pk[t.id] = { state: 'loading', sig, at: Date.now(), place: cur?.sig === sig ? cur.place : null, home: null, wx: cur?.sig === sig ? cur.wx : null };
  (async () => {
    const home = await PK.homePlace(homeSet().town).catch(() => null);
    const place = await PK.findPlace(t).catch(() => null);
    const wx = place ? await PK.tripWeather(place, t).catch(() => null) : null;
    const r = { sig, at: Date.now(), place, home, wx };
    try { localStorage.setItem(lk, JSON.stringify(r)); } catch (e) {}
    S.pk[t.id] = { ...r, state: 'ok' }; if (S.view === 'trips' || S.view === 'home') render();
  })();
}
// Ready to go: the few things that make or break a trip, ticked off from what the app already knows (REV-70).
function tripReady(t) {
  const td = ymd(new Date()), trav = whoArr(t).length ? whoArr(t).map(mem).filter(Boolean) : S.members, out = [];
  const abroad = tripAbroad(t) === true, flying = tripFlying(t), tt = tripTodos(t), has = (re) => tt.filter((x) => re.test(x.text));
  out.push(t.bookings ? { ok: 1, text: 'Bookings saved' } : { bad: 1, text: 'No bookings saved yet' });
  if (abroad && modOn('house')) {
    const pl = (S.pk[t.id] || {}).place, rule = H.passportRule(pl, tripEnd(t)), pps = vaultItems().filter((v) => v.cat === 'passport');
    const bad = [], none = [];
    for (const m of trav) {
      const v = pps.find((x) => whoArr(x).includes(m.id)); if (!v) { none.push(m.name); continue; }
      const st = V.vaultStatus(v, todayStart());
      if (st.next < t.date || (rule && st.next < rule.need)) bad.push(m.name);
    }
    out.push(bad.length ? { bad: 1, text: H.list(bad) + '’s passport ' + (bad.length > 1 ? 'dates don’t' : 'date doesn’t') + ' work for this trip', href: '#house' } : none.length ? { text: 'No passport date saved for ' + H.list(none), href: '#house' } : { ok: 1, text: 'Passports valid' + (rule ? ' for ' + rule.country : '') });
  }
  if (flying) {
    const fl = homeFlights().filter((f) => f.tripId === t.id), plans = jPlans();
    if (fl.length) out.push(fl.every((f) => plans[f.key]) ? { ok: 1, text: 'Getting to the airport planned' } : { text: 'Getting to ' + J.airportName(fl[0]) + ' not planned yet', href: '#home' });
    const ci = has(/check.?in/i);
    out.push(ci.length && ci.every((x) => x.done) ? { ok: 1, text: 'Checked in' } : { text: 'Online check-in' + (ci[0]?.due ? ' · ' + fmtD(ci[0].due) : '') });
  }
  if (abroad) { const ins = has(/insurance/i); out.push(ins.length && ins.every((x) => x.done) ? { ok: 1, text: 'Travel insurance' } : { text: 'Travel insurance not sorted' }); }
  const n = Math.round((parse(t.date) - parse(td)) / 864e5);
  if (n <= 7) { const pk = S.todos.filter((x) => x.trip === t.id && isPack(x)); out.push(pk.length && pk.every((x) => x.done) ? { ok: 1, text: 'All packed' } : { text: pk.some((x) => x.done) ? 'Packing started' : 'Packing not started' }); }
  return out;
}
function readyHTML(t) {
  if (tripEnd(t) < ymd(new Date())) return '';
  const l = tripReady(t), ok = l.filter((x) => x.ok).length;
  const mark = (x) => '<span class="rmark ' + (x.ok ? 'ok' : x.bad ? 'bad' : 'todo') + '" aria-label="' + (x.ok ? 'Done' : x.bad ? 'Problem' : 'Not done yet') + '">' + (x.ok ? '✓' : x.bad ? '!' : '') + '</span>';
  return '<div class="ready"><span class="wlab">Ready to go · ' + ok + ' of ' + l.length + '</span><ul>' + l.sort((a, b) => (b.bad || 0) - (a.bad || 0) || (a.ok || 0) - (b.ok || 0)).map((x) => '<li>' + mark(x) + (x.href ? '<a href="' + esc(x.href) + '">' + esc(x.text) + '</a>' : esc(x.text)) + '</li>').join('') + '</ul></div>';
}
function packSugs(t, trav) {
  const p = S.pk[t.id] || {};
  const sugs = PK.suggestPacking(t, { trav, place: p.place, home: p.home, wx: p.wx });
  return PK.stillToAdd(sugs, S.todos.filter((x) => x.trip === t.id && isPack(x)), t.packNo);
}
// Packing ideas show up two weeks before a trip, not months ahead. Things everyone needs (underwear,
// pyjamas…) are one row for everyone instead of the same list repeated per person (REV-68).
const PACK_AHEAD = 14;
function packRows(list, trav) {
  const ids = trav.map((m) => m.id), by = new Map();
  for (const s of list) { if (!s.who) continue; const k = s.key.split(':')[0]; if (!by.has(k)) by.set(k, []); by.get(k).push(s); }
  const everyone = [...by].filter(([, l]) => trav.length > 1 && ids.every((id) => l.some((x) => x.who === id)) && new Set(l.map((x) => x.text)).size === 1).map(([k, l]) => ({ group: k, text: l[0].text, why: l[0].why, n: l.length }));
  const inGroup = new Set(everyone.map((g) => g.group));
  return { everyone, rest: list.filter((s) => !s.who || !inGroup.has(s.key.split(':')[0])) };
}
function packSugHTML(t, trav, groups, hasItems) {
  if (tripEnd(t) < ymd(new Date())) return '';
  ensurePackWx(t);
  const ahead = Math.round((parse(t.date) - todayStart()) / 864e5);
  if (ahead > PACK_AHEAD) return '<p class="note">Packing ideas from the weather and who’s going show up 2 weeks before, on ' + esc(fmtD(ymd(addDays(parse(t.date), -PACK_AHEAD)))) + '.</p>';
  const p = S.pk[t.id] || {}, list = packSugs(t, trav);
  if (!list.length) return '';
  const where = p.place ? p.place.name + (p.wx ? ' · ' + PK.weatherLine(p.wx) : p.state === 'loading' ? ' · checking the weather…' : '') : p.state === 'loading' ? 'Checking the weather…' : 'Couldn’t place “' + t.title + '” on the map, so there’s no weather. Name the trip after the town or city.';
  const { everyone, rest } = packRows(list, trav);
  const chip = (s) => '<span class="pchip"' + (s.why ? ' title="' + esc(s.why) + '"' : '') + '><button class="pa" data-padd="' + esc(s.key) + '" data-trip="' + esc(t.id) + '">+ ' + esc(s.text) + '</button><button class="pn" data-pno="' + esc(s.key) + '" data-trip="' + esc(t.id) + '" aria-label="Not needed: ' + esc(s.text) + '">×</button></span>';
  const gchip = (g) => '<span class="pchip"' + (g.why ? ' title="' + esc(g.why) + '"' : '') + '><button class="pa" data-padd="' + esc(g.group) + '" data-pgroup="1" data-trip="' + esc(t.id) + '">+ ' + esc(g.text) + '</button><button class="pn" data-pno="' + esc(g.group) + '" data-pgroup="1" data-trip="' + esc(t.id) + '" aria-label="Not needed: ' + esc(g.text) + '">×</button></span>';
  const row = (col, nm, chips) => '<div class="psrow"><h4>' + faceFor(col, nm) + ' ' + esc(nm) + '</h4><div class="pchips">' + chips + '</div></div>';
  const rows = (everyone.length ? row('var(--fam)', 'Everyone, one each', everyone.map(gchip).join('')) : '') + groups.map(([id, nm, col]) => {
    const mine = rest.filter((s) => s.who === id); if (!mine.length) return '';
    return row(col, id ? nm : 'Shared', mine.map(chip).join(''));
  }).join('');
  return '<details class="psug" data-ptrip="' + esc(t.id) + '"' + ((S.pkOpen[t.id] ?? hasItems < 5) ? ' open' : '') + '><summary><span class="wlab">Suggested · ' + list.length + '</span><span class="note">' + esc(where) + '</span></summary>' +
    '<div class="psbar"><p class="note">From who’s going, ' + ((n) => (n === 1 ? '1 night' : n ? n + ' nights' : 'a day trip'))(Math.round((parse(tripEnd(t)) - parse(t.date)) / 864e5)) + (p.wx ? ' and the weather' : '') + '. Tap to add, × if you don’t need it.</p><button class="btn small" data-pall="' + esc(t.id) + '">Add all ' + list.length + '</button></div>' + rows + '</details>';
}
function addPackSug(t, s) { const id = uid(); put('todos', { id, trip: t.id, text: s.text, list: 'Packing', who: s.who ? [s.who] : [], due: '', done: false, sug: s.key, created: Date.now() }); return id; }
function vTrips() {
  const td = ymd(new Date()), all = trips(), up = all.filter((t) => tripEnd(t) >= td), past = all.filter((t) => tripEnd(t) < td).reverse();
  const card = (t) => {
    const trav = whoArr(t).length ? whoArr(t).map(mem).filter(Boolean) : S.members;
    const items = S.todos.filter((x) => x.trip === t.id && isPack(x));
    const groups = [...trav.map((m) => [m.id, m.name, m.color]), ['', 'Shared', 'var(--fam)']];
    const packed = items.filter((x) => x.done).length;
    const n = Math.round((parse(t.date) - parse(td)) / 864e5), len = Math.round((parse(tripEnd(t)) - parse(t.date)) / 864e5) + 1;
    return '<section class="panel trip" style="--h:' + tripHue(t) + '"><div class="trhead"><div><h3 data-edit="events" data-id="' + esc(t.id) + '">' + esc(t.title) + '</h3><p class="note">' + esc(fmtD(t.date)) + (tripEnd(t) !== t.date ? ' to ' + esc(fmtD(tripEnd(t))) : '') + ' · ' + len + (len === 1 ? ' day' : ' days') + ' · ' + esc(whoArr(t).length ? trav.map((m) => m.name).join(', ') : 'Everyone') + '</p></div>' +
      '<div class="count"><b>' + (n > 0 ? n : '') + '</b><span>' + esc(n > 0 ? (n === 1 ? 'day to go' : 'days to go') : tripWhen(t)) + '</span></div></div>' +
      readyHTML(t) +
      (t.auto ? '<p class="note autonote">Added from your bookings. <button class="linkish" data-edit="events" data-id="' + esc(t.id) + '">Edit</button> or delete it if it isn’t right.</p>' : '') +
      (t.bookings ? '<div class="book"><span class="wlab">Bookings</span><p>' + esc(t.bookings) + '</p></div>' : '<p class="note"><button class="linkish" data-edit="events" data-id="' + esc(t.id) + '">Add flights, hotel and other bookings</button></p>') +
      tripPlan(t, trav) +
      '<div class="pack"><div class="sechead"><span class="wlab">Packing · ' + packed + ' of ' + items.length + ' packed</span></div>' +
      '<form class="add addpack" data-trip="' + esc(t.id) + '"><input name="text" placeholder="Add something to pack…" required aria-label="Item"><select name="who" aria-label="For">' + groups.map(([id, nm]) => '<option value="' + esc(id) + '">' + esc(nm) + '</option>').join('') + '</select><button class="btn">Add</button></form>' +
      packSugHTML(t, trav, groups, items.length) +
      (items.length ? '<div class="packgrid">' + groups.map(([id, nm, col]) => { const l = items.filter((x) => (whoArr(x)[0] || '') === id).sort((a, b) => a.done - b.done); return '<div><h4>' + faceFor(col, nm) + ' ' + esc(nm) + '</h4>' + (l.length ? '<ul class="items">' + l.map((x) => '<li class="it' + (x.done ? ' done' : '') + '"><input type="checkbox" data-tog="todos" data-id="' + esc(x.id) + '"' + (x.done ? ' checked' : '') + ' aria-label="Packed"><span class="tx">' + esc(x.text) + '</span><button class="x" data-del="todos" data-id="' + esc(x.id) + '" aria-label="Remove">×</button></li>').join('') + '</ul>' : '<p class="empty">Nothing yet</p>') + '</div>'; }).join('') + '</div>' : '') + '</div></section>';
  };
  return '<div class="sechead"><h2>Trips</h2><button class="btn" data-newtrip="1">+ Trip</button></div>' + notSortedHTML('trips') + tfHTML() +
    (up.length ? up.map(card).join('') : '<div class="panel"><p class="empty">No trips planned. Add one with its dates, and it shows on the calendar with a countdown and a packing list for each person.</p></div>') +
    (past.length ? '<details style="margin-top:20px"><summary style="cursor:pointer;font-weight:600;min-height:44px">Past trips (' + past.length + ')</summary><ul class="items">' + past.map((t) => '<li class="it"><span class="tx" data-edit="events" data-id="' + esc(t.id) + '">' + esc(t.title) + '<span class="sn">' + esc(fmtD(t.date)) + ' to ' + esc(fmtD(tripEnd(t))) + '</span></span></li>').join('') + '</ul></details>' : '');
}

// Holidays: who's with the children each weekday, and what to get ready before term (REV-71).
function holidayPlanHTML(hol, back, kids) {
  if (!kids.length) return '';
  const d0 = todayStart(), start = parse(hol.start) > d0 ? parse(hol.start) : d0, ctx = homeCtx();
  const gaps = H.findCareGaps({ ...ctx, done: new Set() }, Math.min(42, Math.round((back - d0) / 864e5)));
  const rows = [];
  for (let d = start; d < back; d = addDays(d, 1)) {
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const k = ymd(d), away = ctx.awayOn(k), tr = tripOn(k), g = gaps.find((x) => x.date === k);
    const evs = eventsOn(d).filter((e) => !e.type || e.type === 'trip'), care = evs.find((e) => /grand|granny|\bnan|gran\b|childmind|nanny|babysit|club|camp|play ?date|nursery|childcare|au pair/i.test(e.title || ''));
    let st, txt;
    if (!tr && kids.every((m) => away.has(m.id))) { const w = W.whereOn(whereCtx(), kids[0], k); st = 'ok'; txt = 'away' + (w.name ? ' in ' + w.name : ''); }
    else if (tr && kids.every((m) => away.has(m.id) || (tr.date === k && (!whoArr(tr).length || whoArr(tr).includes(m.id))))) { st = 'ok'; txt = tr.title; }
    else if (g) { st = 'bad'; txt = 'nobody ' + (g.from === '08:00' && g.to === '20:00' ? 'all day' : 'from ' + fmtT(g.from) + ' to ' + fmtT(g.to)); }
    else if (care) { st = 'ok'; txt = care.title; }
    else if (!evs.some((e) => !whoArr(e).length || whoArr(e).some((id) => !H.isKid(mem(id) || {})))) { st = 'todo'; txt = 'nothing planned'; }
    else { st = 'ok'; txt = 'someone’s home'; }
    const last = rows[rows.length - 1];
    if (last && last.st === st && last.txt === txt && st !== 'bad') { last.to = k; last.n++; } else rows.push({ from: k, to: k, st, txt, n: 1 });
  }
  const lab = (r) => (r.from === r.to ? DOW[parse(r.from).getDay()].slice(0, 3) + ' ' + parse(r.from).getDate() : parse(r.from).getDate() + ' ' + MON[parse(r.from).getMonth()] + ' to ' + parse(r.to).getDate() + ' ' + MON[parse(r.to).getMonth()]) + (r.st === 'todo' && r.n > 1 ? ' · ' + r.n + ' days' : '');
  const mark = (st) => '<span class="rmark ' + st + '">' + (st === 'ok' ? '✓' : st === 'bad' ? '!' : '') + '</span>';
  const kw = S.events.filter((e) => !e.type && e.repeat === 'termweekly' && kids.some((m) => whoArr(e).includes(m.id))).map((e) => e.title + ' ' + DOW[parse(e.date).getDay()].slice(0, 3));
  const lastDay = ymd(addDays(back, -1));
  return '<section class="panel sec ready hplan"><span class="wlab">Who’s with ' + esc(H.list(kids.map((m) => m.name))) + '? · weekdays</span><ul>' + rows.map((r) => '<li>' + mark(r.st) + '<span class="pl"><b>' + esc(lab(r)) + '</b> · ' + esc(r.txt) + '</span>' + (r.st !== 'ok' ? '<button class="linkish" data-new="events" data-date="' + esc(r.from) + '">Add</button>' : '') + '</li>').join('') + '</ul></section>' +
    '<section class="panel sec"><div class="sechead"><h3>Before term starts</h3><span class="meta">' + esc(fmtD(ymd(back))) + '</span></div><ul class="items">' +
    '<li class="it"><span class="hwhen">' + esc(fmtD(lastDay).split(' ').slice(0, 1).join('')) + '</span><span class="tx">Uniform, PE kit and bags ready</span>' + (S.todos.some((t) => /uniform/i.test(t.text) && t.due === lastDay) ? '' : '<button class="btn small" data-schooltodo="' + esc(lastDay) + '">Add to-do</button>') + '</li>' +
    (kw.length ? '<li class="it"><span class="hwhen">' + esc(fmtD(ymd(back)).split(' ')[0]) + '</span><span class="tx">Back to school' + '<span class="sn">' + esc(kw.join(', ')) + ' start again that week</span></span></li>' : '') + '</ul></section>';
}
// Term time: what's on at school this week beyond the usual routine (REV-71).
function schoolWeekHTML(kids) {
  const d0 = todayStart(), out = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(d0, i);
    for (const e of eventsOn(d)) if (!e.type && !isSchoolRepeat(e) && whoArr(e).length && whoArr(e).every((id) => kids.some((m) => m.id === id)) && (/school|class|year \d|nativity|uniform|assembly|parents|trip|sports day|inset|concert|play/i.test(e.title + ' ' + (e.notes || '')))) out.push({ d, e });
  }
  const todos = S.todos.filter((t) => !t.done && (t.list === 'School') && (!t.due || t.due <= ymd(addDays(d0, 7))));
  if (!out.length && !todos.length) return '';
  return '<section class="panel sec"><div class="sechead"><h3>This week at school</h3></div><ul class="items">' + out.map(({ d, e }) => '<li class="it"><span class="hwhen">' + esc(i0(d)) + '</span><span class="tx" data-edit="events" data-id="' + esc(e.id) + '">' + esc(e.title) + (e.time ? '<span class="sn">' + esc(fmtT(e.time)) + '</span>' : '') + '</span></li>').join('') + todos.map((t) => todoItem(t)).join('') + '</ul></section>';
}
const i0 = (d) => (ymd(d) === ymd(todayStart()) ? 'Today' : DOW[d.getDay()].slice(0, 3));
function vSchool() {
  const now = new Date(), d = new Date(now.getFullYear(), now.getMonth(), now.getDate()), td = ymd(d);
  const bl = breaks(), cur = breakOn(d), next = bl.find((b) => b.start > td);
  const days = (k) => Math.round((parse(k) - d) / 864e5);
  // In the holidays (or the last few days before them) School becomes a childcare plan (REV-71).
  const hol = cur || (next && days(next.start) <= 3 ? next : null);
  const backOn = (b) => { let x = addDays(parse(b.end), 1); while (x.getDay() === 0 || x.getDay() === 6 || breakOn(x)) x = addDays(x, 1); return x; };
  let status;
  if (hol && !cur) { const back = backOn(hol); status = '<h3>' + esc(hol.name || 'School holiday') + '</h3><p class="note">From ' + (days(hol.start) === 1 ? 'tomorrow' : esc(fmtD(hol.start))) + '. Back on ' + esc(fmtD(ymd(back))) + '.</p>'; }
  else if (cur) { let back = addDays(parse(cur.end), 1); while (back.getDay() === 0 || back.getDay() === 6 || breakOn(back)) back = addDays(back, 1); status = '<h3>' + esc(cur.name || 'School holiday') + '</h3><p class="note">No school today. Back on ' + esc(fmtD(ymd(back))) + '.</p>'; }
  else status = '<h3>' + (d.getDay() === 0 || d.getDay() === 6 ? 'Weekend' : 'Term time') + '</h3><p class="note">' + (next ? esc(next.name || 'Next holiday') + (next.start === next.end ? ' on ' : ' starts ') + esc(fmtD(next.start)) + ', in ' + days(next.start) + (days(next.start) === 1 ? ' day.' : ' days.') : 'Add the school holidays below so routines skip them.') + '</p>';
  const sch = S.events.filter((e) => !e.type && isSchoolRepeat(e));
  const kids = S.members.filter((m) => /daughter|son|child|kid/i.test(m.role || '') || sch.some((e) => whoArr(e).includes(m.id)));
  const WD = [1, 2, 3, 4, 5];
  const onDay = (e, wd) => e.repeat === 'schoolday' || parse(e.date).getDay() === wd;
  const table = kids.map((m) => {
    const mine = sch.filter((e) => { const a = whoArr(e); return !a.length || a.includes(m.id); }).sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
    return '<section class="panel tt"><div class="sechead"><h3>' + face(m) + ' ' + esc(m.name) + '</h3><button class="btn small ghost" data-new="events" data-repeat="schoolday" data-for="' + esc(m.id) + '">+ Add</button></div>' +
      (mine.length ? '<div class="ttgrid">' + WD.map((wd) => '<div><h4>' + DOW[wd].slice(0, 3) + '</h4>' + (mine.filter((e) => onDay(e, wd)).map((e) => '<button class="we" style="--c:' + esc(m.color) + '" data-edit="events" data-id="' + esc(e.id) + '"><small>' + (e.time ? esc(fmtT(e.time)) : 'All day') + '</small>' + esc(e.title) + '</button>').join('') || '<p class="empty">Nothing extra</p>') + '</div>').join('') + '</div>'
        : '<p class="empty">No routine yet. Add drop-off, pickup, PE or clubs, and pick “School days” or “Weekly in term time” so they skip the holidays.</p>') +
      (modOn('meals') ? '<div class="lunchrow"><span class="wlab">Packed lunch on</span>' + WD.map((wd) => '<button class="chip" data-lunch="' + esc(m.id) + '|' + wd + '" aria-pressed="' + lunchDays(m.id).includes(wd) + '">' + DOW[wd].slice(0, 3) + '</button>').join('') + '</div>' : '') + '</section>';
  }).join('');
  const upcoming = bl.filter((b) => b.end >= td), past = bl.length - upcoming.length;
  const bRow = (b) => '<li class="it"><span class="tx">' + esc(b.name || 'School holiday') + '<span class="sn">' + (b.start === b.end ? esc(fmtD(b.start)) : esc(fmtD(b.start)) + ' to ' + esc(fmtD(b.end))) + '</span></span><button class="x" data-delbreak="' + esc(b.start + '|' + (b.name || '')) + '" aria-label="Remove ' + esc(b.name || 'holiday') + '">×</button></li>';
  return '<div class="sechead"><h2>School</h2><button class="btn" data-new="events" data-repeat="schoolday">+ School routine</button></div>' + notSortedHTML('school') +
    '<section class="panel sec">' + status + '</section>' +
    (hol ? holidayPlanHTML(hol, backOn(hol), kids) : schoolWeekHTML(kids)) +
    (hol && table ? '<details class="sec fold"><summary>Weekly routine in term time</summary>' + table + '</details>' : '<div class="sec">' + (table || '<div class="panel"><p class="empty">Add a role of Daughter or Son on the Family tab to give each child a timetable.</p></div>') + '</div>') +
    '<section class="panel sec terms"><div class="sechead"><h3>Holidays and INSET days</h3>' + (past ? '<span class="meta">' + past + ' past</span>' : '') + '</div>' +
    '<p class="note">School routines skip these dates on their own. Leave “To” empty for a single day.</p>' +
    '<form class="add addbreak" id="addBreak"><input name="name" placeholder="Half term, INSET day…" required aria-label="Name"><input type="date" name="start" required aria-label="From"><input type="date" name="end" aria-label="To (optional)"><button class="btn">Add</button></form>' +
    (upcoming.length ? '<ul class="items">' + upcoming.map(bRow).join('') + '</ul>' : '<p class="empty">No holidays added yet.</p>') + '</section>';
}

/* ---------- board view: big, read-only calendar for a wall screen ---------- */
function vBoard() {
  const keep = S.who; S.who = 'all';
  try {
    const now = new Date(), d = new Date(now.getFullYear(), now.getMonth(), now.getDate()), nm = now.getHours() * 60 + now.getMinutes();
    const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
    const state = (e) => { if (!e.time) return ''; const st = mins(e.time), en = e.end ? mins(e.end) : st + 60; return nm >= en ? ' past' : nm >= st ? ' now' : ''; };
    const names = (e) => { const a = whoArr(e); return a.length ? a.map((id) => esc(mem(id)?.name || '')).filter(Boolean).join(', ') : 'Everyone'; };
    const today = eventsOn(d);
    const todayHTML = today.length ? '<ul class="b-list">' + today.map((e) => '<li class="b-ev' + state(e) + '" style="--c:' + esc(firstColor(e)) + '"><span class="b-t">' + (e.time ? esc(fmtT(e.time)) : 'All day') + (e.end ? '<small>to ' + esc(fmtT(e.end)) + '</small>' : '') + '</span><span class="b-what">' + esc(e.title) + '<small>' + names(e) + '</small></span></li>').join('') + '</ul>' : '<p class="b-free">Nothing on the calendar today.</p>';
    let next = '';
    for (let i = 1; i <= 6; i++) {
      const dd = addDays(d, i), l = eventsOn(dd);
      next += '<section class="b-day"><h3>' + (i === 1 ? 'Tomorrow' : DOW[dd.getDay()]) + ' <span>' + dd.getDate() + ' ' + MON[dd.getMonth()] + '</span></h3>' + (breakTag(dd) ? '<span class="htag">' + esc(breakTag(dd)) + '</span>' : '') +
        (l.length ? '<ul>' + l.slice(0, 5).map((e) => '<li style="--c:' + esc(firstColor(e)) + '"><span class="b-t">' + (e.time ? esc(fmtT(e.time)) : 'All day') + '</span><span class="b-what">' + esc(e.title) + '</span></li>').join('') + (l.length > 5 ? '<li class="b-more">+ ' + (l.length - 5) + ' more</li>' : '') + '</ul>' : '<p class="b-free">Free</p>') + '</section>';
    }
    const legend = '<span><span class="dot" style="background:var(--fam)"></span>Everyone</span>' + S.members.map((m) => '<span><span class="dot" style="background:' + esc(m.color) + '"></span>' + esc(m.name) + '</span>').join('');
    const g = S.g.state === 'expired' || S.g.state === 'err' || (S.g.state === 'idle' && G.configured()) ? '<div class="b-note">' + calNote() + '</div>' : '';
    return '<div class="board"><header class="b-head"><div><div class="b-dow">' + DOW[now.getDay()] + '</div><div class="b-date">' + now.getDate() + ' ' + now.toLocaleDateString(undefined, { month: 'long' }) + (breakTag(d) ? ' <span class="htag">' + esc(breakTag(d)) + '</span>' : '') + '</div></div><div class="b-clock" id="bclock">' + esc(now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) + '</div></header>' +
      '<div class="b-legend">' + legend + (nextTrip() ? '<span class="b-trip">' + esc(nextTrip().title) + ' · ' + esc(tripWhen(nextTrip())) + '</span>' : '') + '</div>' +
      '<div class="b-grid"><section class="b-today"><h2>Today</h2>' + todayHTML + (modOn('meals') && mealName(mealOn(d)) ? '<p class="b-dinner"><span>Dinner</span>' + esc(mealName(mealOn(d))) + '</p>' : '') + '</section><div class="b-next">' + next + '</div></div>' + g +
      '<div class="b-ctl">' + (document.fullscreenEnabled ? '<button type="button" class="btn small ghost" data-fs="1">' + (document.fullscreenElement ? 'Leave full screen' : 'Full screen') + '</button>' : '') + '<a class="btn small ghost" href="#today">Exit board view</a></div></div>';
  } finally { S.who = keep; }
}
let idleT = null;
function boardActive() { document.body.classList.remove('b-idle'); clearTimeout(idleT); if (S.view === 'board') idleT = setTimeout(() => document.body.classList.add('b-idle'), 4000); }
['pointermove', 'pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, boardActive, { passive: true }));
document.addEventListener('fullscreenchange', () => { if (S.view === 'board') render(); });

// Family > Modules: the family's on/off switches (see modules.js). One shared setting for everyone.
const modsOn = () => M.enabledSet(homeSet().modules);
const modOn = (id) => modsOn().has(id);
function modulesSettings() {
  const on = modsOn();
  return '<div class="sechead" style="margin-top:32px" id="modules"><h2>Modules</h2></div><p class="note">Switch on what your family wants to use. Each module works on its own, and the assistant gets more helpful the more you use. Switching one off hides it for everyone in the family but keeps everything in it, so you can switch it back on any time.</p><ul class="items panel mods">' +
    M.MODULES.map((m) => '<li class="it mod' + (m.soon ? ' soon' : '') + '"><span class="tx" style="cursor:default">' + esc(m.name) + '<span class="sn">' + esc(m.blurb) + '</span></span>' +
      (m.soon ? '<span class="meta">Coming soon</span>' : m.always ? '<span class="meta">Always on</span>' : '<label class="switch"><input type="checkbox" data-modsw="' + esc(m.id) + '"' + (on.has(m.id) ? ' checked' : '') + ' aria-label="' + esc(m.name) + '"></label>') + '</li>').join('') + '</ul>';
}
function setModule(id, onOff) {
  const m = M.moduleById(id); if (!m || m.always || m.soon) return;
  const cur = { ...(homeSet().modules || {}) }; cur[id] = !!onOff;
  put('events', { ...homeSet(), id: HOMESET_ID, type: 'homeset', title: 'Home settings', modules: cur });
  toast(m.name + (onOff ? ' is on for the family' : ' is off for the family. Nothing in it was deleted.'));
}
// The tab row (wide screens), the phone's bottom bar and its More sheet, built from the modules that are on.
const TAB_ICONS = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  planner: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  todos: '<path d="M10 6h10M10 12h10M10 18h10M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
  trips: '<path d="M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  meals: '<path d="M6 3v8a2 2 0 0 0 2 2v8M10 3v8a2 2 0 0 1-2 2M8 3v6M17 3c-1.7 0-3 2-3 5s1.3 4 3 4v9"/>',
  school: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c2 2 10 2 12 0v-5"/>',
  house: '<path d="M4 21V10l8-6 8 6v11z"/><path d="M9 21v-6h6v6"/>',
  health: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  money: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 15h2"/>',
  family: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14c2.8 0 5 2.2 5 5"/>',
};
let navKey = '';
const navHref = (n) => '#' + (n.id === 'planner' ? S.planView : n.views[0]);
function renderNav(on) {
  const key = [...on].join(',') + '|' + S.planView; if (key === navKey) return; navKey = key;
  const navs = M.navsOn(on), byId = Object.fromEntries(M.NAV.map((n) => [n.id, n]));
  const soon = (id) => (byId[id].soon ? ' class="soon" title="Coming soon"' : '');
  $('tabs').innerHTML = navs.map((n) => '<a href="' + navHref(n) + '" data-nav="' + n.id + '"' + soon(n.id) + '>' + esc(n.label) + '</a>').join('');
  const { bar, more } = M.phoneTabs(on);
  for (const a of [...$('tabbar').querySelectorAll('a')]) a.remove();
  $('moreBtn').insertAdjacentHTML('beforebegin', bar.map((id) => '<a href="' + navHref(byId[id]) + '" data-nav="' + id + '">' + svgI(TAB_ICONS[id] || TAB_ICONS.home, 22).replace('stroke-width="1.7"', 'stroke-width="1.8"') + esc(byId[id].label) + '</a>').join(''));
  $('moreSheet').innerHTML = more.map((id) => '<a href="' + navHref(byId[id]) + '" data-nav="' + id + '"' + soon(id) + '>' + esc(byId[id].label) + (byId[id].soon ? ' <span class="meta">Soon</span>' : '') + '</a>').join('');
}
// Planner holds four screens; a strip at the top moves between them, and the Planner tab reopens the last one.
S.planView = 'today'; try { const pv = localStorage.getItem('fh-planview'); if (M.PLANNER_VIEWS.some(([v]) => v === pv && v !== 'board')) S.planView = pv; } catch (e) {}
// Health and Money are planned but not built: their tabs open this page and nothing is stored.
function vSoon(id) {
  const m = M.moduleById(id);
  return '<div class="sechead"><h2>' + esc(m.name) + ' <span class="meta">Coming soon</span></h2></div><div class="panel soonp"><p class="empty">' + esc(m.blurb) + '</p><p class="note">This part of Family Hub isn’t built yet, so there’s nothing here and nothing is stored.</p></div>';
}
function plannerNav() {
  return '<nav class="seg ptabs" aria-label="Planner">' + M.PLANNER_VIEWS.map(([v, l]) => '<a class="chip" href="#' + v + '" aria-pressed="' + (S.view === v) + '">' + esc(l) + '</a>').join('') + '</nav>';
}
function accountSettings() {
  if (S.mode !== 'db') return '<div class="sechead" style="margin-top:32px"><h2>Sharing</h2></div><p class="note">Changes are saved in this browser only right now. Follow SETUP.md to turn on family logins so everyone shares the same calendar and lists.</p>';
  return '<div class="sechead" style="margin-top:32px"><h2>Invite your family</h2></div><div class="panel"><p class="note">Send everyone the link to this app. They create an account, choose “Joining your family?” and type this code:</p><p class="code">' + esc(S.hh.invite_code) + '</p><p class="note">Signed in as ' + esc(S.user?.email) + ' · ' + esc(S.hh.name) + '. <button class="linkish" data-signout="1">Sign out</button></p></div>';
}
// Server mode: the Google accounts this login can see. Family accounts show for everyone signed in to
// the family; "only you" accounts show just for this login, on any device.
function gAccountsSettings() {
  if (!G.serverMode() || S.g.state === 'off') return '';
  const accs = G.getAccounts();
  let h = '<div class="sechead" style="margin-top:32px"><h2>Google accounts</h2></div><p class="note">Read only: the app can see calendars and email but never changes or sends anything. A family account is shared with everyone signed in to ' + esc(S.hh?.name || 'your family') + '. Your own accounts only show when you’re signed in.</p>';
  if (accs.length) h += '<ul class="items panel gaccs">' + accs.map((a) => '<li class="it"><span class="tx" style="cursor:default">' + esc(a.email || 'Google account') + '<span class="sn">' + (a.shared ? 'Shared with the family' : 'Only you') + '</span></span><button class="btn small ghost" data-gdisconnect="' + esc(a.id) + '">Disconnect</button></li>').join('') + '</ul>';
  else if (S.g.state === 'loading') h += '<p class="empty">Checking…</p>';
  h += '<div class="acts" style="justify-content:flex-start"><button class="btn small ghost" data-gconnect="family">+ Family account</button><button class="btn small ghost" data-gconnect="own">+ My own account</button></div>';
  if (S.g.msg) h += '<p class="note err">' + esc(S.g.msg) + '</p>';
  return h;
}
function calSettings() {
  const server = G.serverMode();
  let h = gAccountsSettings() + '<div class="sechead" style="margin-top:32px"><h2>Google calendars</h2>' + (!server && (S.g.state === 'ok' || S.g.state === 'expired') ? '<button class="btn small ghost" data-gdisconnect="local">Disconnect Google</button>' : '') + '</div>';
  if (!S.cal.cals) return h + ((server && S.g.state === 'idle' ? '<p class="empty">Connect a Google account above to choose calendars.</p>' : calNote()) || '<p class="empty">Loading your calendars…</p>');
  const sel = selectedCals().map((c) => c.id);
  const many = new Set(S.cal.cals.map((c) => c.acc)).size > 1;
  return h + '<p class="note">Tick the calendars to show, and say whose they are so the colours and person filter work. Google events are read only here. These choices are saved on this device.</p>' + calNote() + '<ul class="items cals panel">' + S.cal.cals.map((c) => '<li class="it"><input type="checkbox" data-calpick="' + esc(c.id) + '"' + (sel.includes(c.id) ? ' checked' : '') + ' aria-label="Show ' + esc(c.summary) + '"><span class="tx" style="cursor:default">' + esc(c.summary) + (many && c.accEmail ? '<span class="sn">' + esc(c.accEmail) + (c.shared ? ' · family' : '') + '</span>' : '') + '</span><select data-calwho="' + esc(c.id) + '" aria-label="Whose calendar">' + optMembers(S.calMap[c.id] || 'all', 'Everyone') + '</select></li>').join('') + '</ul>';
}
function deviceSettings() {
  const wl = 'wakeLock' in navigator;
  return '<div class="sechead" style="margin-top:32px"><h2>This device</h2></div><div class="panel">' +
    (wl ? '<label class="switch"><input type="checkbox" data-wake="1"' + (wakeWanted ? ' checked' : '') + '> Keep the screen on (for a wall tablet)</label>' : '<p class="note">To keep a wall tablet’s screen on, turn off auto-lock in the tablet’s settings.</p>') +
    '<p class="note">To install: on iPhone or iPad, tap Share then “Add to Home Screen”. On Android, tap the ⋮ menu then “Install app”. Times show in this device’s time zone.</p></div>';
}

/* ---------- keep the screen on (wall tablet) ---------- */
let wakeWanted = false, wakeLock = null;
try { wakeWanted = localStorage.getItem('fh-wake') === '1'; } catch (e) {}
async function applyWake() {
  if (!('wakeLock' in navigator)) return;
  const want = wakeWanted || S.view === 'board';
  if (want && !wakeLock && !document.hidden) { try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } catch (e) {} }
  if (!want && wakeLock) { try { await wakeLock.release(); } catch (e) {} wakeLock = null; }
}
document.addEventListener('visibilitychange', applyWake);

/* ---------- Home: the proactive summary (see home.js) ---------- */
// Family-wide settings live in one shared record (kind events, type homeset): the home town for the weather.
// Each grown-up's briefing for the day is kept in another (type homebrief), so it's written once a day per
// person, whichever device they open. Which family member a login is: members[].login holds the login's id.
const HOMESET_ID = 'home-settings', BRIEF_ID = 'home-brief';
const BRIEF_V = 5; // raise to have today's briefings written again after a change to the facts or the prompt
const homeSet = () => S.events.find((e) => e.id === HOMESET_ID) || {};
const briefRec = () => S.events.find((e) => e.id === BRIEF_ID) || {};
S.wx = { state: 'idle', key: '', data: null };
S.briefAi = store.sb ? null : false;
function meMember() {
  if (S.mode === 'db' && S.user) return S.members.find((m) => m.login === S.user.id) || null;
  let id = ''; try { id = localStorage.getItem('fh-me') || ''; } catch (e) {}
  return mem(id) || null;
}
function setMe(id) {
  if (S.mode === 'db' && S.user) { saveMembers(S.members.map((m) => { const x = { ...m }; if (x.login === S.user.id) delete x.login; if (m.id === id) x.login = S.user.id; return x; })); return; }
  try { localStorage.setItem('fh-me', id); } catch (e) {} render();
}
function ensureWeather() {
  ensureHomeTz();
  const t = homeSet().town; if (!t || !t.lat) { S.wx = { state: 'idle', key: '', data: null }; return; }
  const key = t.lat + ',' + t.lon;
  if (S.wx.key === key && (S.wx.state === 'loading' || (S.wx.state === 'ok' && Date.now() - S.wx.data.at < 3600000 && S.wx.data.day === ymd(new Date())) || (S.wx.state === 'err' && Date.now() - S.wx.at < 600000))) return;
  S.wx = { state: 'loading', key, data: S.wx.key === key ? S.wx.data : null };
  H.loadWeather(t).then((data) => { S.wx = { state: 'ok', key, data }; render(); }, () => { S.wx = { state: 'err', key, data: null, at: Date.now() }; render(); });
}
async function saveTown(name) {
  let found = [];
  try { found = await H.findTown(name); } catch (e) { toast('Couldn’t look that town up just now. Try again in a minute.'); return; }
  if (!found.length) { toast('Couldn’t find “' + name + '”. Try the nearest town or city.'); return; }
  const t = found[0];
  put('events', { ...homeSet(), id: HOMESET_ID, type: 'homeset', title: 'Home settings', town: { name: t.name, place: t.place, lat: t.lat, lon: t.lon, cc: t.cc || '', tz: t.tz || '' } });
  toast('Weather for ' + t.place);
}
const homeCtx = () => ({
  // The assistant only sees the modules the family has switched on.
  members: S.members, mem, whoArr, eventsOn, breakOn: (d) => (modOn('school') ? breakOn(d) : undefined), breaks: () => (modOn('school') ? breaks() : []), hasTerms: modOn('school') && breaks().length > 0,
  trips: () => (modOn('trips') ? trips() : []), tripEnd, tripAbroad, tripPlace: (t) => { tripAbroad(t); return S.pk[t.id] || {}; }, tripOn: (k) => (modOn('trips') ? tripOn(k) : undefined), mealOn, mealName,
  usesMeals: modOn('meals') && S.events.some((e) => e.type === 'meal' || e.type === 'recipe'),
  vaultAhead: () => vaultVisible().map((v) => ({ v, st: V.vaultStatus(v, todayStart()) })), vName, vDetail, isCelebration: V.isCelebration,
  fmtShort: (s) => fmtDL(s), done: new Set(sugRec().done || []),
  // Who is away from home that day: somewhere set on the Family tab, or on a trip (after the day they
  // leave). A trip with nobody named is the whole family. See where.js.
  awayOn: (k) => W.awayOn(whereCtx(), k),
});
/* ---------- where everyone is (see where.js) ---------- */
// Trip places come from the trip's name, worked out once and kept with the packing weather.
function whereCtx() {
  return { home: homeSet().town || null, where: homeSet().where || {}, trips: trips(), tripEnd, whoArr, members: S.members,
    tripPlace: (t) => { if (!S.pk[t.id] || S.pk[t.id].state !== 'loading') ensurePackWx(t); return S.pk[t.id]?.place || null; } };
}
// What every AI read is told about where the family is.
const whereLines = () => W.aiLines(whereCtx(), ymd(new Date()), { meId: meMember()?.id || '' });
// Older home towns were saved without a time zone: look it up once and keep it.
let homeTzAsked = false;
function ensureHomeTz() {
  const t = homeSet().town; if (!t || !t.lat || t.tz || homeTzAsked || S.mode !== 'db') return;
  homeTzAsked = true;
  H.findTown(t.name).then((list) => {
    const x = list.find((y) => Math.abs(y.lat - t.lat) < 0.3 && Math.abs(y.lon - t.lon) < 0.3); if (!x || !x.tz) return;
    const r = homeSet(); if (r.town && !r.town.tz) put('events', { ...r, id: HOMESET_ID, type: 'homeset', title: 'Home settings', town: { ...r.town, tz: x.tz, cc: r.town.cc || x.cc } });
  }, () => {});
}
const whereSnapshot = () => homeSet().where || {};
const restoreWhere = (was) => { const x = homeSet(); put('events', { ...x, id: HOMESET_ID, type: 'homeset', title: 'Home settings', where: was }); };
// Looks the place up and sets it for each person. Returns the saved entry, or null (with a toast saying why).
async function saveWhereMany({ who, name, from, until }) {
  const ids = (who || []).filter((id) => mem(id)); if (!ids.length || !name) return null;
  let p = null;
  try { p = await W.findPlace(name); } catch (e) { toast('Couldn’t look that place up just now. Try again in a minute.'); return null; }
  if (!p) { toast('Couldn’t find “' + name + '”. Try the nearest town or city, or the country.'); return null; }
  const td = ymd(new Date()), r = homeSet(), was = r.where || {};
  const e = { name: p.name, place: p.place, lat: p.lat, lon: p.lon, cc: p.cc, tz: p.tz, from: from && from > td ? from : '', until: until && until >= (from || td) ? until : '' };
  put('events', { ...r, id: HOMESET_ID, type: 'homeset', title: 'Home settings', where: { ...W.tidy(was, td), ...Object.fromEntries(ids.map((id) => [id, e])) } });
  return e;
}
async function saveWhere(id, name, from, until) {
  const was = whereSnapshot(), e = await saveWhereMany({ who: [id], name, from, until }); if (!e) return;
  S.whereEdit = ''; render();
  toast(mem(id).name + ': ' + W.label({ away: true, ...e }, fmtDL), () => restoreWhere(was));
}
function clearWhere(id) {
  const r = homeSet(), was = r.where || {}, next = { ...W.tidy(was, ymd(new Date())) }; delete next[id];
  put('events', { ...r, id: HOMESET_ID, type: 'homeset', title: 'Home settings', where: next });
  S.whereEdit = ''; render();
  toast((mem(id)?.name || 'They') + ' is back at home', () => { const x = homeSet(); put('events', { ...x, id: HOMESET_ID, type: 'homeset', title: 'Home settings', where: was }); });
}
S.whereEdit = '';
function whereSettings() {
  const wc = whereCtx(), td = ymd(new Date()), h = homeSet().town;
  const row = (m) => {
    const w = W.whereOn(wc, m, td), set = (homeSet().where || {})[m.id], edit = S.whereEdit === m.id;
    const later = set && set.from && set.from > td ? ' · From ' + fmtDL(set.from) + ': ' + W.label({ away: true, ...set }, fmtDL).replace(/^In/, 'in') : '';
    const lt = w.away && w.tz && w.tz !== h?.tz ? W.localTime(w.tz) : '';
    return '<li class="wrow"><span class="hdots">' + face(m) + '</span><div class="wtxt"><b>' + esc(m.name) + '</b><span class="note">' + esc(W.label(w, fmtDL) + (w.src === 'trip' ? ' (' + w.trip.title + ' trip)' : '') + (lt ? ' · ' + lt.replace(/^\w+ /, '') + ' there' : '') + later) + '</span></div>' +
      '<div class="ma">' + (set ? '<button class="linkish" data-wherehome="' + esc(m.id) + '">Back home</button>' : '') + '<button class="btn small ghost" data-whereedit="' + esc(m.id) + '">' + (edit ? 'Cancel' : 'Change') + '</button></div>' +
      (edit ? '<form class="add whereForm" data-wid="' + esc(m.id) + '"><input name="place" placeholder="Where? Town, city or country" required aria-label="Where ' + esc(m.name) + ' is" value="' + esc(set ? set.name : '') + '"><label class="wdl">From<input type="date" name="from" aria-label="From (optional)" value="' + esc(set?.from || '') + '"></label><label class="wdl">Until<input type="date" name="until" aria-label="Until (optional)" value="' + esc(set?.until || (w.src === 'trip' ? w.until : '')) + '"></label><button class="btn">Save</button></form>' : '') + '</li>';
  };
  return '<div class="sechead" style="margin-top:32px" id="where"><h2>Where everyone is</h2></div><div class="panel"><p class="note">The assistant uses this to give jobs to whoever is at home, to say times in the place each person is, and for the weather. Trips fill it in by themselves. Change it when someone is away without a trip, or tell Add anything (“I’m in Melbourne until the 5th”). It never uses your phone’s location.' + (h ? '' : ' Add your home town below so it knows where home is.') + '</p><ul class="wlist">' + S.members.map(row).join('') + '</ul></div>';
}

const WXI = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  cloud: '<path d="M7 18a4 4 0 1 1 .8-7.9A5.5 5.5 0 0 1 18.5 12 3 3 0 0 1 18 18z"/>',
  rain: '<path d="M7 15a4 4 0 1 1 .8-7.9A5.5 5.5 0 0 1 18.5 9 3 3 0 0 1 18 15H7"/><path d="M9 18l-1 3M13 18l-1 3M17 18l-1 3"/>',
  snow: '<path d="M7 15a4 4 0 1 1 .8-7.9A5.5 5.5 0 0 1 18.5 9 3 3 0 0 1 18 15H7"/><path d="M9 19h.01M13 20h.01M17 19h.01"/>',
};
const svgI = (p, sz) => '<svg width="' + (sz || 20) + '" height="' + (sz || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
const townFormHTML = (ph) => '<form class="add townForm"><input name="town" placeholder="' + esc(ph || 'Your town or city') + '" required aria-label="Home town" autocomplete="address-level2"><button class="btn">Save</button></form>';
// The weather where each away group is (same free service, only the place's rough map position is sent).
S.wxAway = {};
function awayWeather() {
  const td = ymd(new Date());
  return W.groups(whereCtx(), td).filter((g) => g.w.away && g.w.lat != null).map((g) => {
    const key = g.w.lat + ',' + g.w.lon, cur = S.wxAway[key];
    if (!cur || (cur.state === 'ok' && Date.now() - cur.data.at > 3600000) || (cur.state === 'err' && Date.now() - cur.at > 600000)) {
      S.wxAway[key] = { state: 'loading', data: cur?.data || null };
      H.loadWeather({ lat: g.w.lat, lon: g.w.lon }).then((data) => { S.wxAway[key] = { state: 'ok', data }; if (S.view === 'home') render(); }, () => { S.wxAway[key] = { state: 'err', at: Date.now(), data: null }; });
    }
    const wx = S.wxAway[key].data;
    return { ...g, wx, sum: wx ? H.weatherSummary(wx, fmtT) : null, tips: wx ? H.wearTips(wx, homeCtx(), new Set(g.ms.map((m) => m.id))) : [] };
  });
}
// One group's what-to-wear: a single line when they share it, otherwise each person's own.
const tipWords = (a) => (a.tips.length === 1 ? a.tips[0].text : a.tips.map((r) => H.list(r.ms.map((m) => m.name)) + ': ' + r.text).join(' '));
function awayWxHTML(list) {
  const rows = list.filter((a) => a.sum);
  if (!rows.length) return '';
  return '<div class="hwear hwaway"><span class="wlab">Where everyone else is</span><ul>' + rows.map((a) => '<li><span class="hdots">' + a.ms.map(face).join('') + '</span><span><b>' + esc(H.list(a.ms.map((m) => m.name))) + ' in ' + esc(a.w.name) + ':</b> ' + esc([a.sum.now + ' ' + a.sum.label.toLowerCase(), a.sum.high && 'high ' + a.sum.high, a.sum.rain].filter(Boolean).join(', ')) + '.' + (a.tips.length ? ' ' + esc(tipWords(a)) : '') + '</span></li>').join('') + '</ul></div>';
}
function wxHTML() {
  const t = homeSet().town;
  if (!t) return '<section class="sec panel hwx"><div class="sechead"><h2>Weather and what to wear</h2></div><p class="note">Add your home town and each morning the app suggests what everyone should wear, from the forecast and their plans.</p><a class="btn small ghost" href="#family" data-totown="1" style="text-decoration:none;display:inline-flex;align-items:center;margin-top:10px">Add your town in Family</a></section>';
  if (!S.wx.data) return '<section class="sec panel hwx"><p class="note">' + (S.wx.state === 'err' ? 'Couldn’t get the weather for ' + esc(t.name) + ' just now.' : 'Getting the forecast for ' + esc(t.name) + '…') + '</p></section>';
  const w = H.weatherSummary(S.wx.data, fmtT), tips = H.wearTips(S.wx.data, homeCtx()), aw = awayWeather();
  return '<section class="sec panel hwx wx-' + esc(w.icon || 'cloud') + '"><div class="hwxtop"><span class="hwxi">' + svgI(WXI[w.icon] || WXI.cloud, 36) + '</span><div><p class="hwxnow">' + esc(w.now) + ' <span>' + esc(w.label) + '</span></p><p class="note">' + esc([w.rain, w.high && 'high ' + w.high, w.low && 'low ' + w.low].filter(Boolean).join(' · ')) + ' · ' + esc(t.name) + '</p></div></div>' +
    (tips.length ? '<div class="hwear"><span class="wlab">What to wear' + (H.wearDay(S.wx.data) ? ' tomorrow' : '') + (aw.length ? ' at home' : '') + '</span><ul>' + tips.map((r) => '<li><span class="hdots">' + r.ms.map(face).join('') + '</span><span><b>' + esc(r.ms.map((m) => m.name).join(' and ')) + ':</b> ' + esc(r.text) + '</span></li>').join('') + '</ul></div>' : '') + awayWxHTML(aw) + '</section>';
}
function clashCard(c) {
  const e = c.e, me = meMember(), local = e.src !== 'g';
  const open = local ? 'data-edit="events" data-id="' + esc(e.id) + '"' : 'data-gev="' + (gIndex.push(e) - 1) + '"';
  const when = (c.date === ymd(new Date()) ? 'Today' : c.date === ymd(addDays(new Date(), 1)) ? 'Tomorrow' : fmtD(c.date));
  return '<section class="sec panel hclash"><p class="hsrc warn">' + svgI('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 15) + 'Clash · ' + esc(when) + '</p>' +
    '<h3>Who’s with ' + esc(c.kidNames.join(' and ')) + ' for ' + esc(e.title) + ' at ' + esc(fmtT(e.time)) + '?</h3>' +
    '<p class="note">' + c.busy.map(({ g, b }) => esc(g.name) + ' has ' + esc(b.title) + ' ' + esc(fmtT(b.time)) + (b.end ? ' to ' + esc(fmtT(b.end)) : '')).join('. ') + '.</p>' +
    '<div class="acts">' + (local && me && !H.isKid(me) ? '<button class="btn small" data-hmine="' + esc(e.id) + '">I’ll do it</button>' : '') + '<button class="btn small ghost" ' + open + '>Open</button><button class="btn small ghost" data-sugno="' + esc(c.key) + '">It’s sorted</button></div></section>';
}
/* ---------- getting to the airport (see journeys.js) ---------- */
// One shared record (kind events, type journeys) keeps how the family chose to get to each flight:
// plans[flight key] = {how, by, ev (diary event id), todo (to-do id), at}. "It's sorted" uses the suggestions' done keys.
const JRN_ID = 'journeys';
const jRec = () => S.events.find((e) => e.id === JRN_ID) || {};
let hfMemo = { at: 0, v: { out: [], back: [] } };
function allFlights() {
  if (Date.now() - hfMemo.at < 1000) return hfMemo.v; // asked for several times in one render
  const d0 = todayStart(), today = eventsOn(d0).map((e) => ({ ...e, who: whoArr(e) }));
  const finder = finderRec()?.bookings || [];
  const wc = whereCtx();
  hfMemo = { at: Date.now(), v: J.flightsHome({ bookings: finder, diary: today.concat(diaryOcc()), trips: trips(), home: homeSet().town || null, today: new Date(), awayOn: (k) => W.awayOn(wc, k) }) };
  return hfMemo.v;
}
// Flights from near home, and flights landing near home (the way back).
const homeFlights = () => allFlights().out, backFlights = () => allFlights().back;
// "you", or names: "Ania, Eli and Avi", "you and Eli". Nobody named means the whole family.
function travellers(f, me) {
  const ms = f.who.map(mem).filter(Boolean); if (!ms.length) return { ms: S.members, words: 'everyone', you: !!me };
  const you = !!me && ms.some((m) => m.id === me.id), names = ms.filter((m) => !me || m.id !== me.id).map((m) => m.name);
  return { ms, you, words: H.list(you ? ['you', ...names] : names) };
}
function journeyAdvice(f, me) {
  if (f.back) return backAdvice(f, me);
  const tr = travellers(f, me), going = new Set(tr.ms.map((m) => m.id));
  // Who can't drive: anyone already away by then, or flying out earlier the same day.
  const away = new Set([...homeCtx().awayOn(f.date), ...homeFlights().filter((g) => g.date === f.date && g.time < f.time).flatMap((g) => (g.who.length ? g.who : S.members.map((m) => m.id)))]);
  const home = S.members.filter((m) => !H.isKid(m) && !going.has(m.id) && !away.has(m.id)).sort((a, b) => (me && b.id === me.id) - (me && a.id === me.id));
  const t = tripById(f.tripId), nights = t ? Math.round((parse(tripEnd(t)) - parse(f.date)) / 864e5) : null;
  return { tr, home, rec: J.recommend(f, { going: tr.ms, home, nights, isKid: H.isKid }) };
}
// The way home: grown-ups who are at home that day (not on the flight, not away) can collect.
function backAdvice(f, me) {
  const tr = travellers(f, me), going = new Set(tr.ms.map((m) => m.id)), away = homeCtx().awayOn(f.date);
  const home = S.members.filter((m) => !H.isKid(m) && !going.has(m.id) && !away.has(m.id)).sort((a, b) => (me && b.id === me.id) - (me && a.id === me.id));
  // They drove to the airport and parked on the way out of this trip: the car is waiting.
  const parked = !!f.tripId && Object.values(jPlans()).some((p) => p.how === 'drive' && p.trip === f.tripId);
  return { tr, home, rec: J.recommendBack(f, { going: tr.ms, home, isKid: H.isKid, parked }) };
}
const jKey = (f) => 'home:jrny:' + f.key;
// A plan counts while its diary entry is still there: delete the entry and the question comes back.
const jPlans = () => Object.fromEntries(Object.entries(jRec().plans || {}).filter(([, p]) => S.events.some((e) => e.id === p.ev)));
function journeysToPlan(maxDays) {
  const now = new Date(), done = new Set(sugRec().done || []), plans = jPlans();
  const open = (f) => !plans[f.key] && !done.has(jKey(f)) && Math.round((parse(f.date) - todayStart()) / 864e5) <= maxDays;
  return homeFlights().filter((f) => open(f) && !J.departed(f.leave || f, now))
    .concat(backFlights().filter((f) => open(f) && !J.departed({ date: f.depDate, time: f.depTime }, now)))
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}
const howLabel = (how, by) => (how === 'lift' ? (mem(by)?.name || 'Someone') + ' drives them' : J.HOW[how].label);
const backLabel = (how, by) => (how === 'lift' ? (mem(by)?.name || 'Someone') + ' collects them' : J.BACK[how].label);
const recWords = (f, rec, me) => (f.back ? (rec.how === 'lift' ? (me && rec.by === me.id ? 'you collect them' : backLabel('lift', rec.by)) : J.BACK[rec.how].label.toLowerCase())
  : rec.how === 'lift' ? (me && rec.by === me.id ? 'you drive them' : howLabel('lift', rec.by)) : J.HOW[rec.how].label.toLowerCase());
const landsWords = (f) => (f.time ? 'lands at ' + fmtT(f.time) + (f.date !== f.depDate ? ' on ' + fmtD(f.date) : '') : 'leaves at ' + fmtT(f.depTime) + (f.from ? ' from ' + f.from : ''));
function backCard(f) {
  const me = meMember(), { tr, home, rec } = backAdvice(f, me), when = f.date === ymd(new Date()) ? 'Today' : f.date === ymd(addDays(new Date(), 1)) ? 'Tomorrow' : fmtD(f.date);
  const btn = (how, by, label) => '<button class="btn small' + (rec.how === how && (how !== 'lift' || rec.by === by) ? '' : ' ghost') + '" data-jhow="' + esc(f.key) + '" data-how="' + how + '"' + (by ? ' data-by="' + esc(by) + '"' : '') + '>' + esc(label) + '</button>';
  const opts = [...home.map((m) => btn('lift', m.id, (me && m.id === me.id ? 'I’ll' : m.name) + ' collect' + (me && m.id === me.id ? '' : 's'))), btn('taxi', '', 'Taxi'), btn('train', '', 'Train or coach'), btn('parked', '', 'Car is there')];
  const timing = 'Flight ' + (f.no || '') + ' ' + landsWords(f) + '.' + (f.travel ? ' Home is about ' + J.dur(f.travel) + ' by car from ' + J.airportName(f) + '.' : '');
  const H0 = homeSet().town;
  return '<section class="sec panel hclash hjrny"><p class="hsrc">' + svgI('<path d="M2 16l20-6-20-6 3 6-3 6z"/><path d="M5 10h8"/>', 15) + 'Getting home from the airport · ' + esc(when) + '</p>' +
    '<h3>How ' + (tr.you && tr.words === 'you' ? 'are you' : 'are ' + esc(tr.words)) + ' getting home from ' + esc(J.airportName(f)) + '?</h3>' +
    '<p class="note">' + esc(timing) + ' <a href="' + esc(J.mapsHomeLink(f, H0, 'driving')) + '" target="_blank" rel="noopener">Driving route</a> · <a href="' + esc(J.mapsHomeLink(f, H0, 'transit')) + '" target="_blank" rel="noopener">Public transport</a></p>' +
    '<p class="hrec"><b>Suggested: ' + esc(recWords(f, rec, me)) + '.</b> ' + esc(rec.why) + '</p>' +
    '<div class="acts">' + opts.join('') + '<button class="btn small ghost" data-sugno="' + esc(jKey(f)) + '">It’s sorted</button></div></section>';
}
function journeyCard(f) {
  if (f.back) return backCard(f);
  const me = meMember(), { tr, home, rec } = journeyAdvice(f, me), when = f.date === ymd(new Date()) ? 'Today' : f.date === ymd(addDays(new Date(), 1)) ? 'Tomorrow' : fmtD(f.date);
  const btn = (how, by, label) => '<button class="btn small' + (rec.how === how && (how !== 'lift' || rec.by === by) ? '' : ' ghost') + '" data-jhow="' + esc(f.key) + '" data-how="' + how + '"' + (by ? ' data-by="' + esc(by) + '"' : '') + '>' + esc(label) + '</button>';
  const opts = [...home.map((m) => btn('lift', m.id, (me && m.id === me.id ? 'I’ll' : m.name) + ' drive' + (me && m.id === me.id ? '' : 's'))), btn('drive', '', 'Drive and park'), btn('taxi', '', 'Taxi'), btn('train', '', 'Train or coach')];
  const timing = 'Flight ' + fmtT(f.time) + (f.no ? ' (' + f.no + ')' : '') + '. Be at ' + J.airportName(f) + ' by ' + fmtT(f.arrive.time) + (f.beThere === 180 ? ' for a long-haul flight' : '') + '.' +
    (f.leave ? ' It’s about ' + J.dur(f.travel) + ' by car from home, so leave by ' + fmtT(f.leave.time) + (f.leave.date !== f.date ? ' the day before' : '') + '.' : f.airport ? '' : ' Add your home town in Family to get a leave-by time.');
  return '<section class="sec panel hclash hjrny"><p class="hsrc">' + svgI('<path d="M2 16l20-6-20-6 3 6-3 6z"/><path d="M5 10h8"/>', 15) + 'Getting to the airport · ' + esc(when) + '</p>' +
    '<h3>How ' + (tr.you && tr.words === 'you' ? 'are you' : 'are ' + esc(tr.words)) + ' getting to ' + esc(J.airportName(f)) + (f.to ? ' for the flight to ' + esc(f.to) : '') + '?</h3>' +
    '<p class="note">' + esc(timing) + ' <a href="' + esc(J.mapsLink(f, 'driving')) + '" target="_blank" rel="noopener">Driving route</a> · <a href="' + esc(J.mapsLink(f, 'transit')) + '" target="_blank" rel="noopener">Public transport</a></p>' +
    '<p class="hrec"><b>Suggested: ' + esc(rec.how === 'lift' ? (me && rec.by === me.id ? 'you drive them' : howLabel('lift', rec.by)) : J.HOW[rec.how].label.toLowerCase()) + '.</b> ' + esc(rec.why) + '</p>' +
    '<div class="acts">' + opts.join('') + '<button class="btn small ghost" data-sugno="' + esc(jKey(f)) + '">It’s sorted</button></div></section>';
}
// Choosing puts the journey in the diary (and a to-do to book parking, a taxi or tickets), all undoable.
function planBack(f, how, by) {
  const me = meMember(), tr = travellers(f, null), names = H.list(tr.ms.map((m) => m.name)), ap = J.airportName(f), key = f.key;
  const ev = { id: uid(), jrny: key, title: how === 'lift' ? 'Collect ' + (tr.words === 'everyone' ? 'everyone' : names) + ' from ' + ap : 'Home from ' + ap + ' (' + J.backName(f) + ')', date: f.date, time: f.time || '',
    end: f.time && f.travel ? (() => { const m = +f.time.slice(0, 2) * 60 + +f.time.slice(3, 5) + 45 + f.travel; return m < 1440 ? pad(Math.floor(m / 60)) + ':' + pad(m % 60) : ''; })() : '',
    who: [...new Set([...(how === 'lift' && by ? [by] : []), ...f.who])], repeat: 'none', notes: backLabel(how, by) + '. ' + (f.no || 'The flight') + ' ' + landsWords(f) + '.' };
  const h = J.BACK[how], due = h.todo ? (() => { const d = ymd(addDays(parse(f.date), -h.lead)), td = ymd(new Date()); return d < td ? td : d; })() : '';
  const todo = h.todo ? { id: uid(), text: h.todo(f), list: f.tripId ? 'Trip' : 'Home', due, time: '', who: me && !H.isKid(me) ? [me.id] : [], done: false, created: Date.now(), ...(f.tripId ? { trip: f.tripId } : {}) } : null;
  const r0 = jRec();
  put('events', ev); if (todo) put('todos', todo);
  put('events', { ...r0, id: JRN_ID, type: 'journeys', title: 'Airport journeys', plans: { ...(r0.plans || {}), [key]: { how, by: by || '', ev: ev.id, todo: todo ? todo.id : '', trip: f.tripId || '', at: Date.now() } } });
  toast('In the diary: ' + ev.title + ', ' + fmtD(ev.date) + (ev.time ? ' ' + fmtT(ev.time) : '') + (todo ? '. To-do added: ' + todo.text : ''), () => {
    del('events', ev.id, true); if (todo) del('todos', todo.id, true);
    const r = jRec(), plans = { ...(r.plans || {}) }; delete plans[key]; put('events', { ...r, id: JRN_ID, type: 'journeys', title: 'Airport journeys', plans });
  });
}
function planJourney(key, how, by) {
  const home = backFlights().find((x) => x.key === key); if (home) { planBack(home, how, by); return; }
  const f = homeFlights().find((x) => x.key === key); if (!f) return;
  const me = meMember(), tr = travellers(f, null), names = H.list(tr.ms.map((m) => m.name)), ap = J.airportName(f);
  const start = f.leave || f.arrive, mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const back = how === 'lift' && f.leave && f.travel ? mins(f.leave.time) + 2 * f.travel : null;
  const ev = { id: uid(), jrny: key, title: how === 'lift' ? 'Drive ' + (tr.words === 'everyone' ? 'everyone' : names) + ' to ' + ap : (f.leave ? 'Leave for ' : 'Be at ') + ap + ' (' + J.flightName(f).trim() + ')', date: start.date, time: start.time,
    end: back != null && back < 1440 ? pad(Math.floor(back / 60)) + ':' + pad(back % 60) : f.leave ? f.arrive.time : '', who: [...new Set([...(how === 'lift' && by ? [by] : []), ...f.who])], repeat: 'none',
    notes: howLabel(how, by) + '. Flight ' + fmtT(f.time) + ', be at ' + ap + ' by ' + fmtT(f.arrive.time) + '.' };
  const h = J.HOW[how], due = h.todo ? (() => { const d = ymd(addDays(parse(f.date), -h.lead)), td = ymd(new Date()); return d < td ? td : d; })() : '';
  const todo = h.todo ? { id: uid(), text: h.todo(f), list: f.tripId ? 'Trip' : 'Home', due, time: '', who: me && !H.isKid(me) ? [me.id] : [], done: false, created: Date.now(), ...(f.tripId ? { trip: f.tripId } : {}) } : null;
  const r0 = jRec();
  put('events', ev); if (todo) put('todos', todo);
  put('events', { ...r0, id: JRN_ID, type: 'journeys', title: 'Airport journeys', plans: { ...(r0.plans || {}), [key]: { how, by: by || '', ev: ev.id, todo: todo ? todo.id : '', trip: f.tripId || '', at: Date.now() } } });
  toast('In the diary: ' + ev.title + ', ' + fmtD(ev.date) + ' ' + fmtT(ev.time) + (todo ? '. To-do added: ' + todo.text : ''), () => {
    del('events', ev.id, true); if (todo) del('todos', todo.id, true);
    const r = jRec(), plans = { ...(r.plans || {}) }; delete plans[key]; put('events', { ...r, id: JRN_ID, type: 'journeys', title: 'Airport journeys', plans });
  });
}
// The briefing's view of each flight: what's planned, or that nothing is yet.
function journeyFacts(day, me) {
  const now = new Date(), plans = jPlans(), out = [], gone = [];
  for (const f of homeFlights()) {
    if (J.departed(f, now)) { if (f.no) gone.push(f.no.replace(/\s/g, '')); continue; }
    const n = Math.round((parse(f.date) - todayStart()) / 864e5), p = plans[f.key], tr = travellers(f, me);
    const base = 'Flight ' + J.flightName(f).trim() + ' from ' + J.airportName(f) + ' at ' + fmtT(f.time) + ' (travelling: ' + tr.words + ')';
    if (p) { if (n <= 2) out.push('[' + day(f.date) + '] ' + base + '. Getting there: ' + howLabel(p.how, p.by).replace(/ them$/, '') + (f.leave ? ', leave home by ' + fmtT(f.leave.time) : ', be at the airport by ' + fmtT(f.arrive.time)) + '.'); continue; }
    if (n > NEEDS_DAYS) continue;
    if (J.departed(f.leave || f.arrive, now)) { out.push('[' + day(f.date) + '] ' + base + '. It is past the time to leave home, so they should already be on the way or at the airport.'); continue; }
    const { rec } = journeyAdvice(f, me), by = rec.how === 'lift' ? (me && rec.by === me.id ? 'you drive them' : (mem(rec.by)?.name || 'someone at home') + ' drives them') : J.HOW[rec.how].label.toLowerCase();
    out.push('[' + day(f.date) + '] ' + base + '. NOT PLANNED YET: how ' + (tr.words === 'you' ? 'you get' : 'they get') + ' to the airport' + (f.leave ? ' (leave home by about ' + fmtT(f.leave.time) + ')' : '') + '. Suggestion: ' + by + '. ' + rec.why);
  }
  // Flights home: these land near home, so the job is getting from the airport to the house, not leaving home.
  for (const f of backFlights()) {
    if (J.departed({ date: f.date, time: f.time || '23:59' }, now)) continue;
    const n = Math.round((parse(f.date) - todayStart()) / 864e5), p = plans[f.key], tr = travellers(f, me);
    const base = 'Flight home ' + J.backName(f) + ' ' + landsWords(f) + ' at ' + J.airportName(f) + ' (travelling: ' + tr.words + '). This is the way back, not a departure from home';
    if (p) { if (n <= 2) out.push('[' + day(f.date) + '] ' + base + '. Getting home from the airport: ' + backLabel(p.how, p.by).replace(/ them$/, '') + '.'); continue; }
    if (n > NEEDS_DAYS) continue;
    const { rec } = backAdvice(f, me);
    out.push('[' + day(f.date) + '] ' + base + '. NOT PLANNED YET: how ' + (tr.words === 'you' ? 'you get' : 'they get') + ' home from ' + J.airportName(f) + (f.travel ? ' (about ' + J.dur(f.travel) + ' by car)' : '') + '. Suggestion: ' + recWords(f, rec, me) + '. ' + rec.why);
  }
  return { lines: out.slice(0, 5), gone };
}
const NEEDS_DAYS = J.NEEDS_YOU;
// The facts the briefing is written from, plain and short. The same facts make the plain version.
// From 4 pm the briefing is the evening one: the rest of tonight, then tomorrow, so it's ready for the morning.
const briefSlot = () => (new Date().getHours() >= 16 ? 'eve' : 'day');
// The gaps from the ranked Needs you list, for the briefing, in the same order and with the same suggestion
// the card shows. Journeys, clashes, to-dos and suggestions have their own fact lines already.
function needFacts(list, me) {
  const d = todayStart(), td = ymd(d), tm = ymd(addDays(d, 1));
  const day = (k) => { const n = Math.round((parse(k) - d) / 864e5), nm = DOW[parse(k).getDay()] + ' ' + fmtDL(k); return k <= td ? 'TODAY, ' + DOW[d.getDay()] + ' ' + fmtDL(td) : k === tm ? 'tomorrow, ' + nm : nm + ', in ' + n + ' days'; };
  let rank = 0;
  return list.map((x) => {
    const k = x.key; let date = '', text = '';
    if (k.startsWith('home:hol:')) { const h = x.fact, l = holPlanLines(h); date = h.date; text = 'What is the plan for ' + (h.b.name || 'the school holiday') + '? ' + h.empty.length + ' weekdays from ' + fmtDL(h.empty[0]) + ' with nothing planned for ' + H.list(h.kids.map((m) => m.name)) + '. Suggested: ' + H.list(l) + '. Decide by ' + fmtDL(h.decide) + '.'; }
    else if (k.startsWith('home:care:')) { const g = x.fact; date = g.date; text = 'Nobody is free to look after ' + H.list(g.kids.map((m) => m.name)) + ' from ' + fmtT(g.from) + ' to ' + fmtT(g.to) + (g.holiday ? ' (no school)' : '') + '. Suggested: ' + (g.near ? 'ask about ' + g.near.e.title : 'a grandparent, a friend or a holiday club') + '.'; }
    else if (k.startsWith('home:lift:')) { const l = x.fact; date = l.date; text = 'Nobody is down to take ' + H.list(l.kids.map((m) => m.name)) + ' to ' + l.e.title + ' at ' + fmtT(l.e.time) + '. Free then: ' + H.list(l.free.map((g) => (me && g.id === me.id ? 'you' : g.name))) + '.'; }
    else if (x.look) { date = x.look.sort; text = x.look.title + '. ' + x.look.sub; }
    else return '';
    return '[' + day(date) + '] NOT PLANNED YET (rank ' + ++rank + '): ' + text;
  }).filter(Boolean).slice(0, 6);
}
function briefFacts(me, clashes, due, sugs, look, jCount = 0) {
  const d = todayStart(), td = ymd(d), evs = eventsOn(d), we = d.getDay() === 0 || d.getDay() === 6, eve = briefSlot() === 'eve';
  const nowM = new Date().getHours() * 60 + new Date().getMinutes(), endM = (e) => (e.end ? +e.end.slice(0, 2) * 60 + +e.end.slice(3, 5) : +e.time.slice(0, 2) * 60 + +e.time.slice(3, 5) + 30);
  // Only what's still to come: a flight that left this morning is no use in an evening briefing.
  const left = evs.filter((e) => !e.time || endM(e) > nowM);
  const mine = (me ? left.filter((e) => whoArr(e).includes(me.id)) : left).map((e) => ({ title: e.title, time: e.time ? fmtT(e.time) : '' }));
  const bt = breakTag(d), hasTerms = modOn('school') && breaks().length > 0;
  const dayType = bt ? 'No school today (' + bt + ').' : we ? '' : hasTerms ? 'A school day.' : '';
  const t = nextTrip(); let trip = '';
  if (t) { const n = Math.round((parse(t.date) - d) / 864e5); if (n >= 0 && n <= 30) { const pack = S.todos.filter((x) => x.trip === t.id && isPack(x)); trip = t.title + ' is ' + tripWhen(t) + (n <= 7 && n > 0 && !pack.some((x) => x.done) ? ', and packing hasn’t started' : ''); } }
  const wx = S.wx.data ? H.weatherSummary(S.wx.data, fmtT) : null, tips = S.wx.data ? H.wearTips(S.wx.data, homeCtx()) : [];
  // Whose each thing is, from the reader's side: "you", names, or the whole family when nobody is named.
  const who = (e) => { const a = whoArr(e); if (!a.length) return 'family'; return a.map((id) => (me && id === me.id ? 'you' : mem(id)?.name)).filter(Boolean).join(', '); };
  // Every fact carries its own day, worked out on this device in the family's own time zone, so the
  // briefing can't move something to the wrong day. (The first version sent suggestions without a date,
  // and Claude took a Monday pick-up to be today.)
  const tm = ymd(addDays(d, 1));
  const day = (k) => { if (!k) return 'no date'; const n = Math.round((parse(k) - d) / 864e5), nm = DOW[parse(k).getDay()] + ' ' + fmtDL(k); return k === td ? 'TODAY, ' + nm : k === tm ? 'tomorrow, ' + nm : n < 0 ? nm + ', ' + -n + (n === -1 ? ' day ago' : ' days ago') : nm + ', in ' + n + ' days'; };
  const jf = journeyFacts(day, me);
  // Flights are told through the journey facts (with who's really travelling), so diary copies are left out,
  // and so is anything about a flight that has already gone (like checking in for it).
  const flightTimes = new Set(homeFlights().map((f) => f.date + ' ' + f.time).concat(backFlights().map((f) => f.depDate + ' ' + f.depTime)));
  const diary = (k, list) => list.filter((e) => !flightTimes.has(k + ' ' + e.time) && e.type !== 'trip').map((e) => '[' + day(k) + '] Diary: ' + (e.time ? fmtT(e.time) + (e.end ? ' to ' + fmtT(e.end) : '') : 'all day') + ', ' + e.title + ' (' + who(e) + ')');
  const goneRe = jf.gone.length ? new RegExp('\\b(' + jf.gone.map((n) => n.slice(0, 2) + '\\s?' + n.slice(2)).join('|') + ')\\b', 'i') : null;
  const away = homeCtx().awayOn(eve ? tm : td), awayNames = S.members.filter((m) => away.has(m.id)).map((m) => (me && m.id === me.id ? 'you' : m.name));
  const lines = [
    'Today is ' + DOW[d.getDay()] + ' ' + fmtDL(td, true) + '. Tomorrow is ' + DOW[parse(tm).getDay()] + ' ' + fmtDL(tm) + '. ' + (dayType || (we ? 'Weekend.' : '')),
    awayNames.length ? '[' + day(eve ? tm : td) + '] Away from home: ' + H.list(awayNames) + '.' : '',
    ...awayWeather().filter((a) => a.sum).map((a) => '[' + day(td) + '] Weather where ' + ((n) => H.list(n) + (n.length > 1 || n[0] === 'you' ? ' are' : ' is'))(a.ms.map((m) => (me && m.id === me.id ? 'you' : m.name))) + ' (' + a.w.name + '): ' + [a.sum.now + ' now, ' + a.sum.label.toLowerCase(), a.sum.rain, a.sum.high && 'high ' + a.sum.high].filter(Boolean).join(', ') + '.' + (a.tips.length ? ' What to wear: ' + tipWords(a) : '')),
    wx && !eve ? '[' + day(td) + '] Weather at home' + (homeSet().town ? ' in ' + homeSet().town.name : '') + (me && away.has(me.id) ? ' (you are away, so only useful for the others)' : '') + ': ' + [wx.now + ' now, ' + wx.label.toLowerCase(), wx.rain, wx.high && 'high ' + wx.high].filter(Boolean).join(', ') + '.' : '',
    ...tips.map((r) => '[' + day(H.wearDay(S.wx.data) ? tm : td) + '] What to wear at home: ' + r.ms.map((m) => m.name).join(' and ') + ': ' + r.text),
    ...jf.lines,
    ...diary(td, left),
    ...(eve ? diary(tm, eventsOn(addDays(d, 1))) : []),
    ...clashes.map((c) => '[' + day(c.date) + '] Clash: ' + c.kidNames.join(' and ') + ' has ' + c.e.title + ' at ' + fmtT(c.e.time) + ' but ' + c.busy.map(({ g, b }) => g.name + ' has ' + b.title).join(' and ') + '.'),
    ...due.slice(0, 5).map((x) => '[' + day(x.due) + '] To-do ' + (x.due < td ? 'overdue' : 'due') + ': ' + x.text + ' (' + who(x) + ')'),
    ...sugs.filter((s) => !(goneRe && goneRe.test(s.text + ' ' + (s.why || '')))).slice(0, 4).map((s) => '[' + day(s.date) + '] Suggested to-do: ' + s.text + (s.on && s.on !== s.date ? ' (the event itself is ' + day(s.on) + ')' : '')),
    trip ? '[' + day(t.date) + '] Trip: ' + trip + '.' : '',
    packedOn(parse(tm)).length ? '[' + day(tm) + '] Packed lunch needed for ' + packedOn(parse(tm)).map((m) => m.name).join(' and ') + '.' : '',
    ...projects().filter((p) => !p.done && p.target && p.target <= ymd(addDays(d, 30))).map((p) => { const pr = P.progress(p, S.todos); return '[' + day(p.target) + '] Project target: ' + p.title + ', ' + pr.done + ' of ' + pr.total + ' to-dos done.'; }),
    ...projectLook().slice(0, 2).map((g) => '[' + day(ymd(d)) + '] Project needs a decision: ' + g.title + '. ' + g.sub),
    ...look.slice(0, 4).map((x) => '[' + day(x.sort) + '] Further ahead: ' + x.title + (x.when && !/^\d/.test(x.when) ? ' (' + x.when + ')' : '')),
  ].filter(Boolean);
  // In the evening, once today is done, the plain briefing looks at tomorrow instead (REV-69).
  const tmD = addDays(d, 1), tmBt = breakTag(tmD), tmWe = tmD.getDay() === 0 || tmD.getDay() === 6;
  const tomorrow = { evs: eventsOn(tmD).filter((e) => e.type !== 'trip').map((e) => ({ title: e.title, time: e.time ? fmtT(e.time) : '' })), dayType: tmBt && tmBt !== bt ? tmBt + ' start' + (/s$/.test(tmBt) ? '' : 's') + '.' : tmBt || tmWe ? '' : hasTerms ? 'School tomorrow.' : '' };
  return { me, dayType, mine, family: left, started: left.length < evs.length, needs: clashes.length + due.length + sugs.length + jCount, trip, lines, eve: new Date().getHours() >= 18, tomorrow };
}
let briefBusy = false;
async function maybeBrief(me, f) {
  if (S.mode !== 'db' || !me || H.isKid(me) || S.briefAi === false || briefBusy || new Date().getHours() < 5) return;
  if (S.g.state === 'loading' || S.wx.state === 'loading') return; // wait until the diary and weather are in
  const r0 = briefRec(), td = ymd(new Date());
  const slot = briefSlot();
  if ((r0.b?.[me.id]?.d === td && r0.b[me.id].v === BRIEF_V && r0.b[me.id].slot === slot) || Date.now() - (r0.asking?.[me.id] || 0) < 600000) return;
  briefBusy = true;
  put('events', { ...r0, id: BRIEF_ID, type: 'homebrief', title: 'Briefings', asking: { ...(r0.asking || {}), [me.id]: Date.now() } });
  try {
    const { data } = await store.sb.auth.getSession(); const tok = data.session?.access_token; if (!tok) return;
    const res = await fetch('/api/ai/brief', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: me.name, today: td, hour: new Date().getHours(), minute: new Date().getMinutes(), slot, facts: f.lines, where: whereLines() }) });
    if (!res.ok) return; // out of AI reads this month, or Claude unavailable: the plain briefing stays
    const j = await res.json().catch(() => ({}));
    if (!j.enabled) { S.briefAi = false; return; }
    if (!j.text) return;
    const r = briefRec();
    put('events', { ...r, id: BRIEF_ID, type: 'homebrief', title: 'Briefings', b: { ...(r.b || {}), [me.id]: { d: td, v: BRIEF_V, slot, text: String(j.text).slice(0, 600), at: Date.now() } } });
  } catch (e) { /* the plain briefing stays */ } finally { briefBusy = false; }
}
function vHome() {
  const keep = S.who; S.who = 'all'; // Home is about the whole family; the person filter is for the other tabs
  try { return homeHTML(); } finally { S.who = keep; }
}
/* ---------- what needs someone: one ranked list for Home and each module (REV-69) ----------
   Every gap, due to-do and suggestion from every module goes into one pool, ranked by what goes wrong if
   nobody acts, then by date. Home shows the top 3; each module shows its own at the top of its tab, so
   an item lives in one module and Home only points to it.
     tier 1: travel could fail (getting to the airport, a passport and a trip coming up)
     tier 2: a child without a grown-up (clashes)
     tier 3: deadlines (overdue or due today, renewals, money, the law)
     tier 4: worth doing (other suggestions) */
// When a look-ahead item needs deciding, and how bad it is if nobody does. Returns { tier, act, mod } or
// null for items that only inform (they stay in Coming up, and their own reminder takes over when due).
//   passport that won't do for a trip: tier 1, 4 months ahead (renewal takes weeks)
//   passport to check for a trip abroad: tier 3, 6 weeks ahead
//   trip with nothing booked: tier 3, from 3 months ahead
//   a renewal that falls while you're away: tier 3, 3 weeks before the trip
//   dinners not planned this week, project gaps: tier 4, now
function lookRank(x) {
  const k = x.key, back = (n) => ymd(addDays(parse(x.sort), -n));
  if (k.startsWith('home:pp:')) return x.bad ? { tier: 1, act: back(120), mod: 'trips' } : { tier: 3, act: back(42), mod: 'trips' };
  if (k.startsWith('home:booked:')) return { tier: 3, act: back(90), mod: 'trips' };
  if (k.startsWith('home:v:')) return x.away ? { tier: 3, act: ymd(addDays(parse(x.away), -21)), mod: 'house' } : null;
  if (k.startsWith('home:meals:')) return { tier: 4, act: ymd(todayStart()), mod: 'meals' };
  if (k.startsWith('proj:')) return { tier: 4, act: ymd(todayStart()), mod: 'planner' };
  return null;
}
const HARD = new Set(['passport', 'licence', 'visa', 'ghic', 'mot', 'carins', 'cartax', 'breakdown', 'homeins', 'tvlicence', 'contract']);
function needsPool(me) {
  const d = todayStart(), td = ymd(d), ctx = homeCtx(), out = [];
  const jSoon = journeysToPlan(J.NEEDS_YOU).filter((f) => Math.round((parse(f.date) - d) / 864e5) <= J.NEEDS_YOU);
  jSoon.forEach((f) => out.push({ key: jKey(f), mod: 'trips', tier: 1, sort: f.date, card: () => journeyCard(f), fact: f }));
  const clashes = H.findClashes(ctx);
  clashes.forEach((c) => out.push({ key: c.key, mod: 'planner', tier: 2, sort: c.date, card: () => clashCard(c), fact: c }));
  // Childcare gaps and "who takes them?" (REV-70). A gap the clash card already covers isn't raised twice.
  H.findCareGaps(ctx).filter((g) => !clashes.some((c) => c.date === g.date && c.e.time >= g.from && c.e.time < g.to))
    .forEach((g) => out.push({ key: g.key, mod: modOn('school') ? 'school' : 'planner', tier: 2, sort: g.date, card: () => careCard(g), fact: g }));
  H.findLifts(ctx).forEach((x) => out.push({ key: x.key, mod: 'planner', tier: 2, sort: x.date + 'z', card: () => liftCard(x), fact: x }));
  // School holidays with nothing planned (Mayank 2026-12-19: belongs at the top, with a plan). Ranked by
  // when it needs deciding (6 weeks before), since clubs and time off go early; once that's passed, by its first day.
  H.findHolidayPlans(ctx).forEach((x) => out.push({ key: x.key, mod: modOn('school') ? 'school' : 'planner', tier: 2, sort: x.decide > ymd(todayStart()) ? x.decide : x.date, card: () => holPlanCard(x), fact: x }));
  // Everything the look-ahead rules find goes through one rule (Mayank 2026-12-19: "systematically for
  // all items"): each kind has a tier (what goes wrong) and a day it needs deciding by. From that day it's
  // in Needs you, ranked with the rest; before then it waits in Coming up. See lookRank.
  const look = H.lookAhead(ctx).concat(projectLook()).concat(bookedLook());
  look.forEach((x) => { const r = lookRank(x); if (r && r.act <= td) out.push({ key: x.key, mod: r.mod, tier: r.tier, sort: x.sort < td ? td : x.sort, row: () => lookRow(x), look: x }); });
  const ppBad = new Set(out.filter((x) => x.look?.bad).map((x) => x.look.vid));
  const nt = nextTrip(), ntSoon = nt && Math.round((parse(nt.date) - d) / 864e5) <= 21 && nt.date > td;
  S.todos.filter((t) => !isPack(t) && !isGroc(t) && !t.done && t.due && t.due <= td).forEach((t) => out.push({ key: 'todo:' + t.id, mod: t.trip ? 'trips' : 'planner', tier: 3, sort: t.due, row: () => todoItem(t), todo: t }));
  if (S.mode !== 'loading') suggestions().forEach((sg) => {
    if (sg.vid && ppBad.has(sg.vid)) return; // the passport card above already says to renew it
    const v = sg.vid ? S.events.find((e) => e.id === sg.vid) : null;
    // Something due soon after the trip is best done before you go.
    if (v && ntSoon && !V.isCelebration(v) && sg.on && sg.on >= nt.date && sg.on <= ymd(addDays(parse(tripEnd(nt)), 21))) sg = { ...sg, before: nt.title };
    const tier = v ? (HARD.has(v.cat) ? 3 : 4) : sg.src === 'mail' ? 3 : 4;
    out.push({ key: sg.key, mod: v ? (V.isCelebration(v) ? 'family' : 'house') : sg.trip ? 'trips' : 'planner', tier, sort: sg.late ? '0' : sg.date || td, row: () => sugRow(sg), sug: sg });
  });
  out.sort((a, b) => a.tier - b.tier || a.sort.localeCompare(b.sort));
  return { list: out, clashes, jSoon, look: look.filter((x) => !out.some((o) => o.key === x.key)) };
}
const lookRow = (x) => '<li class="it' + (x.bad ? ' bad' : '') + '"><span class="hwhen">' + esc(x.when) + '</span><a class="tx" href="' + esc(x.href) + '">' + esc(x.title) + '<span class="sn">' + esc(x.sub) + '</span></a>' + (x.todo ? '<span class="brk"></span><button class="btn small lt" data-looktodo="' + esc(x.key) + '" data-text="' + esc(x.todo) + '">Add to-do</button>' : '') + '<button class="x" data-sugno="' + esc(x.key) + '" aria-label="Dismiss" title="Not needed">×</button></li>';
// Trips with nothing booked yet, within 3 months (REV-70).
function bookedLook() {
  if (!modOn('trips')) return [];
  const d = todayStart(), td = ymd(d), done = new Set(sugRec().done || []);
  return trips().filter((t) => t.date > td && !t.auto && !String(t.bookings || '').trim() && Math.round((parse(t.date) - d) / 864e5) <= 90)
    .map((t) => ({ key: 'home:booked:' + t.id, when: fmtDL(t.date), sort: t.date, href: '#trips', title: 'Is ' + t.title + ' booked?', todo: 'Book ' + t.title, sub: 'No bookings saved for ' + fmtD(t.date) + (tripEnd(t) !== t.date ? ' to ' + fmtD(tripEnd(t)) : '') + '. Add them on the trip so the app can plan around them, or book soon.' }))
    .filter((x) => !done.has(x.key));
}
// Nobody is home with the children (REV-70).
function careCard(g) {
  const when = g.date === ymd(new Date()) ? 'Today' : g.date === ymd(addDays(new Date(), 1)) ? 'Tomorrow' : DOW[parse(g.date).getDay()] + ' ' + fmtD(g.date).split(' ').slice(1).join(' ');
  const names = H.list(g.kids.map((m) => m.name)), all = g.from === '08:00' && g.to === '20:00';
  const why = g.why.map(({ g: p, e }) => p.name + ': ' + (e ? e.title.replace(new RegExp('^' + p.name + '\\s*[–-]?\\s*'), '') + ' ' + fmtT(e.time) + (e.end ? ' to ' + fmtT(e.end) : '') : 'busy')).join('. ');
  const day = DOW[parse(g.date).getDay()];
  return '<section class="sec panel hclash hcare"><p class="hsrc warn">' + svgI('<circle cx="9" cy="7" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M14 20c0-2.5 1.3-4.5 3-4.5s3.5 2 3.5 4.5"/>', 15) + 'Childcare · ' + esc(when) + '</p>' +
    '<h3>Who has ' + esc(names) + (all ? '' : ' from ' + esc(fmtT(g.from)) + ' to ' + esc(fmtT(g.to))) + ' on ' + esc(day) + '?</h3>' +
    '<p class="note">' + (g.holiday ? 'No school. ' : '') + esc(why) + '.</p>' +
    (g.near ? '<p class="hrec"><b>Suggested: ask about ' + esc(g.near.e.title) + '.</b> That’s on ' + esc(DOW[parse(g.near.d).getDay()]) + ', so maybe ' + esc(day) + ' too?</p>' : '<p class="hrec"><b>Suggested:</b> a grandparent, a friend, or a holiday club. Put it in the diary so everyone knows.</p>') +
    '<div class="acts"><button class="btn small" data-new="events" data-date="' + esc(g.date) + '">Add who has them</button><button class="btn small ghost" data-sugno="' + esc(g.key) + '">It’s sorted</button></div></section>';
}
// School holiday weekdays with nothing planned: who has them, with a suggested split and one tap to use it.
const famWord = (e) => { const m = String(e.title).match(/grand(ma|pa|mother|father|parents?|ad)|granny|\bnan(a|na)?\b|\bgran\b|grampa|auntie|\baunt\b|uncle|childmind|nanny/i); return m ? m[0].charAt(0).toUpperCase() + m[0].slice(1).toLowerCase() : 'Family'; };
const dayW = (k) => DOW[parse(k).getDay()].slice(0, 3) + ' ' + parse(k).getDate();
const daysW = (ks) => H.list(ks.map(dayW)) + ' ' + MON[parse(ks[ks.length - 1]).getMonth()];
function holPlanLines(x) {
  const me = meMember();
  return x.plan.map((p) => p.who === 'family' ? 'ask ' + famWord(x.family.e) + ' about ' + daysW(p.days)
    : p.who === 'club' ? 'a holiday club on ' + daysW(p.days)
    : (me && p.who.id === me.id ? 'you take ' : p.who.name + ' takes ') + daysW(p.days) + ' off');
}
function holPlanCard(x) {
  const name = x.b.name || 'the school holiday', kids = H.list(x.kids.map((m) => m.name)), n = x.empty.length;
  const lines = holPlanLines(x), first = lines[0].charAt(0).toUpperCase() + lines[0].slice(1);
  const away = x.awayGrown.map((g) => { const w = W.whereOn(whereCtx(), g, x.empty[0]); return g.name + ' is away' + (w.away && w.name ? ' (' + w.name + ')' : ''); });
  const club = x.plan.some((p) => p.who === 'club');
  return '<section class="sec panel hclash hhol"><p class="hsrc warn">' + svgI('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', 15) + 'School holidays · ' + esc(fmtDL(x.empty[0])) + (n > 1 ? ' to ' + esc(fmtDL(x.empty[n - 1])) : '') + '</p>' +
    '<h3>What’s the plan for ' + esc(name) + '?</h3>' +
    '<p class="note">' + n + ' weekdays with nothing planned for ' + esc(kids) + '.' + (away.length ? ' ' + esc(away.join('. ')) + ' for some of it.' : '') + (x.family ? ' ' + esc(famWord(x.family.e)) + ' last had them on ' + esc(fmtD(x.family.d)) + '.' : '') + '</p>' +
    '<p class="hrec"><b>Suggested: ' + esc(H.list([first, ...lines.slice(1)])) + '.</b> ' + (x.decide <= ymd(todayStart()) ? (club ? 'Holiday clubs fill up, so book soon.' : 'Worth sorting now.') : (club ? 'Holiday clubs fill up early, so book by ' : 'Worth sorting by ') + esc(fmtD(x.decide)) + '.') + '</p>' +
    '<div class="acts"><button class="btn small" data-holplan="' + esc(x.key) + '">Use this plan</button><button class="btn small ghost" data-sugno="' + esc(x.key) + '">It’s sorted</button></div></section>';
}
// "Use this plan": each day goes in the diary so everyone can see it, and asking family or booking the
// club becomes a to-do by the decide date. All undoable.
function useHolPlan(key) {
  const x = H.findHolidayPlans(homeCtx()).find((y) => y.key === key); if (!x) return;
  const kidIds = x.kids.map((m) => m.id), kids = H.list(x.kids.map((m) => m.name)), evs = [], todos = [], me = meMember();
  for (const p of x.plan) {
    const fam = p.who === 'family' ? famWord(x.family.e) : '';
    const title = p.who === 'family' ? fam + ' has ' + kids + ' (to ask)' : p.who === 'club' ? 'Holiday club: ' + kids + ' (to book)' : p.who.name + ' off with ' + kids;
    p.days.forEach((k) => evs.push({ id: uid(), title, date: k, time: '', end: '', who: [...(p.who.id ? [p.who.id] : []), ...kidIds], repeat: 'none', notes: 'Plan for ' + (x.b.name || 'the school holiday') + '.' }));
    if (p.who === 'family' || p.who === 'club') todos.push({ id: uid(), text: p.who === 'family' ? 'Ask ' + fam + ' about ' + daysW(p.days) : 'Book a holiday club for ' + daysW(p.days), list: 'School', due: x.decide, time: '', who: me && !H.isKid(me) ? [me.id] : [], done: false, created: Date.now() });
    if (p.who.id) todos.push({ id: uid(), text: (me && p.who.id === me.id ? 'Book ' : 'Ask ' + p.who.name + ' to book ') + daysW(p.days) + ' off work', list: 'School', due: x.decide, time: '', who: [p.who.id], done: false, created: Date.now() });
  }
  evs.forEach((e) => put('events', e)); todos.forEach((t) => put('todos', t));
  toast('In the diary for ' + (x.b.name || 'the holiday') + ', with ' + todos.length + (todos.length === 1 ? ' to-do' : ' to-dos'), () => { evs.forEach((e) => del('events', e.id, true)); todos.forEach((t) => del('todos', t.id, true)); });
}
// A child's plan with no grown-up on it: who's taking them? (REV-70)
function liftCard(x) {
  const e = x.e, me = meMember(), when = x.date === ymd(new Date()) ? 'Today' : x.date === ymd(addDays(new Date(), 1)) ? 'Tomorrow' : DOW[parse(x.date).getDay()];
  const kids = H.list(x.kids.map((m) => m.name)), title = String(e.title).replace(new RegExp('^(' + x.kids.map((m) => m.name).join('|') + ')\\s*[–-]\\s*'), '');
  const btns = x.free.map((g) => '<button class="btn small' + (x.free.length === 1 || (me && g.id === me.id) ? '' : ' ghost') + '" data-lift="' + esc(e.id) + '" data-by="' + esc(g.id) + '">' + esc(me && g.id === me.id ? 'I’ll take ' + kids : g.name + ' takes ' + kids) + '</button>').join('');
  return '<section class="sec panel hclash hlift"><p class="hsrc">' + svgI('<path d="M5 17h14l-1.5-5h-11z"/><circle cx="8" cy="18" r="1.5"/><circle cx="16" cy="18" r="1.5"/><path d="M7 12l1.5-4h7l1.5 4"/>', 15) + 'Getting there · ' + esc(when) + '</p>' +
    '<h3>Who’s taking ' + esc(kids) + ' to ' + esc(title) + ' at ' + esc(fmtT(e.time)) + '?</h3>' +
    '<p class="note">' + esc(H.list(x.free.map((g) => (me && g.id === me.id ? 'You' : g.name)))) + (x.free.length === 1 ? ' is' : ' are') + ' free then.</p>' +
    '<div class="acts">' + btns + '<button class="btn small ghost" data-sugno="' + esc(x.key) + '">It’s sorted</button></div></section>';
}
// Cards stand alone; rows next to each other share one panel.
function poolHTML(items) {
  let h = '', rows = '';
  const flush = () => { if (rows) h += '<section class="sec panel hlook"><ul class="items">' + rows + '</ul></section>'; rows = ''; };
  for (const x of items) { if (x.card) { flush(); h += x.card(); } else rows += x.row(); }
  flush(); return h;
}
// The top of a module's tab: what isn't sorted yet in that module (REV-69).
function notSortedHTML(mod) {
  if (S.mode === 'loading') return '';
  const l = needsPool(meMember()).list.filter((x) => x.mod === mod && !isTask(x)); if (!l.length) return '';
  return '<div class="notsorted"><div class="sechead"><h2>Not sorted yet</h2><span class="meta">' + l.length + '</span></div>' + poolHTML(l.slice(0, 5)) + (l.length > 5 ? '<p class="note">' + (l.length - 5) + ' more on Home.</p>' : '') + '</div>';
}
// Coming up: the next week, the next trip, projects and later dates, in date order, one line each.
function comingUp(ctx, clashes, look) {
  const d0 = todayStart(), td = ymd(d0), rows = [];
  for (let i = 1; i <= 7; i++) {
    const d = addDays(d0, i), k = ymd(d), evs = eventsOn(d).filter((e) => e.type !== 'trip' && !e.jrny), prev = addDays(d, -1);
    const bt = breakTag(d) && breakTag(d) !== breakTag(prev) ? breakTag(d) + ' start' + (/s$/.test(breakTag(d)) ? '' : 's') : '';
    const tr = tripOn(k), trStart = tr && tr.date === k, cl = clashes.filter((c) => c.date === k).length;
    if (!evs.length && !bt) continue;
    if (tr && !trStart && !evs.length) continue;
    const names = evs.slice(0, 2).map((e) => (e.time ? fmtT(e.time) + ' ' : '') + e.title);
    rows.push({ sort: k, when: i === 1 ? 'Tomorrow' : DOW[d.getDay()].slice(0, 3) + ' ' + d.getDate(), title: names.join(', ') + (evs.length > 2 ? ' +' + (evs.length - 2) + ' more' : '') || bt, sub: [names.length && bt, cl && (cl === 1 ? '1 clash' : cl + ' clashes')].filter(Boolean).join(' · '), href: '#week' });
  }
  const t = nextTrip();
  if (t && Math.round((parse(t.date) - d0) / 864e5) <= 60) {
    const todos = tripTodos(t), pack = S.todos.filter((x) => x.trip === t.id && isPack(x)), n = Math.round((parse(t.date) - d0) / 864e5);
    rows.push({ sort: t.date, when: n <= 0 ? 'Now' : fmtDL(t.date), title: t.title + ' trip ' + tripWhen(t), sub: ((r) => r.filter((x) => x.ok).length + ' of ' + r.length + ' ready' + (r.some((x) => x.bad) ? ' · ' + r.find((x) => x.bad).text : ''))(tripReady(t)), href: '#trips' });
  }
  projects().filter((p) => !p.done && p.target).forEach((p) => { const pr = P.progress(p, S.todos); rows.push({ sort: p.target, when: fmtDL(p.target), title: p.title, sub: (pr.total ? pr.done + ' of ' + pr.total + ' done' : 'No steps yet') + ' · project target', href: '#project-' + p.id }); });
  look.forEach((x) => rows.push({ ...x }));
  rows.sort((a, b) => a.sort.localeCompare(b.sort));
  const shown = S.upAll ? rows : rows.slice(0, 8);
  return rows.length ? '<section class="sec panel hlook hup"><ul class="items">' + shown.map((x) => x.key ? lookRow(x) : '<li class="it"><span class="hwhen">' + esc(x.when) + '</span><a class="tx" href="' + esc(x.href) + '">' + esc(x.title) + (x.sub ? '<span class="sn">' + esc(x.sub) + '</span>' : '') + '</a></li>').join('') + '</ul>' +
    (rows.length > 8 ? '<button class="linkish" data-upall="1">' + (S.upAll ? 'Show fewer' : 'Show ' + (rows.length - 8) + ' more') + '</button>' : '') + '</section>' : '<section class="sec panel"><p class="empty">Nothing coming up in the next week.</p></section>';
}
const isTask = (x) => !!x.todo || (!!x.sug && x.sug.kind !== 'events');
// To do on Home: overdue and due to-dos, then suggested ones, ranked as in the pool; the rest on To-dos.
function tasksHTML(tasks) {
  if (!tasks.length) return '';
  const shown = tasks.slice(0, 4), rest = tasks.length - shown.length;
  return '<div class="sechead"><h2>To do</h2><a class="linkish" href="#todos">' + (rest > 0 ? rest + ' more' : 'All to-dos') + '</a></div>' +
    '<section class="sec panel hlook htasks"><ul class="items">' + shown.map((x) => x.row()).join('') + '</ul></section>';
}
function homeHTML() {
  ensureWeather();
  const now = new Date(), d = todayStart(), td = ymd(d), me = meMember(), ctx = homeCtx();
  const hello = now.getHours() < 12 ? 'Good morning' : now.getHours() < 18 ? 'Good afternoon' : 'Good evening';
  const pool = needsPool(me), { clashes, jSoon } = pool, all = pool.list;
  // Needs you is for what needs thinking about or deciding; tasks (to-dos and suggested to-dos) have their
  // own list below it (Mayank 2026-12-19: a to-do is different from something to think about).
  const list = all.filter((x) => !isTask(x)), tasks = all.filter(isTask);
  // Journeys further off than Needs you still show in Coming up, with their suggestion.
  const later = journeysToPlan(J.PLAN_AHEAD).filter((f) => !jSoon.includes(f)).map((f) => { const { rec } = journeyAdvice(f, me); if (f.back) return { key: jKey(f), when: fmtDL(f.date), sort: f.date, href: '#trips', title: 'Plan getting home from ' + J.airportName(f) + ' after ' + J.backName(f), sub: 'Suggested: ' + recWords(f, rec, me) + '. ' + rec.why }; return { key: jKey(f), when: fmtDL(f.date), sort: f.date, href: '#trips', title: 'Plan getting to ' + J.airportName(f) + (f.to ? ' for the flight to ' + f.to : ''), sub: (f.leave ? 'Leave home by about ' + fmtT(f.leave.time) + '. ' : '') + 'Suggested: ' + (rec.how === 'lift' ? howLabel('lift', rec.by) : J.HOW[rec.how].label.toLowerCase()) + '. ' + rec.why }; });
  const look = later.concat(pool.look).sort((a, b) => a.sort.localeCompare(b.sort));
  const due = all.filter((x) => x.todo).map((x) => x.todo), sugs = all.filter((x) => x.sug).map((x) => x.sug);
  const f = briefFacts(me, clashes, due, sugs, look.slice(0, 6), jSoon.length);
  f.lines.push(...needFacts(all, me));
  f.needs = all.length;
  const saved = me && briefRec().b?.[me.id]; const ai = saved && saved.d === td && saved.v === BRIEF_V && saved.slot === briefSlot();
  setTimeout(() => { if (S.view === 'home') maybeBrief(me, f); }, 1500);
  // In the evening, once today's plans are over, Today turns into Tomorrow.
  const eve = now.getHours() >= 18, nowM = now.getHours() * 60 + now.getMinutes();
  const evs = eventsOn(d), left = evs.filter((e) => !e.time || +e.time.slice(0, 2) * 60 + +e.time.slice(3, 5) >= nowM - 60);
  const showTm = eve && !left.length, day = showTm ? addDays(d, 1) : d, dk = ymd(day), dayEvs = showTm ? eventsOn(day) : evs;
  const dinner = mealName(mealOn(day)), dueN = S.todos.filter((t) => !isPack(t) && !isGroc(t) && !t.done && t.due && t.due <= dk).length;
  const pick = !me ? '<div class="hme"><span class="note">Which one are you? The briefing is written for you.</span><div class="chips">' + S.members.filter((m) => !H.isKid(m)).concat(S.members.every(H.isKid) ? S.members : []).map((m) => '<button class="chip" data-hme="' + esc(m.id) + '">' + face(m) + esc(m.name) + '</button>').join('') + '</div></div>' : '';
  const top = S.needsAll ? list : list.slice(0, 3), rest = list.length - top.length;
  const moreTxt = rest > 0 ? list.slice(3, 5).map((x) => x.todo ? x.todo.text : x.sug ? x.sug.text : x.look ? x.look.title : '').filter(Boolean).join(' · ') : '';
  return '<div class="home">' +
    '<div class="hhero"><div class="hhead"><div><p class="day">' + esc(DOW[d.getDay()] + ' ' + d.getDate() + ' ' + MONL[d.getMonth()]) + '</p><h1 class="hhello">' + hello + (me ? ', ' + esc(me.name) : '') + '</h1></div><button class="btn qahome" data-qa="1">+ Add anything</button></div>' +
    '<section class="panel hbrief"><span class="wlab">Your briefing</span><p class="hbtext">' + esc(ai ? saved.text : H.plainBrief(f)) + '</p><p class="note">' + (ai ? 'Written for you at ' + esc(new Date(saved.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) : 'From your diary, to-dos and the modules you use') + '</p>' + pick + '</section></div>' +
    '<div class="grid2"><div>' +
    '<div class="sechead"><h2>Needs you</h2>' + (list.length ? '<span class="meta">' + (rest > 0 ? top.length + ' of ' + list.length : list.length) + '</span>' : '') + '</div>' +
      (list.length ? poolHTML(top) + (rest > 0 ? '<button class="linkish hmore" data-needsall="1">' + rest + ' more' + (moreTxt ? ': ' + esc(moreTxt) + (rest > 2 ? '…' : '') : '') + '</button>' : S.needsAll && list.length > 3 ? '<button class="linkish hmore" data-needsall="1">Show fewer</button>' : '') : '<div class="sec panel"><p class="empty">Nothing needs you right now.</p></div>') +
    tasksHTML(tasks) +
    '<section class="sec panel htoday"><div class="sechead"><h2>' + (showTm ? 'Tomorrow' : 'Today') + '</h2><a class="btn small ghost" href="#today" style="text-decoration:none;display:inline-flex;align-items:center">Diary</a></div>' + calNote() +
      (dayEvs.length ? '<ul class="sched">' + dayEvs.map((e) => evRow(e, day, now)).join('') + '</ul>' : '<p class="empty">Nothing in the diary ' + (showTm ? 'tomorrow' : 'today') + '.</p>') +
      '<div class="htiles">' + (modOn('meals') ? '<a href="#meals" class="tdin"><span class="meta">' + svgI('<path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M17 21V3c-2 1-3 3.5-3 7 0 2 1 3 3 3"/>', 15) + 'Dinner</span><b>' + esc(dinner || (awayTrip(dk) ? 'Away' : 'Not planned')) + '</b></a>' : '') + '<a href="#todos" class="tdue"><span class="meta">' + svgI('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>', 15) + 'Due ' + (showTm ? 'by tomorrow' : 'today') + '</span><b>' + (dueN ? dueN + (dueN === 1 ? ' to-do' : ' to-dos') : 'Nothing') + '</b></a></div></section>' +
    wxHTML() +
    '</div><div>' +
    '<div class="sechead"><h2>Coming up</h2><a class="linkish" href="#week">Week</a></div>' + comingUp(ctx, clashes, look) +
    '</div></div></div>';
}
function homeTownSettings() {
  const t = homeSet().town;
  return '<div class="sechead" style="margin-top:32px" id="hometown"><h2>Home town</h2></div><div class="panel"><p class="note">' + (t ? 'Weather and what to wear on Home are for <b>' + esc(t.place) + '</b>. ' : 'Used for the weather and what to wear on Home. ') + 'Only the town’s rough map position is sent to the free weather service Open-Meteo, never your address.</p>' + townFormHTML(t ? 'Change town' : 'Your town or city') + (t ? '<button class="linkish" data-notown="1">Turn weather off</button>' : '') + '</div>';
}

const VIEWS = { home: vHome, today: vToday, week: vWeek, school: vSchool, meals: vMeals, trips: vTrips, todos: vTodos, projects: vProjects, house: vHouse, family: vFamily, board: vBoard, health: () => vSoon('health'), money: () => vSoon('money') };
function render() {
  const out = S.mode === 'auth' || S.mode === 'setup';
  document.body.classList.toggle('signed-out', out);
  document.body.classList.toggle('boardmode', !out && S.view === 'board');
  document.body.classList.toggle('homeview', !out && S.view === 'home');
  $('qaFab').hidden = S.mode !== 'db';
  $('qaOpen').hidden = S.mode !== 'db';
  if (S.mode === 'loading') return;
  if (out) { $('view').innerHTML = S.mode === 'auth' ? vAuth() : vSetup(); return; }
  const on = modsOn();
  if (!M.tabOn(S.view, on)) { S.view = 'home'; history.replaceState(null, '', location.pathname + location.search + '#home'); }
  renderNav(on);
  renderChips();
  const navId = M.navOf(S.view)?.id;
  for (const a of $('tabbar').querySelectorAll('a')) a.setAttribute('aria-current', a.dataset.nav === navId ? 'page' : 'false');
  $('moreBtn').setAttribute('aria-current', $('moreSheet').querySelector('[data-nav="' + navId + '"]') ? 'page' : 'false');
  for (const a of $('tabs').querySelectorAll('a')) a.setAttribute('aria-current', a.dataset.nav === navId ? 'page' : 'false');
  const ae = document.activeElement; const keep = ae && ae.closest && ae.closest('#addTodo,#addPTodo,#addGroc,#famForm,#mailForm,#addBreak,.addpack,.addtt,.townForm,.whereForm'); if (keep) return;
  gIndex = [];
  if (S.g.state === 'ok' && calRange && wantRange() !== calRange) loadCalEvents().then(render, gFail);
  $('view').innerHTML = (M.PLANNER_STRIP.includes(S.view) ? plannerNav() : '') + VIEWS[S.view]();
  if (justTicked) for (const b of $('view').querySelectorAll('[data-tog]')) if (b.dataset.id === justTicked) b.closest('li,label')?.classList.add('pop');
}
let justTicked = '', tickT = null, enterT = null;

/* ---------- dialog ---------- */
const dlg = $('dlg'), df = $('dform'); let cur = null;
function openDlg(c, obj, isNew, opts = {}) {
  cur = { c, obj, isNew, after: opts.after }; const o = obj; let h = '<h2>' + (isNew ? 'New ' : 'Edit ') + (o.type === 'vault' ? (V.isCelebration(o) ? 'birthday or anniversary' : 'House date') : o.type === 'recipe' ? 'recipe' : o.type === 'meal' ? SLOT_LABEL[slotOf(o)].toLowerCase() : isGroc(o) && c === 'todos' ? 'grocery item' : o.type === 'trip' ? 'trip' : o.type === 'project' ? 'project' : c === 'events' ? 'event' : c === 'todos' ? 'to-do' : 'reminder') + '</h2>';
  const picks = '<label>Who</label><div class="picks">' + S.members.map((m) => '<label><input type="checkbox" name="who" value="' + esc(m.id) + '"' + (whoArr(o).includes(m.id) ? ' checked' : '') + '>' + face(m) + esc(m.name) + '</label>').join('') + '</div><p class="note">Leave everyone unticked for a whole-family item.</p>';
  if (o.type === 'vault') h += vaultForm(o, picks);
  else if (o.type === 'trip') h += '<label for="f_t">Where to</label><input id="f_t" name="title" value="' + esc(o.title) + '" placeholder="Lisbon" required><div class="row2"><div><label for="f_d">From</label><input type="date" id="f_d" name="date" value="' + esc(o.date) + '" required></div><div><label for="f_u">To</label><input type="date" id="f_u" name="until" value="' + esc(o.until) + '" required></div></div>' + picks.replace('Leave everyone unticked for a whole-family item.', 'Leave everyone unticked if the whole family is going.') + '<label for="f_b">Bookings</label><textarea id="f_b" name="bookings" rows="5" placeholder="Flights, hotel, car hire, reference numbers…">' + esc(o.bookings) + '</textarea><label for="f_n">Notes</label><input id="f_n" name="notes" value="' + esc(o.notes) + '">';
  else if (o.type === 'project') h += '<label for="f_t">Project</label><input id="f_t" name="title" value="' + esc(o.title) + '" placeholder="Redo the garden, a birthday party, sort the loft…" required><label for="f_g">Target date (optional)</label><input type="date" id="f_g" name="target" value="' + esc(o.target) + '">' + picks.replace('Leave everyone unticked for a whole-family item.', 'Who’s on it? Leave everyone unticked for a whole-family project.') + '<label for="f_n">Notes</label><textarea id="f_n" name="notes" rows="5" placeholder="Ideas, links, measurements, who to call…">' + esc(o.notes) + '</textarea>';
  else if (o.type === 'recipe') h += '<label for="f_t">Name</label><input id="f_t" name="title" value="' + esc(o.title) + '" required><label for="f_i">Ingredients (one per line)</label><textarea id="f_i" name="ingredients" rows="7">' + esc(o.ingredients) + '</textarea><label for="f_k">Link (optional)</label><input id="f_k" name="link" type="url" value="' + esc(o.link) + '" placeholder="https://"><label for="f_g">Tags (optional, comma separated)</label><input id="f_g" name="tags" value="' + esc(o.tags) + '" placeholder="Quick, Vegetarian"><label for="f_n">Notes</label><input id="f_n" name="notes" value="' + esc(o.notes) + '">';
  else if (o.type === 'meal') h += '<p class="note">' + esc(fmtD(o.date)) + '</p><label for="f_p">From your recipes</label><select id="f_p" name="recipe"><option value="">None</option>' + recipes().map((r) => '<option value="' + esc(r.id) + '"' + (o.recipe === r.id ? ' selected' : '') + '>' + esc(r.title) + '</option>').join('') + '</select><label for="f_t">Or type it</label><input id="f_t" name="title" value="' + esc(o.recipe ? '' : o.title) + '" placeholder="' + esc(SLOT_PH[slotOf(o)]) + '"><p class="note">Leave both empty to clear it.' + (autoGroc() ? ' A recipe’s ingredients go on the Groceries list.' : '') + '</p>';
  else if (c === 'events') h += '<label for="f_t">What</label><input id="f_t" name="title" value="' + esc(o.title) + '" required><label for="f_d">Date</label><input type="date" id="f_d" name="date" value="' + esc(o.date) + '" required><div class="row2"><div><label for="f_s">Starts</label><input type="time" id="f_s" name="time" value="' + esc(o.time) + '"></div><div><label for="f_e">Ends</label><input type="time" id="f_e" name="end" value="' + esc(o.end) + '"></div></div>' + picks +
    '<div class="row2"><div><label for="f_r">Repeats</label><select id="f_r" name="repeat">' + REPEATS.map(([v, l]) => '<option value="' + v + '"' + ((o.repeat || 'none') === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></div><div><label for="f_u">Until (optional)</label><input type="date" id="f_u" name="until" value="' + esc(o.until) + '"></div></div><label for="f_n">Notes</label><input id="f_n" name="notes" value="' + esc(o.notes) + '">';
  const tripSel = c === 'todos' && !isPack(o) ? (() => { const ts = trips().filter((t) => tripEnd(t) >= ymd(new Date()) || t.id === o.trip); return ts.length ? '<label for="f_trip">Trip</label><select id="f_trip" name="trip"><option value="">Not part of a trip</option>' + ts.map((t) => '<option value="' + esc(t.id) + '"' + (o.trip === t.id ? ' selected' : '') + '>' + esc(t.title) + ' trip</option>').join('') + '</select>' : ''; })() : '';
  if (c === 'todos' && isGroc(o)) h += '<label for="f_t">Item</label><input id="f_t" name="text" value="' + esc(o.text) + '" required>' + (grocFor(o) ? '<p class="note">For ' + esc(grocFor(o)) + '</p>' : '');
  else if (c === 'todos') h += '<label for="f_t">To-do</label><input id="f_t" name="text" value="' + esc(o.text) + '" required><div class="row2"><div><label for="f_l">List</label><input id="f_l" name="list" value="' + esc(o.list || 'Home') + '" list="lists"><datalist id="lists">' + LISTS.map((l) => '<option value="' + l + '">').join('') + '</datalist></div><div><label for="f_d">Due</label><input type="date" id="f_d" name="due" value="' + esc(o.due) + '"></div></div>' + (isPack(o) ? '' : '<label for="f_s">Remind me at (optional)</label><input type="time" id="f_s" name="time" value="' + esc(o.time) + '">') + picks;
  if (c === 'todos' && !isGroc(o)) h += tripSel;
  if (c === 'todos' && !isGroc(o) && !isPack(o)) { const ps = projects().filter((p) => !p.done || p.id === o.project); if (ps.length) h += '<label for="f_pj">Project</label><select id="f_pj" name="project"><option value="">Not part of a project</option>' + ps.map((p) => '<option value="' + esc(p.id) + '"' + (o.project === p.id ? ' selected' : '') + '>' + esc(p.title) + '</option>').join('') + '</select>'; }
  h += '<div class="acts">' + (isNew || opts.noDelete ? '' : '<button type="button" class="btn danger" id="dDel">Delete</button>') + '<button type="button" class="btn ghost" id="dCancel">Cancel</button><button class="btn" value="save">Save</button></div>';
  df.innerHTML = h; try { dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); } setTimeout(() => $('f_t')?.focus(), 30);
}
df.addEventListener('submit', (e) => {
  e.preventDefault(); if (!cur) return; const fd = new FormData(df); const o = { ...cur.obj };
  for (const [k, v] of fd.entries()) if (k !== 'who') o[k] = String(v).trim();
  o.who = fd.getAll('who').map(String); if (o.list === '') o.list = 'Home';
  if (cur.c === 'todos' && !o.due) o.time = '';
  if (cur.c === 'todos' && isGroc(cur.obj) && normI(o.text) !== normI(cur.obj.text)) { delete o.auto; delete o.parts; delete o.key; } // renamed by hand: the app won't take it off
  if (fd.has('trip')) { if (o.trip) { if (cur.c === 'todos') o.list = 'Trip'; } else { delete o.trip; if (o.list === 'Trip') o.list = 'Home'; } }
  if (fd.has('project') && !o.project) delete o.project;
  if (o.type === 'project') { o.done = !!cur.obj.done; if (!o.created) o.created = Date.now(); }
  if (o.type === 'trip') { delete o.auto; o.repeat = 'daily'; o.time = ''; o.end = ''; if (!o.until || o.until < o.date) o.until = o.date; }
  if (o.type === 'vault') { o.every = +o.every || 0; o.lead = +o.lead || 0; o.noYear = V.isCelebration(o) && fd.has('noYear'); }
  if (o.type === 'meal' && o.recipe) o.title = '';
  if (o.type === 'meal' && !o.recipe && !o.title) { const had = S.events.some((x) => x.id === o.id); dlg.close(); cur = null; if (had) del('events', o.id); return; }
  const after = cur.after; put(cur.c, o); dlg.close(); cur = null; if (after) after(o);
});
df.addEventListener('click', (e) => { if (e.target.id === 'dCancel') { dlg.close(); cur = null; } if (e.target.id === 'dDel' && cur) { const { c, obj } = cur; dlg.close(); cur = null; if (obj.type === 'trip') { S.todos.filter((x) => x.trip === obj.id).forEach((x) => del('todos', x.id)); } if (obj.type === 'project') { deleteProject(obj); return; } del(c, obj.id); } });

/* ---------- the Vault: birthdays, renewals, expiry dates and check-ups (see vault.js) ---------- */
// Vault items are items records (kind events, type vault). Birthdays and anniversaries also show as all-day
// events on Today, Week and the board; everything else turns into a suggested to-do when it's time to act.
S.vaultBy = 'cat'; try { S.vaultBy = localStorage.getItem('fh-vaultby') || 'cat'; } catch (e) {}
const memNames = (ids) => (ids || []).map(mem).filter(Boolean).map((m) => m.name).join(' and ');
const vaultItems = () => S.events.filter((e) => e.type === 'vault' && e.date);
// Birthdays and anniversaries belong to Family and always count. Everything else is the House module's.
const vaultVisible = () => vaultItems().filter((v) => V.isCelebration(v) || modOn('house'));
const vName = (v) => V.vaultName(v, memNames);
const fmtDL = (s, year) => { const d = parse(s); return d.getDate() + ' ' + MON[d.getMonth()] + (year ? ' ' + d.getFullYear() : ''); };
const todayStart = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
function celebrationsOn(d) {
  const k = ymd(d);
  return vaultItems().filter((v) => V.isCelebration(v) && forWho(v) && V.nextDate(v, d) === k).map((v) => {
    const yrs = V.yearsAt(v, k);
    return { id: v.id, title: vName(v) + (yrs ? (v.cat === 'birthday' ? ' (' + yrs + ')' : ' (' + yrs + (yrs === 1 ? ' year)' : ' years)')) : ''), date: k, time: '', end: '', who: whoArr(v), type: 'vault' };
  });
}
function vWhen(st) {
  const d = st.days;
  if (d < 0) return 'Ran out ' + fmtDL(st.next, true);
  if (d === 0) return 'Today'; if (d === 1) return 'Tomorrow';
  if (d <= 60) return 'in ' + d + ' days';
  if (d < 730) { const m = Math.round(d / 30.4); return 'in ' + m + (m === 1 ? ' month' : ' months'); }
  return 'in ' + Math.round(d / 365) + ' years';
}
const vNow = (c) => ({ Renew: 'Renew now', Book: 'Book now', Compare: 'Shop around now', Review: 'Review now', Send: 'Send it in', Card: 'Get a card' }[c.todo('x').split(' ')[0]] || 'Sort it now');
function vDetail(v, st) {
  const c = V.catOf(v), every = V.everyOf(v), lab = (V.EVERY.find(([n]) => n === every) || [0, 'every ' + every + ' months'])[1].toLowerCase();
  if (V.isCelebration(v)) { const yrs = V.yearsAt(v, st.next); return fmtDL(st.next) + (yrs ? (c.id === 'birthday' ? ' · turns ' + yrs : ' · ' + yrs + ' years') : ''); }
  const what = c.expires ? (st.days < 0 ? 'Ran out ' : 'Runs out ') : c.renews ? 'Renews ' : 'Due ';
  return what + fmtDL(st.next, true) + (st.state === 'later' || st.state === 'soon' ? ' · ' + ({ Compare: 'shop around', Send: 'send it', Card: 'card' }[c.todo('x').split(' ')[0]] || c.todo('x').split(' ')[0].toLowerCase()) + ' from ' + fmtDL(st.act, parse(st.act).getFullYear() !== new Date().getFullYear()) : '') + (every ? ' · ' + lab : '');
}
function vRow(v, st, compact) {
  const c = V.catOf(v), flag = st.state === 'expired' ? '<span class="vflag late">' + (c.deadline ? 'Missed' : 'Expired') + '</span>' : st.state === 'act' && !V.isCelebration(v) ? '<span class="vflag">' + vNow(c) + '</span>' : '';
  return '<li class="it vrow" data-edit="events" data-id="' + esc(v.id) + '" tabindex="0"><span class="vdot" style="--c:' + esc(firstColor(v)) + '"></span><span class="tx">' + esc(vName(v)) +
    '<span class="sn">' + esc(vDetail(v, st)) + '</span>' + (compact ? '' : '<span class="who">' + whoTags(v) + (S.vaultBy === 'person' ? '<span class="ltag">' + esc(c.group) + '</span>' : '') + '</span>') + '</span>' +
    flag + (st.state === 'expired' ? '' : '<span class="meta' + (st.days <= 14 ? ' soon' : '') + '">' + esc(vWhen(st)) + '</span>') + '</li>';
}
const vSort = (a, b) => (a.st.next || '9').localeCompare(b.st.next || '9');
// What needs doing or is coming up soon: expired first, then by date.
const VQUICK = ['birthday', 'anniversary', 'passport', 'licence', 'mot', 'carins', 'homeins', 'boiler', 'tvlicence', 'dentist', 'optician', 'contract'];
function vHouse() {
  const today = todayStart(), houseItems = () => vaultItems().filter((v) => !V.isCelebration(v)), all = houseItems().filter(forWho).map((v) => ({ v, st: V.vaultStatus(v, today) })).sort(vSort);
  const by = S.vaultBy === 'person' ? 'person' : 'cat';
  const seg = '<div class="seg" role="group" aria-label="Group by"><button class="chip" data-vby="cat" aria-pressed="' + (by === 'cat') + '">By category</button><button class="chip" data-vby="person" aria-pressed="' + (by === 'person') + '">By person</button></div>';
  const head = '<div class="sechead"><h2>House</h2><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' + (all.length ? seg : '') + '<button class="btn" data-vnew="">+ Add</button></div></div>' +
    '<p class="note">Renewals, documents, the car, the home and check-ups the family can’t miss. When it’s time to act, a to-do is suggested. Only names and dates are kept here, never passport, licence or policy numbers. Birthdays and anniversaries are on the Family tab.</p>';
  const used = new Set(houseItems().map((v) => v.cat));
  const ideas = VQUICK.filter((id) => !V.isCelebration(V.VCAT[id]) && !used.has(id));
  const quick = (lead) => '<div class="vquick">' + (lead ? '<span class="meta">' + lead + '</span>' : '') + ideas.map((id) => '<button class="chip" data-vnew="' + id + '">+ ' + esc(V.VCAT[id].label) + '</button>').join('') + '</div>';
  if (!all.length) return head + '<div class="panel"><p class="empty">' + (houseItems().length ? 'Nothing here for ' + esc(mem(S.who)?.name || 'this person') + ' yet.' : 'Nothing here yet. Start with the dates that would hurt to miss: insurance, the MOT, passports.') + '</p>' + quick('') + '</div>';
  const soon = all.filter(({ st }) => st.state === 'expired' || st.state === 'act' || st.days <= 30);
  let h = head + (soon.length ? '<section class="panel sec vault vsoon"><div class="sechead"><h3>Needs attention or coming up</h3><span class="meta">' + soon.length + '</span></div><ul class="items">' + soon.map(({ v, st }) => vRow(v, st)).join('') + '</ul></section>' : '');
  // Anything already under "Needs attention or coming up" isn't listed again below it (REV-68).
  const rest = all.filter((x) => !soon.includes(x));
  let groups;
  if (by === 'person') {
    groups = S.members.map((m) => [m.name, rest.filter(({ v }) => whoArr(v).includes(m.id)), m.color]).concat([['Whole family', rest.filter(({ v }) => !whoArr(v).length), 'var(--fam)']]);
  } else groups = V.VGROUPS.filter((g) => g !== 'Celebrations').map((g) => [g, rest.filter(({ v }) => V.catOf(v).group === g)]);
  h += (rest.length && soon.length ? '<h3 class="daylabel">Later</h3>' : '') + '<div class="lists vgroups">' + groups.filter(([, l]) => l.length).map(([g, l, col]) => '<section class="panel vault"><div class="sechead"><h3>' + (col ? '<span class="dot" style="background:' + esc(col) + '"></span> ' : '') + esc(g) + ' <span class="meta">' + l.length + '</span></h3></div><ul class="items">' + l.map(({ v, st }) => vRow(v, st)).join('') + '</ul></section>').join('') + '</div>';
  return h + (ideas.length ? quick('Add') : '');
}
// Family > Birthdays and anniversaries (they used to live in the Vault).
function celebrationsSettings() {
  const today = todayStart(), l = vaultItems().filter((v) => V.isCelebration(v)).map((v) => ({ v, st: V.vaultStatus(v, today) })).sort(vSort);
  return '<div class="sechead" style="margin-top:32px" id="birthdays"><h2>Birthdays and anniversaries</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small ghost" data-vnew="birthday">+ Birthday</button><button class="btn small ghost" data-vnew="anniversary">+ Anniversary</button></div></div>' +
    '<p class="note">They show in the diary on the day, and a card-and-present to-do is suggested beforehand. Add grandparents, cousins and friends too.</p>' +
    (l.length ? '<ul class="items panel vault">' + l.map(({ v, st }) => vRow(v, st)).join('') + '</ul>' : '<div class="panel"><p class="empty">None yet.</p></div>');
}
function vDateLabel(c) { return c.id === 'birthday' ? 'Date of birth' : V.isCelebration(c) ? 'Date' : c.expires ? 'Expiry date' : c.renews ? 'Renewal date' : c.deadline ? 'Deadline' : c.every ? 'Next due' : 'Date'; }
function vaultForm(o, picks) {
  const c = V.catOf(o), every = V.everyOf(o), lead = o.lead === '' || o.lead == null ? c.lead : +o.lead;
  const opt = (pairs, sel) => pairs.map(([n, l]) => '<option value="' + n + '"' + (n === sel ? ' selected' : '') + '>' + l + '</option>').join('') + (pairs.some(([n]) => n === sel) ? '' : '<option value="' + sel + '" selected>' + sel + '</option>');
  return '<label for="f_vc">What kind</label><select id="f_vc" name="cat">' + V.VGROUPS.filter((g) => g === 'Celebrations' || modOn('house')).map((g) => '<optgroup label="' + g + '">' + V.VCATS.filter((x) => x.group === g).map((x) => '<option value="' + x.id + '"' + (x.id === c.id ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('') + '</optgroup>').join('') + '</select>' +
    '<label for="f_t" id="f_tl">' + esc(c.name || 'Name (optional)') + '</label><input id="f_t" name="title" value="' + esc(o.title) + '" placeholder="' + esc(c.ph || '') + '">' +
    '<label for="f_d" id="f_dl">' + vDateLabel(c) + '</label><input type="date" id="f_d" name="date" value="' + esc(o.date) + '" required>' +
    '<label class="switch" id="f_nyw"' + (V.isCelebration(c) ? '' : ' hidden') + '><input type="checkbox" name="noYear"' + (o.noYear ? ' checked' : '') + '> Don’t know the year (any year will do)</label>' +
    '<div class="row2"><div><label for="f_ev">Comes round</label><select id="f_ev" name="every">' + opt(V.EVERY, every) + '</select></div><div><label for="f_ld">Suggest a to-do</label><select id="f_ld" name="lead">' + opt(V.LEADS, lead) + '</select></div></div>' +
    picks.replace('Leave everyone unticked for a whole-family item.', 'Leave everyone unticked for the whole family or the house.') +
    '<label for="f_n">Notes</label><input id="f_n" name="notes" value="' + esc(o.notes) + '" placeholder="Where it’s kept, who it’s with"><p class="note">Keep document and policy numbers out. Names and dates are all the Vault needs.</p>';
}
// Picking a different kind in the form updates the labels and the usual timings.
df.addEventListener('change', (e) => {
  if (e.target.id !== 'f_vc') return;
  const c = V.VCAT[e.target.value] || V.VCAT.other;
  $('f_tl').textContent = c.name || 'Name (optional)'; $('f_t').placeholder = c.ph || ''; $('f_dl').textContent = vDateLabel(c);
  $('f_nyw').hidden = !V.isCelebration(c); $('f_ev').value = String(c.every); $('f_ld').value = String(c.lead);
});
function newVault(cat) {
  const c = V.VCAT[cat] || V.VCAT.birthday;
  openDlg('events', { id: uid(), type: 'vault', cat: c.id, title: '', date: '', who: S.who === 'all' ? [] : [S.who], every: c.every, lead: c.lead, noYear: false, notes: '' }, true);
}

/* ---------- taps and clicks ---------- */
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-fs]')) { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else document.documentElement.requestFullscreen().catch(() => {}); return; }
  const t = e.target.closest('[data-who],[data-new],[data-edit],[data-del],[data-wk],[data-clear],[data-delbreak],[data-newtrip],[data-tfscan],[data-tjob],[data-padd],[data-pno],[data-pall],[data-sugadd],[data-sugno],[data-sugall],[data-newrecipe],[data-meal],[data-mwk],[data-mslots],[data-needsall],[data-upall],[data-looktodo],[data-holplan],[data-lift],[data-schooltodo],[data-groc],[data-rtag],[data-tcat],[data-vnew],[data-vby],[data-mailrem],[data-mailev],[data-mailreset],[data-gev],[data-gconnect],[data-gretry],[data-gdisconnect],[data-auth],[data-signout],[data-hme],[data-hmine],[data-qa],[data-notown],[data-totown],[data-famadd],[data-famdel],[data-newproj],[data-projdone],[data-lunch],[data-lunchgroc],[data-clearaway],[data-jhow],[data-whereedit],[data-wherehome]'); if (!t) return;
  if (t.dataset.lunch) { const [id, wd] = t.dataset.lunch.split('|'); setLunch(id, +wd, t.getAttribute('aria-pressed') !== 'true'); return; }
  if (t.dataset.lunchgroc) { addLunchGroc(t.dataset.lunchgroc); return; }
  if (t.dataset.clearaway) { const l = awayMeals(parse(t.dataset.clearaway)); l.forEach((m) => del('events', m.id, true)); toast(l.length + (l.length === 1 ? ' meal' : ' meals') + ' cleared', () => l.forEach((m) => put('events', m))); return; }
  if (t.dataset.newproj) { openDlg('events', { id: uid(), type: 'project', title: '', target: '', who: [], notes: '', done: false, created: Date.now() }, true, { after: (p) => { location.hash = '#project-' + p.id; } }); return; }
  if (t.dataset.projdone) { const p = projById(t.dataset.projdone); if (p) { put('events', { ...p, done: !p.done, doneAt: !p.done ? Date.now() : 0 }); toast(p.done ? p.title + ' is open again' : p.title + ' is finished. Well done!', () => put('events', p)); } return; }
  if (t.dataset.famadd) { document.activeElement?.blur(); const used = new Set(S.members.map((m) => m.color)); S.members = [...S.members, { id: nextPersonId(), name: 'New person', color: COLOURS.find((c) => !used.has(c)) || COLOURS[S.members.length % COLOURS.length], role: '' }]; render(); const ins = $('view').querySelectorAll('#famForm input[name^=n]'); ins[ins.length - 1]?.select(); toast('Type their name, then press Save family.'); return; }
  if (t.dataset.famdel) { const gone = S.members.find((m) => m.id === t.dataset.famdel), before = S.members; if (!gone) return; document.activeElement?.blur(); saveMembers(S.members.filter((m) => m.id !== gone.id)); toast(gone.name + ' removed. Their diary entries and to-dos are kept for everyone.', () => saveMembers(before)); return; }
  if (t.dataset.hme) { setMe(t.dataset.hme); return; }
  if (t.dataset.jhow) { planJourney(t.dataset.jhow, t.dataset.how, t.dataset.by || ''); return; }
  if (t.dataset.hmine) { const ev = S.events.find((x) => x.id === t.dataset.hmine), me = meMember(); if (ev && me) { put('events', { ...ev, who: [...new Set([...whoArr(ev), me.id])] }); toast('You’re down for ' + ev.title, () => put('events', ev)); } return; }
  if (t.dataset.qa) { QA.open(false); return; }
  if (t.dataset.totown) { e.preventDefault(); location.hash = '#family'; setTimeout(() => { $('hometown')?.scrollIntoView({ block: 'start' }); $('view').querySelector('.townForm input')?.focus({ preventScroll: true }); }, 50); return; }
  if (t.dataset.whereedit) { S.whereEdit = S.whereEdit === t.dataset.whereedit ? '' : t.dataset.whereedit; render(); if (S.whereEdit) $('view').querySelector('.whereForm input')?.focus(); return; }
  if (t.dataset.wherehome) { clearWhere(t.dataset.wherehome); return; }
  if (t.dataset.notown) { const r = homeSet(); const { town, ...rest } = r; put('events', { ...rest, id: HOMESET_ID, type: 'homeset', title: 'Home settings' }); toast('Weather turned off'); return; }
  if (t.dataset.auth) { S.authView = t.dataset.auth; S.authErr = ''; S.authMsg = ''; render(); return; }
  if (t.dataset.signout) { store.signOut(); return; }
  if (t.dataset.gev) { const ge = gIndex[+t.dataset.gev]; if (ge) openGDlg(ge); return; }
  if (t.dataset.gconnect) { connectGoogle(t.dataset.gconnect === 'family'); return; }
  if (t.dataset.gretry) { S.g = { state: 'loading' }; render(); refreshGoogle(); return; }
  if (t.dataset.gdisconnect) { disconnectGoogle(t.dataset.gdisconnect); return; }
  if (t.dataset.mailreset) { S.mailQ = MAILQ_DEF; try { localStorage.removeItem('fh-mailq'); } catch (x) {} t.blur(); refreshGoogle(); return; }
  if (t.dataset.mailrem || t.dataset.mailev) {
    const x = (S.mail.items || [])[+(t.dataset.mailrem || t.dataset.mailev)]; if (!x) return; const pre = S.who === 'all' ? [] : [S.who]; const td = ymd(new Date());
    if (t.dataset.mailrem) openDlg('todos', { id: uid(), text: x.subject, list: 'Home', due: td, time: '', who: pre, done: false, created: Date.now() }, true); else openDlg('events', { id: uid(), title: x.subject, date: td, time: '', end: '', who: pre, repeat: 'none', notes: 'From email' }, true); return;
  }
  if (t.dataset.who) { S.who = t.dataset.who; try { localStorage.setItem('fh-who', S.who); } catch (x) {} render(); return; }
  if (t.dataset.new) {
    const c = t.dataset.new; const pre = S.who === 'all' ? [] : [S.who]; const td = ymd(new Date());
    openDlg(c, c === 'events' ? { id: uid(), title: '', date: t.dataset.date || td, time: '', end: '', who: t.dataset.for ? [t.dataset.for] : pre, repeat: t.dataset.repeat || 'none' } : c === 'todos' ? { id: uid(), text: '', list: 'Home', who: pre, done: false, created: Date.now() } : { id: uid(), text: '', date: td, time: '', who: pre, done: false }, true); return;
  }
  if (t.dataset.edit) { const o = S[t.dataset.edit].find((x) => x.id === t.dataset.id); if (o) openDlg(t.dataset.edit, o, false); return; }
  if (t.dataset.del) { del(t.dataset.del, t.dataset.id); return; }
  if (t.dataset.wk) { const v = +t.dataset.wk; S.weekOff = v === 0 ? 0 : S.weekOff + v; render(); return; }
  if (t.dataset.newrecipe) { openDlg('events', { id: uid(), type: 'recipe', title: '', ingredients: '', link: '', tags: '', notes: '' }, true); return; }
  if (t.dataset.meal) { const [k, sl = 'dinner'] = t.dataset.meal.split('|'), ex = mealAt(k, sl); openDlg('events', ex || { id: mealId(k, sl), type: 'meal', date: k, slot: sl, recipe: '', title: '' }, !ex); return; }
  if (t.dataset.looktodo) { const id = uid(); put('todos', { id, text: t.dataset.text, list: 'Home', who: [], due: ymd(new Date()), done: false, created: Date.now() }); markSuggestions([t.dataset.looktodo], true); toast('Added “' + t.dataset.text + '” for today', () => { del('todos', id, true); markSuggestions([t.dataset.looktodo], false); }); return; }
  if (t.dataset.holplan) { useHolPlan(t.dataset.holplan); return; }
  if (t.dataset.lift) { const ev = S.events.find((x) => x.id === t.dataset.lift), g = mem(t.dataset.by); if (ev && g) { put('events', { ...ev, who: [...new Set([...whoArr(ev), g.id])] }); toast(g.name + ' is on ' + ev.title + ' now', () => put('events', ev)); } return; }
  if (t.dataset.schooltodo) { const id = uid(); put('todos', { id, text: 'Uniform, PE kit and bags ready', list: 'School', who: [], due: t.dataset.schooltodo, done: false, created: Date.now() }); toast('Added for ' + fmtD(t.dataset.schooltodo), () => del('todos', id, true)); return; }
  if (t.dataset.needsall) { S.needsAll = !S.needsAll; render(); return; }
  if (t.dataset.upall) { S.upAll = !S.upAll; render(); return; }
  if (t.dataset.mslots) { S.mealSlots = true; render(); return; }
  if (t.dataset.mwk) { const v = +t.dataset.mwk; mealOff = v === 0 ? 0 : mealOff + v; render(); return; }
  if (t.dataset.groc) { addWeekToGroceries(parse(t.dataset.groc)); return; }
  if (t.dataset.rtag !== undefined) { recipeTag = t.dataset.rtag; render(); return; }
  if (t.dataset.tcat !== undefined) { S.todoCat = t.dataset.tcat; render(); return; }
  if (t.dataset.vnew !== undefined) { newVault(t.dataset.vnew); return; }
  if (t.dataset.vby) { S.vaultBy = t.dataset.vby; try { localStorage.setItem('fh-vaultby', S.vaultBy); } catch (x) {} render(); return; }
  if (t.dataset.tfscan) { scanTrips(true); return; }
  if (t.dataset.sugadd) { addSuggestion(t.dataset.sugadd); return; }
  if (t.dataset.sugno) { dismissSuggestion(t.dataset.sugno); return; }
  if (t.dataset.sugall !== undefined) { S.sugAll = !S.sugAll; render(); return; }
  if (t.dataset.padd || t.dataset.pno || t.dataset.pall) {
    const tr = tripById(t.dataset.trip || t.dataset.pall); if (!tr) return;
    const trav = whoArr(tr).length ? whoArr(tr).map(mem).filter(Boolean) : S.members, list = packSugs(tr, trav);
    if (t.dataset.pall) { if (Math.round((parse(tr.date) - todayStart()) / 864e5) > PACK_AHEAD) return; const ids = list.map((s) => addPackSug(tr, s)); toast('Added ' + ids.length + ' things to pack', () => ids.forEach((id) => del('todos', id))); return; }
    if (t.dataset.pgroup) { // one row for everyone: add or dismiss it for each person
      const g = t.dataset.padd || t.dataset.pno, l = list.filter((x) => x.who && x.key.split(':')[0] === g); if (!l.length) return;
      if (t.dataset.padd) { const ids = l.map((x) => addPackSug(tr, x)); toast('Added ' + l[0].text + ' for ' + ids.length, () => ids.forEach((id) => del('todos', id))); return; }
      put('events', { ...tr, packNo: [...new Set([...(tr.packNo || []), ...l.map((x) => x.key)])] });
      toast('Won’t suggest ' + l[0].text.replace(/ ×\d+$/, '') + ' again for this trip', () => { const x = tripById(tr.id); if (x) put('events', { ...x, packNo: (x.packNo || []).filter((k) => !l.some((y) => y.key === k)) }); });
      return;
    }
    const s = list.find((x) => x.key === (t.dataset.padd || t.dataset.pno)); if (!s) return;
    if (t.dataset.padd) { addPackSug(tr, s); return; }
    put('events', { ...tr, packNo: [...new Set([...(tr.packNo || []), s.key])] });
    toast('Won’t suggest ' + s.text.replace(/ ×\d+$/, '') + ' again for this trip', () => { const x = tripById(tr.id); if (x) put('events', { ...x, packNo: (x.packNo || []).filter((k) => k !== s.key) }); });
    return;
  }
  if (t.dataset.tjob) { const tr = tripById(t.dataset.tjob); if (!tr) return; let due = ymd(addDays(parse(tr.date), -(+t.dataset.days || 0))); if (due < ymd(new Date())) due = ymd(new Date()); put('todos', { id: uid(), trip: tr.id, text: t.dataset.text, list: 'Trip', who: [], due, done: false, created: Date.now() }); return; }
  if (t.dataset.newtrip) { const td = ymd(new Date()); openDlg('events', { id: uid(), type: 'trip', title: '', date: td, until: td, who: [], bookings: '', notes: '', repeat: 'daily' }, true); return; }
  if (t.dataset.delbreak) { const all = termsRec()?.breaks || []; const gone = all.find((b) => b.start + '|' + (b.name || '') === t.dataset.delbreak); if (!gone) return; saveBreaks(all.filter((b) => b !== gone)); toast('Removed “' + (gone.name || 'holiday') + '”', () => saveBreaks([...(termsRec()?.breaks || []), gone])); return; }
  if (t.dataset.clear === 'groc') { const gone = S.todos.filter((x) => isGroc(x) && x.done); gone.forEach((x) => del('todos', x.id, true)); toast('Cleared ' + gone.length + ' ticked', () => gone.forEach((x) => put('todos', x))); return; }
  if (t.dataset.clear) { const gone = S.todos.filter((x) => !isPack(x) && !isGroc(x) && x.done && forWho(x) && (!S.todoCat || todoCatOf(x) === S.todoCat)); gone.forEach((x) => del('todos', x.id)); toast('Cleared ' + gone.length + ' done', () => gone.forEach((x) => put('todos', x))); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('li[data-edit],li[data-gev]')) e.target.click(); });
document.addEventListener('change', (e) => {
  if (e.target.dataset?.modsw) { setModule(e.target.dataset.modsw, e.target.checked); return; }
  const t = e.target;
  if (t.dataset.wake) { wakeWanted = t.checked; try { localStorage.setItem('fh-wake', wakeWanted ? '1' : '0'); } catch (x) {} applyWake(); return; }
  if (t.dataset.calpick) { const ids = selectedCals().map((c) => c.id).filter((x) => x !== t.dataset.calpick); if (t.checked) ids.push(t.dataset.calpick); S.calSel = ids; saveCalPrefs(); S.ahead.at = 0; Promise.all([loadCalEvents(), loadAhead()]).then(render, gFail); return; }
  if (t.dataset.calwho) { S.calMap[t.dataset.calwho] = t.value; saveCalPrefs(); t.blur(); render(); return; }
  if (t.dataset.autogroc) { put('events', { ...homeSet(), id: HOMESET_ID, type: 'homeset', title: 'Home settings', autoGroc: t.checked }); toast(t.checked ? 'Planned recipes will add their ingredients' : 'Groceries will only change when you add things'); return; }
  if (t.dataset.tog) { const o = S[t.dataset.tog].find((x) => x.id === t.dataset.id); if (o) { justTicked = t.checked ? o.id : ''; clearTimeout(tickT); tickT = setTimeout(() => (justTicked = ''), 700); if (t.checked && navigator.vibrate) try { navigator.vibrate(8); } catch (x) {} put(t.dataset.tog, { ...o, done: t.checked, doneAt: t.checked ? Date.now() : 0 }); } }
});
async function authSubmit(f, fd) {
  S.authErr = ''; S.authMsg = '';
  const email = String(fd.get('email') || '').trim(), password = String(fd.get('password') || '');
  const btn = f.querySelector('button.btn'); if (btn) btn.disabled = true;
  try {
    if (f.id === 'authForm' && f.dataset.up) {
      const r = await store.signUp(email, password);
      if (!r.session) { S.authView = 'in'; S.authMsg = 'Nearly there. We sent a confirmation link to ' + email + '. Open it on this device, then sign in.'; }
    } else if (f.id === 'authForm') await store.signIn(email, password);
    else if (f.id === 'resetForm') { await store.sendReset(email); S.authMsg = 'If there’s an account for ' + email + ', a reset link is on its way.'; }
    else if (f.id === 'pwForm') { await store.setPassword(password); S.authView = 'in'; history.replaceState(null, '', location.pathname); afterSignIn({ user: S.user }); return; }
  } catch (e) { S.authErr = errText(e); }
  render();
}
async function setupSubmit(f, fd) {
  S.authErr = '';
  const btn = f.querySelector('button.btn'); if (btn) btn.disabled = true;
  try {
    if (f.id === 'joinForm') await store.joinHousehold(String(fd.get('code') || '').trim());
    else await store.createHousehold(String(fd.get('name') || '').trim(), [{ id: 'p1', name: nameFromEmail(S.user?.email), color: COLOURS[0], role: '', login: S.user?.id }]);
    const hh = await store.myHousehold();
    if (hh) { await openHousehold(hh); if (f.id === 'createForm') { location.hash = '#family'; toast('Family created. Add everyone in the family, then share the invite code.'); } return; }
  } catch (e) { S.authErr = errText(e); }
  render();
}
document.addEventListener('submit', (e) => {
  const f = e.target; if (f.id === 'dform') return; e.preventDefault(); const fd = new FormData(f);
  if (['authForm', 'resetForm', 'pwForm'].includes(f.id)) { authSubmit(f, fd); return; }
  if (['joinForm', 'createForm'].includes(f.id)) { setupSubmit(f, fd); return; }
  if (f.id === 'addPTodo') { const w = fd.get('who'); put('todos', { id: uid(), text: String(fd.get('text')).trim(), project: f.dataset.proj, list: 'Home', who: w ? [w] : [], due: String(fd.get('due') || ''), time: '', done: false, created: Date.now() }); document.activeElement.blur(); render(); $('view').querySelector('#addPTodo [name=text]')?.focus(); return; }
  if (f.id === 'addTodo') { const w = fd.get('who'); const ls = String(fd.get('list') || 'Home'); put('todos', { id: uid(), text: String(fd.get('text')).trim(), ...(ls.startsWith('trip:') ? { trip: ls.slice(5), list: 'Trip' } : ls.startsWith('proj:') ? { project: ls.slice(5), list: 'Home' } : { list: ls }), who: w && w !== 'all' ? [w] : [], due: fd.get('due') || '', time: fd.get('due') ? String(fd.get('time') || '') : '', done: false, created: Date.now() }); document.activeElement.blur(); render(); $('view').querySelector('#addTodo [name=text]')?.focus(); }
  if (f.id === 'addGroc') {
    const text = String(fd.get('text') || '').trim(); if (!text) return;
    if (openGroc().some((x) => normI(x.text) === normI(text))) toast('“' + text + '” is already on the list');
    else put('todos', { id: uid(), text, list: GROC, who: [], due: '', done: false, created: Date.now() });
    document.activeElement.blur(); render(); $('view').querySelector('#addGroc [name=text]')?.focus(); return;
  }
  if (f.classList.contains('addtt')) {
    const tid = f.dataset.trip, w = String(fd.get('who') || ''), text = String(fd.get('text') || '').trim(), due = String(fd.get('due') || '');
    put('todos', { id: uid(), trip: tid, text, list: 'Trip', who: w ? [w] : [], due, time: due ? String(fd.get('time') || '') : '', done: false, created: Date.now() });
    document.activeElement.blur(); render(); $('view').querySelector('.addtt[data-trip="' + tid + '"] [name=text]')?.focus(); return;
  }
  if (f.classList.contains('addpack')) { const w = String(fd.get('who') || ''); put('todos', { id: uid(), trip: f.dataset.trip, text: String(fd.get('text') || '').trim(), list: 'Packing', who: w ? [w] : [], due: '', done: false, created: Date.now() }); const tid = f.dataset.trip; document.activeElement.blur(); render(); const nf = $('view').querySelector('.addpack[data-trip="' + tid + '"]'); if (nf) { nf.querySelector('[name=who]').value = w; nf.querySelector('[name=text]').focus(); } return; }
  if (f.id === 'addBreak') { const st = String(fd.get('start') || ''), en0 = String(fd.get('end') || ''); const en = en0 && en0 >= st ? en0 : st; saveBreaks([...(termsRec()?.breaks || []), { name: String(fd.get('name') || '').trim(), start: st, end: en }]); document.activeElement.blur(); render(); return; }
  if (f.classList.contains('whereForm')) { const v = String(fd.get('place') || '').trim(); if (v) { document.activeElement.blur(); saveWhere(f.dataset.wid, v, String(fd.get('from') || ''), String(fd.get('until') || '')); } return; }
  if (f.classList.contains('townForm')) { const v = String(fd.get('town') || '').trim(); if (v) { document.activeElement.blur(); saveTown(v); } return; }
  if (f.id === 'mailForm') { const q = String(fd.get('q') || '').trim() || MAILQ_DEF; S.mailQ = q; try { localStorage.setItem('fh-mailq', q); } catch (x) {} document.activeElement.blur(); S.mail = { items: null, at: 0 }; refreshGoogle(); render(); }
  if (f.id === 'famForm') { saveMembers(S.members.map((m, i) => ({ ...m, id: m.id, name: String(fd.get('n' + i) || m.name).trim(), role: String(fd.get('r' + i) || '').trim(), color: String(fd.get('c' + i) || m.color) }))); document.activeElement.blur(); render(); }
});
function route() {
  let h = location.hash.slice(1); if (h === 'reminders') h = 'todos'; if (M.ALIAS[h]) { h = M.ALIAS[h]; history.replaceState(null, '', location.pathname + location.search + '#' + h); }
  if (h === 'groceries' || h === 'recipes') { S.mealTab = h; h = 'meals'; } else if (h === 'meals') S.mealTab = 'plan';
  if (h.startsWith('project-')) { S.projOpen = decodeURIComponent(h.slice(8)); h = 'projects'; } else if (h === 'projects') S.projOpen = '';
  if (h === 'add' || h === 'add-shared') { QA.open(h === 'add-shared'); history.replaceState(null, '', location.pathname + location.search + '#' + (S.view || 'home')); h = S.view; }
  S.view = VIEWS[h] ? h : 'home';
  if (M.PLANNER_STRIP.includes(S.view) && S.planView !== S.view) { S.planView = S.view; try { localStorage.setItem('fh-planview', S.view); } catch (e) {} }
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); // a focused box on the old tab mustn't hold up the new one
  if (S.view !== 'board' && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  render(); applyWake(); boardActive(); window.scrollTo(0, 0);
  const v = $('view'); v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); clearTimeout(enterT); enterT = setTimeout(() => v.classList.remove('enter'), 600);
}
window.addEventListener('hashchange', route);

if ('serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
/* ---------- Add anything (AI quick-add, see quickadd.js) ---------- */
const QA = setupQuickAdd({
  S, esc, uid, ymd, parse, fmtD, fmtT, LISTS, put, del, toast, openDlg,
  mem, trips, tripEnd, tripById, recipes, mealName, termsRec, saveBreaks, isGroc, mealId, SLOT_LABEL,
  kindOn: (k) => M.kindOn(k, modsOn()),
  whereLines, whereSnapshot, restoreWhere, saveWhereMany: async (x) => !!(await saveWhereMany(x)),
  ready: () => S.mode === 'db',
  getToken: async () => { const { data } = await store.sb.auth.getSession(); return data.session?.access_token || ''; },
});
$('qaOpen').addEventListener('click', () => QA.open(false));
$('qaFab').addEventListener('click', () => QA.open(false));
// Phones: a bottom tab bar, with the less used tabs under More.
const moreSheet = $('moreSheet'), moreBtn = $('moreBtn');
const setMore = (open) => { moreSheet.hidden = !open; moreBtn.setAttribute('aria-expanded', String(open)); };
moreBtn.addEventListener('click', (e) => { e.stopPropagation(); setMore(moreSheet.hidden); });
document.addEventListener('click', (e) => { if (!moreSheet.hidden && !e.target.closest('#moreSheet')) setMore(false); });
moreSheet.addEventListener('click', (e) => { if (e.target.closest('a')) setMore(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !moreSheet.hidden) { setMore(false); moreBtn.focus(); } });

tick(); route(); initStore(); refreshGoogle(); applyWake();
