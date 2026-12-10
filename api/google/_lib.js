// Shared helpers for the /api/google/* functions (Vercel serverless, Node).
// They keep one lasting, READ-ONLY Google sign-in (a refresh token) per Family Hub login, so Google
// stays connected across logins and devices. The refresh token never leaves the server.
//
// Vercel settings these need (Settings > Environment Variables):
//   GOOGLE_CLIENT_SECRET       from Google Cloud > Clients > your web client
//   SUPABASE_SERVICE_ROLE_KEY  from Supabase > Project Settings > API Keys (secret / service_role)
// They also use VITE_SUPABASE_URL, which is already set.

export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '192840187400-333ehmekf9kqluj5vulm06f87ikp5n25.apps.googleusercontent.com';
const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';

// Only these read-only permissions are ever accepted.
export const READ_ONLY_SCOPES = ['https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/gmail.readonly'];

export class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export function checkConfig() {
  const missing = [!SUPABASE_URL && 'VITE_SUPABASE_URL', !SERVICE_KEY && 'SUPABASE_SERVICE_ROLE_KEY', !CLIENT_SECRET && 'GOOGLE_CLIENT_SECRET'].filter(Boolean);
  if (missing.length) throw new HttpError(500, 'The app isn’t fully set up for lasting Google sign-in yet. Missing in Vercel: ' + missing.join(', ') + '.');
}

// Who is calling? Checks their Family Hub (Supabase) sign-in.
export async function getUser(req) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) throw new HttpError(401, 'Please sign in first.');
  const r = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: { Authorization: auth, apikey: SERVICE_KEY } });
  if (!r.ok) throw new HttpError(401, 'Please sign in again.');
  const u = await r.json();
  if (!u || !u.id) throw new HttpError(401, 'Please sign in again.');
  return u;
}

const rest = (path, opts = {}) => fetch(SUPABASE_URL + '/rest/v1/' + path, { ...opts, headers: { apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json', ...(opts.headers || {}) } });

export async function loadRefresh(userId) {
  const r = await rest('google_tokens?select=refresh_token&user_id=eq.' + encodeURIComponent(userId));
  if (!r.ok) throw new HttpError(500, 'Couldn’t read the saved Google sign-in. Has supabase/google_tokens.sql been run?');
  const rows = await r.json();
  return rows[0]?.refresh_token || null;
}
export async function saveRefresh(userId, refreshToken, scope) {
  const r = await rest('google_tokens', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ user_id: userId, refresh_token: refreshToken, scope, updated_at: new Date().toISOString() }) });
  if (!r.ok) throw new HttpError(500, 'Couldn’t save the Google sign-in. Has supabase/google_tokens.sql been run?');
}
export async function deleteRefresh(userId) {
  await rest('google_tokens?user_id=eq.' + encodeURIComponent(userId), { method: 'DELETE' });
}

export async function googleToken(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, client_secret: CLIENT_SECRET, ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new HttpError(r.status === 400 || r.status === 401 ? 400 : 502, j.error_description || j.error || 'Google sign-in failed.'); e.google = j.error; throw e; }
  return j;
}

export function onlyReadOnly(scope) {
  const got = String(scope || '').split(/\s+/).filter((s) => s.startsWith('https://www.googleapis.com/auth/'));
  return got.every((s) => READ_ONLY_SCOPES.includes(s));
}

export function handler(fn) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') { res.status(405).json({ error: 'Use POST.' }); return; }
    try { checkConfig(); res.status(200).json(await fn(req)); }
    catch (e) { res.status(e.status || 500).json({ error: String(e.message || e) }); }
  };
}
