// Google Calendar and Gmail, READ ONLY.
// Signed in to Family Hub, there can be several Google accounts: one or more FAMILY accounts that
// everyone in the household sees, plus each person's OWN accounts that only they see. The app asks Google only for
// read-only permission (calendar.readonly, gmail.readonly), so it cannot change, send or delete anything.
// Nothing from Google is stored in the shared family data.
//
// Two ways of staying signed in to Google:
// - Signed in to Family Hub (Supabase): "server mode". Connecting once sends Google's one-time code to
//   our own /api/google/* functions, which keep a lasting read-only sign-in (a refresh token) for that
//   family login and hand this page a fresh hour-long access token whenever it asks. So Google stays
//   connected across logins, reloads and devices.
// - Try-it-out mode (no Supabase): Google's browser-only sign-in, which lasts about an hour.
import { sb } from './store.js';

// A Google OAuth client ID is public (it appears in every sign-in page), so it can live in the code.
// VITE_GOOGLE_CLIENT_ID overrides it, e.g. for a different Google Cloud project.
const DEFAULT_CLIENT_ID = '192840187400-333ehmekf9kqluj5vulm06f87ikp5n25.apps.googleusercontent.com';
export const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID;
const SCOPES = [
  'openid', 'email', // only to show which Google account is which
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
].join(' ');
const LOCAL_SCOPES = SCOPES.split(' ').filter((x) => x.startsWith('https://')).join(' ');
const TKEY = 'fh-gtoken';

let tokenClient = null;
let token = null; // try-it-out mode only: {access_token, exp}
try { token = JSON.parse(localStorage.getItem(TKEY) || 'null'); } catch (e) {}

// Connected Google accounts this person can use right now:
// [{id, email, shared, token, exp}] (shared = the family account everyone signed in sees).
let accounts = [];
let checkedEmptyAt = 0;
export const getAccounts = () => accounts;

export const configured = () => !!CLIENT_ID;
export const serverMode = () => !!sb;
const RKEY = 'fh-goauth-state';
const redirectUri = () => location.origin + '/';
async function jwt() { const { data } = await sb.auth.getSession(); return data.session?.access_token || ''; }
async function server(path, body) {
  const t = await jwt(); if (!t) throw new Error('Please sign in first.');
  const r = await fetch('/api/google/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { const e = new Error(j.error || 'Google connection failed (' + r.status + ').'); e.status = r.status; throw e; }
  return j;
}
const fresh = (a) => a.exp > Date.now() + 60000;
function forget() { accounts = []; checkedEmptyAt = 0; }

// Makes sure every connected account has a usable access token. Returns false when none is connected.
export async function ready() {
  if (!serverMode()) {
    accounts = token && token.exp > Date.now() + 60000 ? [{ id: 'local', email: '', shared: false, token: token.access_token, exp: token.exp }] : [];
    return accounts.length > 0;
  }
  if (accounts.length && accounts.every(fresh)) return true;
  if (!accounts.length && Date.now() - checkedEmptyAt < 60000) return false;
  const j = await server('tokens');
  accounts = (j.accounts || []).map((a) => ({ id: a.id, email: a.email || '', shared: !!a.shared, token: a.access_token, exp: Date.now() + (Number(a.expires_in) || 3600) * 1000 }));
  if (!accounts.length) checkedEmptyAt = Date.now();
  return accounts.length > 0;
}

// Server mode: called once at start-up. Finishes a Google sign-in that just came back to the page.
// Returns {shared} when an account was connected.
export async function finishRedirect() {
  const q = new URLSearchParams(location.search);
  const code = q.get('code'), state = q.get('state'), err = q.get('error');
  if (!(code || err) || !q.has('scope') && !err) return null;
  let want = {}; try { want = JSON.parse(sessionStorage.getItem(RKEY) || '{}') || {}; sessionStorage.removeItem(RKEY); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.hash);
  if (err) throw new Error(err === 'access_denied' ? 'Google access wasn’t allowed.' : 'Google said: ' + err);
  if (!want.state || state !== want.state) throw new Error('That Google sign-in didn’t match this page. Please try again.');
  await server('exchange', { code, redirectUri: redirectUri(), shared: !!want.shared });
  forget();
  return { shared: !!want.shared };
}
export const hasToken = () => serverMode() ? accounts.some(fresh) : !!(token && token.exp > Date.now() + 60000);
export const wasConnected = () => !!token; // try-it-out mode: connected before, may need a refresh tap

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true; s.onload = res; s.onerror = () => rej(new Error('Couldn’t load Google sign-in.'));
    document.head.appendChild(s);
  });
}

