// The email reader: one reader for all new email in every connected Google account, feeding every module.
// It replaced the trip finder's email half and the "jobs from email" reader (REV-65). Gmail stays read only.
//
// How it keeps the cost down, cheapest first:
//   1. Free, on the phone: emails already read, newsletters (a List-Unsubscribe header in Gmail's
//      Promotions, Social or Forums tabs), muted senders and accounts the family said never to read are
//      skipped without fetching more than the headers.
//   2. Cheap: the smallest Claude model sorts what is left by sender, subject and Gmail's preview
//      (api/mail/route.js, step 'sort', up to 50 a call).
//   3. Full read only for what matters: booking emails with machine-readable booking data are read on the
//      phone for free (tripscan.js); the rest are read by Claude, 10 at a time, with only the modules the
//      family has switched on (step 'read').
//
// Where things go: bookings join or start a trip by themselves (as the trip finder always did); diary
// events, to-dos and House dates arrive as one-tap suggestions with a link to the email.
// Email text is never stored: the shared record keeps ids read, what was found and a link back.
//
// The shared record (kind events, id 'mail-reader', type 'mailreader'):
//   seen    email ids already handled (newest 3,000), so no device fetches or sends one twice
//   found   [{k: email id, d: date sent, subj, url, from, mine, s: [{t: 'todo'|'event'|'house', ...}]}]
//   at      when anyone last finished a check; scanning: a check is under way (another device waits)
//   muted   sender addresses the family muted; skipAcc: Google account ids never to read

export const READER_ID = 'mail-reader';
export const EVERY = 3 * 3600000;
export const SORT_BATCH = 50, READ_BATCH = 10, MAX_SORT = 150, MAX_READ = 30;

// Which sorted kinds are worth a full read, given the modules that are on. Planner is always on, so
// school emails, appointments and jobs are always read (they land in the diary and To-dos when School is
// off). Receipts wait for Money; grocery orders become a delivery in the diary when Meals is on.
export function wanted(kind, on) {
  if (kind === 'trip') return on.has('trips');
  if (kind === 'school' || kind === 'appointment' || kind === 'todo') return true;
  if (kind === 'renewal') return true; // a House date when House is on, otherwise a to-do
  if (kind === 'groceries') return on.has('meals');
  return false;
}

// Gmail search for new mail: since the last check (with a day's overlap), at most two weeks back.
// The first check for a family also looks a year back for booking emails, so upcoming trips are found.
export function query(lastAt, now = Date.now()) {
  const days = lastAt ? Math.min(14, Math.ceil((now - lastAt) / 864e5) + 1) : 14;
  return 'newer_than:' + days + 'd -in:chats -in:sent -in:drafts';
}

export const addressOf = (from) => { const m = String(from || '').match(/<([^>]+)>/); return (m ? m[1] : String(from || '')).trim().toLowerCase(); };
export const nameOf = (from) => (String(from || '').match(/^\s*"?([^"<]+?)"?\s*</)?.[1] || addressOf(from).replace(/@.*/, '')).trim();
const TABS = ['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS'];
export const isNewsletter = (m) => !!m.unsub && (m.labels || []).some((l) => TABS.includes(l));
// Muted: a whole address ("news@school.org") or a whole domain ("@school.org").
export function isMuted(m, muted) {
  const a = addressOf(m.from), dom = a.slice(a.indexOf('@'));
  return (muted || []).some((x) => x === a || x === dom);
}
// Step 1: what's worth sorting. Returns {keep, skipped} (skipped ids are marked read straight away).
export function freeFilter(list, { muted } = {}) {
  const keep = [], skipped = [];
  for (const m of list) (isNewsletter(m) || isMuted(m, muted) || (m.labels || []).includes('SPAM') ? skipped : keep).push(m);
  return { keep, skipped: skipped.map((m) => m.id) };
}

// Who a name is: first names Claude gives back, matched to the family's people.
const norm = (v) => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]+/g, '');
export const whoIds = (names, members) => [...new Set((names || []).map((n) => members.find((m) => norm(m.name) && norm(m.name) === norm(String(n).split(' ')[0]))).filter(Boolean).map((m) => m.id))];

// What Claude found in one batch, grouped by email, ready to keep in the shared record.
// mods: modules on; members: the family. Returns [{k, d, subj, url, from, mine, s: [...]}].
export function groupFound(res, info, { on, members, user }) {
  const by = new Map();
  const add = (k, x) => { if (!info[k]) return; if (!by.has(k)) by.set(k, []); if (by.get(k).length < 4) by.get(k).push(x); };
  for (const e of res.events || []) add(e.email, { t: 'event', title: e.title, date: e.date, time: e.time, end: e.end, who: whoIds(e.who, members), school: !!e.school && on.has('school') });
  for (const j of res.todos || []) add(j.email, { t: 'todo', text: j.text, date: j.date, time: j.time, who: whoIds(j.who, members), school: !!j.school, trip: on.has('trips') ? j.trip || '' : '' });
  for (const h of res.house || []) add(h.email, { t: 'house', cat: h.cat, title: h.title, date: h.date, who: whoIds(h.who, members) });
  return [...by].map(([k, s]) => {
    const m = info[k];
    return { k, d: m.d, subj: String(m.subject || '').slice(0, 120), url: m.url || '', from: addressOf(m.from), mine: m.shared ? '' : user || '', s };
  });
}

// Keep what was found until it's a week past its date, or six weeks for things with no date.
export function prune(found, today) {
  const ymd = (d) => d.toISOString().slice(0, 10);
  const gone = ymd(new Date(today.getTime() - 7 * 864e5)), old = ymd(new Date(today.getTime() - 45 * 864e5));
  return (found || []).filter((m) => (m.s || []).some((x) => (x.date ? x.date >= gone : (m.d || '') >= old)));
}
