// Google Calendar and Gmail.
// Each person connects their own Google account on their own device. Gmail is READ ONLY (gmail.readonly).
// Calendar is read, plus adding new events (calendar.events), which the app only does when the person
// ticks "Also add to Google Calendar" on an event. It never edits or deletes Google events.
// Nothing from Google is stored in the shared family data; it stays in this browser.

// A Google OAuth client ID is public (it appears in every sign-in page), so it can live in the code.
// VITE_GOOGLE_CLIENT_ID overrides it, e.g. for a different Google Cloud project.
const DEFAULT_CLIENT_ID = '192840187400-333ehmekf9kqluj5vulm06f87ikp5n25.apps.googleusercontent.com';
export const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || DEFAULT_CLIENT_ID;
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.readonly',
].join(' ');
const TKEY = 'fh-gtoken';
const WRITE_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

let tokenClient = null;
let token = null; // {access_token, exp}
try { token = JSON.parse(localStorage.getItem(TKEY) || 'null'); } catch (e) {}

export const configured = () => !!CLIENT_ID;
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

// Must be called from a tap or click: Google opens a small window to ask.
// True once this person has allowed the app to add events (older connections were read only).
export const canWrite = () => !!(token && (token.scope || '').split(' ').includes(WRITE_SCOPE));
export async function connect() {
  await loadGis();
  return new Promise((res, rej) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES,
      callback: (r) => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        token = { access_token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000, scope: String(r.scope || '') };
        try { localStorage.setItem(TKEY, JSON.stringify(token)); } catch (e) {}
        res();
      },
      error_callback: (e) => rej(new Error(e?.message || 'Google sign-in was closed.')),
    });
    tokenClient.requestAccessToken({ prompt: wasConnected() && canWrite() ? '' : 'consent' });
  });
}

export function disconnect() {
  if (token && window.google?.accounts?.oauth2) {
    try { window.google.accounts.oauth2.revoke(token.access_token, () => {}); } catch (e) {}
  }
  token = null;
  try { localStorage.removeItem(TKEY); } catch (e) {}
}

class Expired extends Error { constructor() { super('expired'); this.code = 'expired'; } }
export const isExpired = (e) => e && e.code === 'expired';

async function api(url, opts = {}) {
  if (!hasToken()) throw new Expired();
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token.access_token, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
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
  return (j.items || []).map((c) => ({ id: String(c.id), summary: String(c.summaryOverride || c.summary || c.id), primary: !!c.primary, canAdd: c.accessRole === 'owner' || c.accessRole === 'writer' }));
}
export async function listEvents(calId, from, to) {
  const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const j = await api('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calId) + '/events?' + q);
  return j.items || [];
}

// Adds one new event. e = {title, date 'YYYY-MM-DD', time 'HH:MM' or '', end, repeat, until, notes}.
export async function addEvent(calId, e) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const nextDay = (d) => { const [y, m, dd] = d.split('-').map(Number); const x = new Date(y, m - 1, dd + 1); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  let start, end;
  if (e.time) {
    let endT = e.end;
    if (!endT || endT <= e.time) { const [h, m] = e.time.split(':').map(Number); const t = Math.min(h * 60 + m + 60, 23 * 60 + 59); endT = String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); }
    start = { dateTime: e.date + 'T' + e.time + ':00', timeZone: tz };
    end = { dateTime: e.date + 'T' + endT + ':00', timeZone: tz };
  } else { start = { date: e.date }; end = { date: nextDay(e.date) }; }
  const rule = { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY' }[e.repeat];
  const body = { summary: e.title, start, end };
  if (e.notes) body.description = e.notes;
  if (rule) body.recurrence = ['RRULE:' + rule + (e.until ? ';UNTIL=' + e.until.replace(/-/g, '') + 'T235959Z' : '')];
  const r = await api('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calId) + '/events', { method: 'POST', body: JSON.stringify(body) });
  return { calId, id: String(r.id), link: String(r.htmlLink || '') };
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