// Must be called from a tap or click. shared = connect the family account everyone signed in will see.
export async function connect({ shared = false } = {}) {
  if (serverMode()) {
    // Go to Google's own page; it comes back here with a one-time code (see finishRedirect).
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { sessionStorage.setItem(RKEY, JSON.stringify({ state, shared })); } catch (e) {}
    const q = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent select_account', state });
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
    return new Promise(() => {}); // the page is leaving
  }
  await loadGis();
  return new Promise((res, rej) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: LOCAL_SCOPES,
      callback: (r) => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        token = { access_token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
        try { localStorage.setItem(TKEY, JSON.stringify(token)); } catch (e) {}
        res();
      },
      error_callback: (e) => rej(new Error(e?.message || 'Google sign-in was closed.')),
    });
    tokenClient.requestAccessToken({ prompt: wasConnected() ? '' : 'consent' });
  });
}

// Server mode: disconnect one account by id. Try-it-out mode: forget the browser sign-in.
export async function disconnect(id) {
  if (serverMode()) { forget(); await server('disconnect', { id }); return; }
  if (token && window.google?.accounts?.oauth2) {
    try { window.google.accounts.oauth2.revoke(token.access_token, () => {}); } catch (e) {}
  }
  token = null; accounts = [];
  try { localStorage.removeItem(TKEY); } catch (e) {}
}

class Expired extends Error { constructor() { super('expired'); this.code = 'expired'; } }
export const isExpired = (e) => e && e.code === 'expired';

async function api(acc, url) {
  if (!fresh(acc)) { await ready(); acc = accounts.find((a) => a.id === acc.id) || acc; if (!fresh(acc)) throw new Expired(); }
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + acc.token } });
  if (r.status === 401) { acc.exp = 0; if (!serverMode() && token) token.exp = 0; throw new Expired(); }
  if (!r.ok) {
    let msg = 'Google said ' + r.status;
    try { const j = await r.json(); msg = j.error?.message || msg; } catch (e) {}
    throw new Error(msg);
  }
  return r.json();
}
// Runs fn for every account; one account failing doesn't hide the others.
async function eachAccount(fn) {
  const res = await Promise.allSettled(accounts.map(fn));
  const ok = res.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length && res.length) throw res[0].reason;
  return ok;
}

/* ---------- Calendar (read only) ---------- */
// Every calendar from every account. A calendar visible from two accounts (say, the family calendar
// shared with Mayank's own account) appears once, preferring the shared family account.
export async function listCalendars() {
  const lists = await eachAccount(async (a) => {
    const j = await api(a, 'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=100');
    return (j.items || []).map((c) => ({ id: String(c.id), summary: String(c.summaryOverride || c.summary || c.id), primary: !!c.primary, acc: a.id, accEmail: a.email, shared: a.shared }));
  });
  const byId = new Map();
  for (const c of lists.flat()) { const had = byId.get(c.id); if (!had || (c.shared && !had.shared)) byId.set(c.id, c); }
  return [...byId.values()].sort((x, y) => (y.shared - x.shared) || (y.primary - x.primary) || x.summary.localeCompare(y.summary));
}
export async function listEvents(cal, from, to) {
  const acc = accounts.find((a) => a.id === cal.acc) || accounts[0];
  if (!acc) throw new Expired();
  const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const j = await api(acc, 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(cal.id) + '/events?' + q);
  return j.items || [];
}

/* ---------- Gmail (read only) ---------- */
const hdr = (m, name) => (m?.payload?.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
export async function searchMail(query, max = 8) {
  const lists = await eachAccount(async (a) => {
    const q = new URLSearchParams({ q: query, maxResults: String(max) });
    const list = await api(a, 'https://gmail.googleapis.com/gmail/v1/users/me/threads?' + q);
    return Promise.all((list.threads || []).map(async (t) => {
      const p = new URLSearchParams({ format: 'metadata' });
      p.append('metadataHeaders', 'Subject'); p.append('metadataHeaders', 'From'); p.append('metadataHeaders', 'Date');
      const th = await api(a, 'https://gmail.googleapis.com/gmail/v1/users/me/threads/' + encodeURIComponent(t.id) + '?' + p);
      const ms = th.messages || [];
      const m = ms[ms.length - 1] || {};
      const fromRaw = hdr(m, 'From');
      const from = (fromRaw.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] || fromRaw.replace(/@.*/, '')).trim();
      return {
        subject: hdr(m, 'Subject') || hdr(ms[0], 'Subject') || '(no subject)',
        snippet: decode(m.snippet || t.snippet || ''),
        from,
        at: Number(m.internalDate) || Date.parse(hdr(m, 'Date')) || 0,
        account: accounts.length > 1 ? a.email : '',
        url: 'https://mail.google.com/mail/' + (a.email ? '?authuser=' + encodeURIComponent(a.email) : 'u/0/') + '#all/' + encodeURIComponent(t.id),
      };
    }));
  });
  return lists.flat().sort((x, y) => y.at - x.at).slice(0, Math.max(max, 10));
}
function decode(s) { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; }

