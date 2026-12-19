// Where the family's data lives.
// - With Supabase set up (VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY): shared by every family
//   member who signs in, and updates live on every device.
// - Without it: saved in this browser only ("try it out" mode), like the original artifact.
import { createClient } from '@supabase/supabase-js';
import { watchFamily } from './live.js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const sb = URL && KEY ? createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true } }) : null;
export const COLS = ['events', 'todos', 'reminders'];

/* ---------- this device only ---------- */
const LKEY = 'fh-data';
export function loadLocal() {
  try { return JSON.parse(localStorage.getItem(LKEY) || '{}') || {}; } catch (e) { return {}; }
}
export function saveLocal(d) {
  try { localStorage.setItem(LKEY, JSON.stringify(d)); } catch (e) {}
}

/* ---------- accounts ---------- */
export async function getSession() {
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session;
}
export function onAuth(cb) {
  if (!sb) return;
  sb.auth.onAuthStateChange((event, session) => cb(event, session));
}
const here = () => location.origin + location.pathname;
export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export async function signUp(email, password) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: here() } });
  if (error) throw error;
  return data; // data.session is null when Supabase asks the person to confirm their email first
}
export async function sendReset(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: here() });
  if (error) throw error;
}
export async function setPassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
}
export async function signOut() { await sb.auth.signOut(); }

/* ---------- the family (household) ---------- */
export async function myHousehold() {
  const { data, error } = await sb.from('household_users').select('household_id').limit(1);
  if (error) throw error;
  if (!data.length) return null;
  const h = await sb.from('households').select('id,name,members,invite_code,live_key').eq('id', data[0].household_id).single();
  if (h.error) throw h.error;
  return h.data;
}
export async function createHousehold(name, members) {
  const { data, error } = await sb.rpc('create_household', { p_name: name, p_members: members });
  if (error) throw error;
  return data;
}
export async function joinHousehold(code) {
  const { data, error } = await sb.rpc('join_household', { p_code: code });
  if (error) throw error;
  return data;
}
// Who is signed in to the family, and changing who can get in (supabase/membership.sql).
export async function familyLogins(hid) {
  const { data, error } = await sb.rpc('family_logins', { p_household: hid });
  if (error) throw error;
  return data || [];
}
export async function rotateInviteCode(hid) {
  const { data, error } = await sb.rpc('rotate_invite_code', { p_household: hid });
  if (error) throw error;
  return data;
}
export async function removeMember(hid, userId) {
  const { data, error } = await sb.rpc('remove_member', { p_household: hid, p_user: userId });
  if (error) throw error;
  return data; // the family's new invite code
}
export async function leaveHousehold(hid) {
  const { error } = await sb.rpc('leave_household', { p_household: hid });
  if (error) throw error;
}
export async function saveHouseholdMembers(hid, members) {
  const { error } = await sb.from('households').update({ members }).eq('id', hid);
  if (error) throw error;
}

/* ---------- events, to-dos, reminders ---------- */
export async function loadItems(hid) {
  const { data, error } = await sb.from('items').select('id,kind,data').eq('household_id', hid);
  if (error) throw error;
  const out = { events: [], todos: [], reminders: [] };
  for (const r of data) if (out[r.kind]) out[r.kind].push({ ...r.data, id: r.id });
  return out;
}
export async function putItem(hid, kind, obj) {
  const { id, ...data } = obj;
  const { error } = await sb.from('items').upsert({ household_id: hid, id, kind, data, updated_at: new Date().toISOString() });
  if (error) throw error;
}
export async function deleteItem(hid, id) {
  const { error } = await sb.from('items').delete().eq('household_id', hid).eq('id', id);
  if (error) throw error;
}

// Calls onChange whenever anyone in the family changes something. The caller reloads.
// Only this family's members can hear it (see src/live.js and supabase/live_updates.sql).
export function watchHousehold(hh, onChange) {
  return watchFamily(sb, hh, onChange);
}
