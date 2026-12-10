// Shared helpers for the /api/google/* functions (Vercel serverless, Node).
// They keep lasting, READ-ONLY Google sign-ins (refresh tokens) in the google_accounts table, so Google
// stays connected across logins and devices. Refresh tokens never leave the server.
// A family can have several Google accounts:
//   owner 'h:<household id>'  a FAMILY account that everyone signed in to that family sees
//   owner 'u:<user id>'       someone's OWN account that only their login sees
//
// Vercel settings these need (Settings > Environment Variables):
//   GOOGLE_CLIENT_SECRET       from Google Cloud > Clients > your web client
//   SUPABASE_SERVICE_ROLE_KEY  from Supabase > Project Settings > API Keys (secret / service_role)
// They also use VITE_SUPABASE_URL, which is already set.

export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '192840187400-333ehmekf9kqluj5vulm06f87ikp5n25.apps.googleusercontent.com';
const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';

// Only these read-only permissions are ever accepted (the userinfo ones just say which account it is).
export const READ_ONLY_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
];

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

const SETUP_HINT = ' Has supabase/google_accounts.sql been run?';
const q = encodeURIComponent;

// The family this login belongs to (a login is in at most one), or null.
export async function householdOf(userId) {
  const r = await rest('household_users?select=household_id&limit=1&user_id=eq.' + q(userId));
  if (!r.ok) throw new HttpError(500, 'Couldn’t look up your family.');
  const rows = await r.json();
  return rows[0]?.household_id || null;
}
// The owners whose Google accounts this login can use: their own, and their family's.
export async function ownersFor(userId) {
  const hid = await householdOf(userId);
  return ['u:' + userId].concat(hid ? ['h:' + hid] : []);
}

export async function listAccounts(owners) {
  const r = await rest('google_accounts?select=id,owner,email,refresh_token&order=updated_at.asc&owner=in.(' + owners.map((o) => '"' + o + '"').join(',') + ')');
  if (!r.ok) throw new HttpError(500, 'Couldn’t read the saved Google sign-ins.' + SETUP_HINT);
  return r.json();
}
export async function saveAccount({ owner, connectedBy, email, refreshToken, scope }) {
  const r = await rest('google_accounts?on_conflict=owner,email', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({ owner, connected_by: connectedBy, email: email || '', refresh_token: refreshToken, scope: scope || '', updated_at: new Date().toISOString() }),
  });
  if (!r.ok) throw new HttpError(500, 'Couldn’t save the Google sign-in.' + SETUP_HINT);
  const rows = await r.json();
  return rows[0];
}
export async function setAccountEmail(id, email) {
  const r = await rest('google_accounts?id=eq.' + q(id), { method: 'PATCH', body: JSON.stringify({ email }) });
  return r.ok;
}
// Is this Google address also connected somewhere else (say, as the family account and as someone's own)?
export async function emailUsedElsewhere(id, email) {
  if (!email) return false;
  const r = await rest('google_accounts?select=id&email=eq.' + q(email) + '&id=neq.' + q(id));
  return !r.ok || (await r.json()).length > 0;
}
export async function deleteAccount(id) {
  await rest('google_accounts?id=eq.' + q(id), { method: 'DELETE' });
}

// The Google account's email, from the id_token Google sends when 'openid email' was asked for.
export function emailFromIdToken(idToken) {
  try {
    const part = String(idToken || '').split('.')[1];
    const j = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return String(j.email || '').toLowerCase();
  } catch (e) { return ''; }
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
