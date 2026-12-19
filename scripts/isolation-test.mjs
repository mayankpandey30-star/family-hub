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
  c.userId = s.data.user.id; c.email = email; c.password = password;
  return c;
}

// A second, separate sign-in for the same person (a new device).
async function signInAgain(c) {
  const c2 = createClient(URL, ANON, { auth: { persistSession: false } });
  const s = await c2.auth.signInWithPassword({ email: c.email, password: c.password });
  if (s.error) throw s.error;
  return c2;
}

// Collects every live message one client receives.
function listen(name) {
  const got = [];
  const cb = (p) => got.push(p);
  return { name, got, cb, clear: () => (got.length = 0) };
}
const leaks = (msgs, hid, ids) => msgs.filter((m) => JSON.stringify(m).includes(hid) || ids.some((id) => JSON.stringify(m).includes(id)));

async function subscribed(ch) {
  return new Promise((res) => { setTimeout(() => res('NO ANSWER'), 10000); ch.subscribe((status, err) => {
    if (status === 'SUBSCRIBED') res('SUBSCRIBED');
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') res(status + (err ? ': ' + err.message : ''));
  }); });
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
const famRow = async (c, id) => (await c.from('households').select('id,live_key').eq('id', id).single()).data;
let stopA2 = watchFamily(a2, await famRow(a2, A), la2.cb);
const stopB1 = watchFamily(b1, await famRow(b1, B), lb1.cb);
const a1Live = listen('a1'); let stopA1 = watchFamily(a1, await famRow(a1, A), a1Live.cb);

// b2, signed in to family B, tries to listen to everything it can reach directly.
const raw = listen('b2-raw');
const rawCh = b2.channel('snoop-' + run)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, raw.cb)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'households' }, raw.cb);
await subscribed(rawCh);
// The same person asking for family A's private live channel by name.
const peek = listen('b2-peek');
const keyA = (await famRow(a1, A)).live_key;
const peekCh = b2.channel('family:' + A + ':' + keyA, { config: { private: true } }).on('broadcast', { event: '*' }, peek.cb);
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
check(peekStatus !== 'SUBSCRIBED' || peek.got.length === 0, "b2 can't open A's private live channel, even knowing its key", `status ${peekStatus}, ${peek.got.length} messages`);
const sent = await b2.channel('family:' + A + ':' + keyA, { config: { private: true } }).httpSend('forged', { op: 'DELETE' }).catch((e) => ({ error: e }));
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


console.log('\nREV-20: invite codes, removing someone, leaving');
const raises = async (p) => { const r = await p; return !!r.error; };
const hhRow = async (c, id) => (await c.from('households').select('id,name,invite_code').eq('id', id).maybeSingle()).data;
process.env.SUPABASE_URL = URL; process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
const { householdOf, ownersFor } = await import('../api/google/_lib.js');

// Seeing who is signed in.
const logA = await a1.rpc('family_logins', { p_household: A });
check(!logA.error && logA.data.length === 2 && logA.data.some((l) => l.is_me), 'a1 sees the 2 logins in family A', JSON.stringify(logA));
check(await raises(b1.rpc('family_logins', { p_household: A })), "b1 can't list family A's logins");

// Nobody can set the code by hand; renaming still works.
await a2.from('households').update({ invite_code: 'AAAAAAAA' }).eq('id', A);
check((await hhRow(a1, A)).invite_code !== 'AAAAAAAA', "a2 can't set family A's invite code by hand");
await a2.from('households').update({ name: 'Family A' }).eq('id', A);
check((await hhRow(a1, A)).name === 'Family A', 'a2 can still rename the family');

// Changing the code.
check(await raises(b1.rpc('rotate_invite_code', { p_household: A })), "b1 can't change family A's code");
const oldCode = (await hhRow(a1, A)).invite_code;
const rot = await a1.rpc('rotate_invite_code', { p_household: A });
check(!rot.error && rot.data && rot.data !== oldCode && /^[A-HJ-NP-Z2-9]{8}$/.test(rot.data), 'a1 makes a new 8-character code', JSON.stringify(rot));
const c1 = await newUser('c1');
check(await raises(c1.rpc('join_household', { p_code: oldCode })), "the old code doesn't let a newcomer in");
check(!(await c1.rpc('join_household', { p_code: rot.data })).error, 'the new code does');