/* ---------- Trip finder (read only) ---------- */
// Wider calendar read for spotting trips: every event in a long window, a few pages at most.
export async function listEventsWide(cal, from, to) {
  const acc = accounts.find((a) => a.id === cal.acc) || accounts[0];
  if (!acc) throw new Expired();
  const out = []; let page = '';
  for (let i = 0; i < 4; i++) {
    const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
    if (page) q.set('pageToken', page);
    const j = await api(acc, 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(cal.id) + '/events?' + q);
    out.push(...(j.items || []));
    page = j.nextPageToken || ''; if (!page) break;
  }
  return out;
}

/* ---------- The email reader (read only, see mailreader.js) ---------- */
// New emails from every account, headers only: [{id, acc, shared, subject, from, at, snippet, labels, unsub, url}].
// Only the sender, subject, Gmail's own short preview and labels are fetched here, which is enough to skip
// newsletters for free and to sort the rest. `known` holds ids already read; `skip` holds account ids the
// family asked never to read.
export async function newMail(query, known, { max = 100, skip = [] } = {}) {
  const use = accounts.filter((a) => !skip.includes(a.id));
  if (!use.length) return [];
  const res = await Promise.allSettled(use.map(async (a) => {
    const list = await api(a, 'https://gmail.googleapis.com/gmail/v1/users/me/messages?' + new URLSearchParams({ q: query, maxResults: String(max) }));
    const out = [];
    for (const { id } of list.messages || []) {
      const key = a.id + ':' + id;
      if (known && known(key)) continue;
      const p = new URLSearchParams({ format: 'metadata' });
      for (const h of ['Subject', 'From', 'Date', 'List-Unsubscribe', 'Precedence']) p.append('metadataHeaders', h);
      try {
        const m = await api(a, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/' + encodeURIComponent(id) + '?' + p);
        out.push({
          id: key, acc: a.id, shared: !!a.shared, subject: hdr(m, 'Subject'), from: hdr(m, 'From'), at: Number(m.internalDate) || Date.parse(hdr(m, 'Date')) || 0,
          snippet: decode(m.snippet || ''), labels: m.labelIds || [], unsub: !!hdr(m, 'List-Unsubscribe') || /bulk|list/i.test(hdr(m, 'Precedence')),
          url: 'https://mail.google.com/mail/' + (a.email ? '?authuser=' + encodeURIComponent(a.email) : 'u/0/') + '#all/' + encodeURIComponent(m.threadId || id),
        });
      } catch (e) { if (isExpired(e)) throw e; }
    }
    return out;
  }));
  const ok = res.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length && res.length) throw res[0].reason;
  return ok.flat();
}
// The whole of one email (key from newMail), for the few that turn out to matter: {html, text}.
export async function mailBody(key) {
  const i = String(key).indexOf(':');
  const acc = accounts.find((a) => a.id === key.slice(0, i)); if (!acc) return null;
  const m = await api(acc, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/' + encodeURIComponent(key.slice(i + 1)) + '?format=full');
  const body = { html: '', text: '' }; collectParts(m.payload, body);
  return { html: body.html.slice(0, 400000), text: body.text.slice(0, 60000) };
}
function b64(s) {
  try {
    const bin = atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8').decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch (e) { return ''; }
}
function collectParts(p, body) {
  if (!p) return;
  const t = String(p.mimeType || '').toLowerCase();
  if (p.body?.data && t === 'text/html') body.html += b64(p.body.data);
  else if (p.body?.data && t === 'text/plain') body.text += b64(p.body.data);
  for (const c of p.parts || []) collectParts(c, body);
}
