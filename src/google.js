// Google Calendar and Gmail, READ ONLY.
// Each person connects their own Google account on their own device. The app asks Google only for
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
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
].join(' ');
const TKEY = 'fh-gtoken';

let tokenClient = null;
let token = null; // {access_token, exp}
try { token = JSON.parse(localStorage.getItem(TKEY) || 'null'); } catch (e) {}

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
function keep(j) { token = { access_token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }; }

// Makes sure there is a usable access token. In server mode, asks our server for a fresh one.
// Returns false when this login hasn't connected Google yet.
export async function ready() {
  if (hasToken()) return true;
  if (!serverMode()) return false;
  try { keep(await server('token')); return true; }
  catch (e) { if (e.status === 404 || e.status === 401) return false; throw e; }
}

// Server mode: called once at start-up. Finishes a Google sign-in that just came back to the page.
export async function finishRedirect() {
  const q = new URLSearchParams(location.search);
  const code = q.get('code'), state = q.get('state'), err = q.get('error');
  if (!(code || err) || !q.has('scope') && !err) return null;
  let want = ''; try { want = sessionStorage.getItem(RKEY) || ''; sessionStorage.removeItem(RKEY); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.hash);
  if (err) throw new Error(err === 'access_denied' ? 'Google access wasn’t allowed.' : 'Google said: ' + err);
  if (!want || state !== want) throw new Error('That Google sign-in didn’t match this page. Please try again.');
  keep(await server('exchange', { code, redirectUri: redirectUri() }));
  return true;
}
export const hasToken = () => !!(token && token.exp > Date.now() + 60000);
export const wasConnected = () => !!token; // connected before, may need a refresh tap

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true; s.onload = res; s.onerror = () => rej(new Error('Couldn’t load Google sign-in.'));
    document.head.appendChild(s);
  });
}

// Must be called from a tap or click.
export async function connect() {
  if (serverMode()) {
    // Go to Google's own page; it comes back here with a one-time code (see finishRedirect).
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { sessionStorage.setItem(RKEY, state); } catch (e) {}
    const q = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent', state });
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
    return new Promise(() => {}); // the page is leaving
  }
  await loadGis();
  return new Promise((res, rej) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES,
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

export async function disconnect() {
  if (serverMode()) { token = null; try { localStorage.removeItem(TKEY); } catch (e) {} await server('disconnect'); return; }
  if (token && window.google?.accounts?.oauth2) {
    try { window.google.accounts.oauth2.revoke(token.access_token, () => {}); } catch (e) {}
  }
  token = null;
  try { localStorage.removeItem(TKEY); } catch (e) {}
}

class Expired extends Error { constructor() { super('expired'); this.code = 'expired'; } }
export const isExpired = (e) => e && e.code === 'expired';

async function api(url) {
  if (!hasToken() && !(await ready())) throw new Expired();
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token.access_token } });
  if (r.status === 401) { token.exp = 0; throw new Expired(); }
  if (!r.ok) {
    let msg = 'Google said ' + r.status;
    try { const j = await r.json(); msg = j.error?.message || msg; } catch (e) {}
    throw new Error(msg);
  }
  return r.json();
}

/* ---------- Calendar (read only) ---------- */
export async function listCalendars() {
  const j = await api('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=100');
  return (j.items || []).map((c) => ({ id: String(c.id), summary: String(c.summaryOverride || c.summary || c.id), primary: !!c.primary }));
}
export async function listEvents(calId, from, to) {
  const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const j = await api('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calId) + '/events?' + q);
  return j.items || [];
}

/* ---------- Gmail (read only) ---------- */
const hdr = (m, name) => (m?.payload?.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
export async function searchMail(query, max = 8) {
  const q = new URLSearchParams({ q: query, maxResults: String(max) });
  const list = await api('https://gmail.googleapis.com/gmail/v1/users/me/threads?' + q);
  const threads = list.threads || [];
  return Promise.all(threads.map(async (t) => {
    const p = new URLSearchParams({ format: 'metadata' });
    p.append('metadataHeaders', 'Subject'); p.append('metadataHeaders', 'From');
    const th = await api('https://gmail.googleapis.com/gmail/v1/users/me/threads/' + encodeURIComponent(t.id) + '?' + p);
    const ms = th.messages || [];
    const m = ms[ms.length - 1] || {};
    const fromRaw = hdr(m, 'From');
    const from = (fromRaw.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] || fromRaw.replace(/@.*/, '')).trim();
    return {
      subject: hdr(m, 'Subject') || hdr(ms[0], 'Subject') || '(no subject)',
      snippet: decode(m.snippet || t.snippet || ''),
      from,
      url: 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(t.id),
    };
  }));
}
function decode(s) { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; }