// Removing someone.
check(await raises(b1.rpc('remove_member', { p_household: A, p_user: c1.userId })), "b1 can't remove someone from family A");
check(await raises(a1.rpc('remove_member', { p_household: A, p_user: b1.userId })), "a1 can't remove b1, who's in another family");
check((await householdOf(b1.userId)) === B, 'b1 is still in family B after that');
check(await raises(a1.rpc('remove_member', { p_household: A, p_user: a1.userId })), 'remove_member refuses to remove yourself (Leave is for that)');
await a1.from('items').upsert({ household_id: A, id: 'kept-' + run, kind: 'todos', data: { title: 'Before removal' } });
const codeBefore = (await hhRow(a1, A)).invite_code;
la2.clear();
const rem = await a1.rpc('remove_member', { p_household: A, p_user: a2.userId });
check(!rem.error && rem.data && rem.data !== codeBefore, 'a1 removes a2, and the code changes', JSON.stringify(rem));
await wait(2500);
const afterRemoval = la2.got.length; la2.clear();
check((await a2.from('items').select('id').eq('household_id', A)).data?.length === 0, 'a2 can no longer read family A’s items');
check(await raises(a2.from('items').insert({ household_id: A, id: 'x-' + run, kind: 'todos', data: {} })), 'a2 can no longer add items to family A');
await a2.from('items').delete().eq('household_id', A).eq('id', 'kept-' + run);
check((await a1.from('items').select('id').eq('household_id', A).eq('id', 'kept-' + run)).data?.length === 1, 'a2 can no longer delete family A’s items');
check((await hhRow(a2, A)) === null, 'a2 can no longer see family A (name, people, code)');
check(await raises(a2.rpc('family_logins', { p_household: A })), "a2 can't list family A's logins");
check(await raises(a2.rpc('rotate_invite_code', { p_household: A })), "a2 can't change family A's code");
check(await raises(a2.rpc('join_household', { p_code: codeBefore })), "a2 can't rejoin with the code they knew");
check((await householdOf(a2.userId)) === null, 'server functions (AI reading, Google) no longer find a family for a2');
check(!(await ownersFor(a2.userId)).includes('h:' + A), "a2 can no longer use family A's Google accounts");
check(afterRemoval >= 1, "a2's app is told (so it can leave the family screen)", 'got ' + afterRemoval);
const a2again = await signInAgain(a2);
const fresh = listen('a2-fresh');
const freshCh = a2again.channel('family:' + A + ':' + keyA, { config: { private: true } }).on('broadcast', { event: '*' }, fresh.cb);
check((await subscribed(freshCh)) !== 'SUBSCRIBED', "a2 can't open family A's live channel again (old key, new connection)");
// a1's app moves to the new channel, as main.js does when the key changes.
const newA = await famRow(a1, A);
check(newA.live_key !== keyA, 'removing a2 gave family A a new live key');
stopA1(); a1Live.clear(); stopA1 = watchFamily(a1, newA, a1Live.cb); await wait(2500);
await a1.from('items').upsert({ household_id: A, id: 'after-' + run, kind: 'todos', data: { title: 'After removal' } });
await a1.from('items').delete().eq('household_id', A).eq('id', 'after-' + run);
await wait(3000);
check(fresh.got.length === 0, 'a2 gets nothing on a new connection');
check(a1Live.got.length >= 2, 'a1 still gets live updates on the new channel', 'got ' + a1Live.got.length);
check(la2.got.length === 0, "a2's already-open connection gets no more of A's updates", `got ${la2.got.length}: ${JSON.stringify(la2.got).slice(0, 200)}`);

// Leaving.
check(!(await a2.rpc('join_household', { p_code: rem.data })).error, 'a2 can join again only with the new code');
const codeBeforeLeave = (await hhRow(a1, A)).invite_code;
const left = await a2.rpc('leave_household', { p_household: A });
check(!left.error, 'a2 leaves family A', JSON.stringify(left));
check((await householdOf(a2.userId)) === null && (await a2.from('items').select('id').eq('household_id', A)).data?.length === 0, 'after leaving, a2 has no family and sees nothing');
check((await hhRow(a1, A)).invite_code !== codeBeforeLeave, 'leaving changes the code too');
check(!(await b2.rpc('leave_household', { p_household: B })).error, 'b2 leaves family B');
check(await raises(b1.rpc('leave_household', { p_household: B })), "b1, now the only one, can't leave (the family would be orphaned)");
check(await raises(b1.rpc('leave_household', { p_household: A })), "b1 can't 'leave' a family they're not in");
check((await householdOf(b1.userId)) === B && (await householdOf(a1.userId)) === A, 'a1 and b1 are still in their own families');

freshCh.unsubscribe(); a2again.removeAllChannels(); stopA1(); c1.removeAllChannels(); await admin.auth.admin.deleteUser(c1.userId);
stopA2(); stopB1(); a1.removeAllChannels(); a2.removeAllChannels(); b1.removeAllChannels(); b2.removeAllChannels();
for (const c of [a1, a2, b1, b2]) await admin.auth.admin.deleteUser(c.userId);
await admin.from('households').delete().in('id', [A, B]);
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
