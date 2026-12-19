// Household isolation test (REV-18, REV-20).
//
// Runs against a LOCAL or STAGING Supabase only, never production: it creates
// synthetic users and families. Needs the app's SQL applied first (see SETUP.md).
//
//   SUPABASE_URL=http://127.0.0.1:54321 \
//   SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... \
//   npm run test:isolation
//
// Two families: A (adults a1, a2) and B (adults b1, b2; b2 also plays an attacker). Every check prints PASS/FAIL,
// and the script exits non-zero if any check fails.
import { createClient } from '@supabase/supabase-js';
import { watchFamily } from '../src/live.js';

const URL = process.env.SUPABASE_URL;
const ANON = process.env.SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !ANON || !SERVICE) {
  console.error('Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (local or staging only).');
  process.exit(2);
}
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(URL) && process.env.ISOLATION_TEST_STAGING !== 'yes') {
  console.error('Refusing to run against a non-local Supabase. Set ISOLATION_TEST_STAGING=yes for a staging project.');
  process.exit(2);
}

const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const run = Math.random().toString(36).slice(2, 8);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, name, detail) {
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail && !ok ? '  -> ' + detail : ''));
}

async function newUser(tag) {
  const email = `${tag}-${run}@example.test`, password = 'test-' + run + '-pw';
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const c = createClient(URL, ANON, { auth: { persistSession: false } });
  const s = await c.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  c.userId = s.data.user.id;
  return c;
}

// Collects every live message one client receives.
function listen(name) {
  const got = [];
  const cb = (p) => got.push(p);
  return { name, got, cb, clear: () => (got.length = 0) };
}
const leaks = (msgs, hid, ids) => msgs.filter((m) => JSON.stringify(m).includes(hid) || ids.some((id) => JSON.stringify(m).includes(id)));

async function subscribed(ch) {
  return new Promise((res) => ch.subscribe((status, err) => {
    if (status === 'SUBSCRIBED') res('SUBSCRIBED');
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') res(status + (err ? ': ' + err.message : ''));
  }));
}

const a1 = await newUser('a1'), a2 = await newUser('a2'), b1 = await newUser('b1'), b2 = await newUser('b2');
const A = (await a1.rpc('create_household', { p_name: 'Test family A', p_members: [] })).data;
const B = (await b1.rpc('create_household', { p_name: 'Test family B', p_members: [] })).data;
const codeA = (await a1.from('households').select('invite_code').eq('id', A).single()).data.invite_code;
await a2.rpc('join_household', { p_code: codeA });
const codeB = (await b1.from('households').select('invite_code').eq('id', B).single()).data.invite_code;
await b2.rpc('join_household', { p_code: codeB });
console.log(`Families: A=${A} B=${B} (run ${run})`);

// The app's own live-update code, for one member of A and one member of B.
const la2 = listen('a2'), lb1 = listen('b1');
const stopA2 = watchFamily(a2, A, la2.cb);
const stopB1 = watchFamily(b1, B, lb1.cb);

// b2, signed in to family B, tries to listen to everything it can reach directly.
const raw = listen('b2-raw');
const rawCh = b2.channel('snoop-' + run)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, raw.cb)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'households' }, raw.cb);
await subscribed(rawCh);
// The same person asking for family A's private live channel by name.
const peek = listen('b2-peek');
const peekCh = b2.channel('family:' + A, { config: { private: true } }).on('broadcast', { event: '*' }, peek.cb);
const peekStatus = await subscribed(peekCh);
await wait(2500);

// Family A adds, changes and deletes things.
const ids = ['meal-2026-12-10-' + run, 'todo-' + run];
for (const id of ids) await a1.from('items').upsert({ household_id: A, id, kind: id.startsWith('meal') ? 'events' : 'todos', data: { title: 'Secret ' + id } });
await a1.from('items').update({ data: { title: 'Changed' } }).eq('household_id', A).eq('id', ids[1]);
for (const id of ids) await a1.from('items').delete().eq('household_id', A).eq('id', id);
await a1.from('households').update({ name: 'Test family A renamed' }).eq('id', A);
await wait(4000);

console.log('\nREV-18: live updates stay inside each family');
check(la2.got.length >= 5, 'a2 (same family) gets live updates for adds, changes and deletes', `got ${la2.got.length}`);
check(la2.got.some((m) => JSON.stringify(m).includes('DELETE')), 'a2 gets the delete', JSON.stringify(la2.got).slice(0, 200));
check(lb1.got.length === 0, 'b1 (other family) app gets no live updates from A', `got ${lb1.got.length}: ${JSON.stringify(lb1.got).slice(0, 300)}`);
check(leaks(raw.got, A, ids).length === 0, 'b2 listening to raw table changes sees nothing from A', `${raw.got.length} messages: ${JSON.stringify(raw.got).slice(0, 300)}`);
check(peekStatus !== 'SUBSCRIBED' || peek.got.length === 0, "b2 can't open A's private live channel", `status ${peekStatus}, ${peek.got.length} messages`);
const sent = await b2.channel('family:' + A, { config: { private: true } }).httpSend('forged', { op: 'DELETE' }).catch((e) => ({ error: e }));
check(!(sent && sent.success), "b2 can't send fake live updates into A's channel", JSON.stringify(sent));
await wait(1500);

// Family B's own changes still reach B, and not A.
la2.clear(); lb1.clear();
const bw = await b1.from('items').upsert({ household_id: B, id: 'b-' + run, kind: 'todos', data: { title: 'B only' } });
if (bw.error) console.log('b1 write error', bw.error);
await b1.from('items').delete().eq('household_id', B).eq('id', 'b-' + run);
await wait(3000);
check(lb1.got.length >= 2, 'b1 gets its own family’s live updates', `got ${lb1.got.length}`);
check(leaks(la2.got, B, ['b-' + run]).length === 0, 'a2 sees nothing from family B', JSON.stringify(la2.got).slice(0, 300));

stopA2(); stopB1(); a1.removeAllChannels(); a2.removeAllChannels(); b1.removeAllChannels(); b2.removeAllChannels();
for (const c of [a1, a2, b1, b2]) await admin.auth.admin.deleteUser(c.userId);
await admin.from('households').delete().in('id', [A, B]);
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
