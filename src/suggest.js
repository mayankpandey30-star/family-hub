// Suggested to-dos (some with a time to be reminded at) from what's coming up in the diary, and from
// what the email reader found in new emails (mailreader.js): diary events, jobs and House dates.
//
// Built-in rules cover the common cases for free (trips and flights, birthdays, school trips,
// appointments, dressing-up days, matches, parents' evenings, weddings, exams). Unusual one-off events
// can be read by Claude instead (api/ai/suggest.js), which counts toward the family's monthly AI reads.
// Nothing here is saved by itself: each suggestion is added with one tap, or dismissed.
//
// Every suggestion has a stable key built from the rule and the event it's for, so a suggestion that
// was added or dismissed is never offered again (main.js keeps those keys in a shared record).

import { VCAT } from './vault.js';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmtT = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return ((h + 11) % 12 + 1) + ':' + pad(m) + (h < 12 ? ' am' : ' pm'); };
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const short = (s, n = 48) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };

export const LOOK_AHEAD = 21; // days of diary to look at (trips: TRIP_AHEAD)
export const TRIP_AHEAD = 35;

// Each rule: id, which events it fits (title and notes), whether repeating events count, and what it suggests.
// days = how many days before the event; time = a reminder's time, if any.
const FLIGHT = /\bflights?\b|✈|\bfly(ing)? (to|home|back|out)\b|\bdeparts?\b|\bdeparture\b/i;
export const RULES = [
  {
    id: 'bday', re: /\bbirthday\b|\bb'?day\b|\bbirthday party\b/i, routine: true,
    make: (e) => [{ kind: 'todos', text: 'Card and present for ' + short(e.title), days: 7, list: 'Errands' }],
  },
  {
    id: 'gift', re: /\bwedding\b|\bchristening\b|\bbaptism\b|\bbaby shower\b|\banniversary\b|\bengagement party\b|\bhouse ?warming\b|\bbar mitzvah\b|\bbat mitzvah\b/i, routine: true,
    make: (e) => [{ kind: 'todos', text: 'Card and gift for ' + short(e.title), days: 7, list: 'Errands' }],
  },
  {
    id: 'schooltrip', re: /\b(school|class|field|year \d+|y\d+|form)\s+trip\b|\bexcursion\b|\bresidential\b|\bschool visit to\b/i,
    make: (e) => [
      { kind: 'todos', text: 'Return the permission slip for ' + short(e.title), days: 10, list: 'School' },
      { kind: 'reminders', text: 'Packed lunch for ' + short(e.title) + ' tomorrow', days: 1, time: '19:00' },
    ],
  },
  {
    id: 'dressup', re: /\bnon[- ]?uniform\b|\bmufti\b|\bdress[- ]?up\b|\bworld book day\b|\bcostume\b|\bfancy dress\b|\bchristmas jumper\b|\bnativity\b|\bschool play\b|\bown clothes\b/i,
    make: (e) => [{ kind: 'todos', text: 'Sort out an outfit for ' + short(e.title), days: 5, list: 'School' }],
  },
  {
    id: 'appt', re: /\bdentist\b|\bdental\b|\borthodont|\bdoctor\b|\bdr\.? [a-z]|\bgp\b|\bhospital\b|\bclinic\b|\boptician\b|\beye test\b|\bphysio|\bvaccin|\bjabs?\b|\bcheck-?up\b|\bappointment\b|\bappt\b|\bvets?\b|\bhair ?cut\b|\bhairdresser\b|\bbarber\b|\bmot\b|\bcar service\b/i,
    make: (e) => [{ kind: 'reminders', text: short(e.title) + ' tomorrow' + (e.time ? ' at ' + fmtT(e.time) : ''), days: 1, time: '19:00' }],
  },
  {
    id: 'kit', re: /\bmatch\b|\btournament\b|\bgala\b|\bfixture\b|\bsports day\b|\bcompetition\b|\brace\b|\bgrading\b|\bmeet\b.*\b(swim|athletic)/i,
    make: (e) => [{ kind: 'reminders', text: 'Pack kit for ' + short(e.title), days: 1, time: '19:00' }],
  },
  {
    id: 'parents', re: /\bparents'?\s*evening\b|\bparent[- ]teacher\b|\bparents'?\s*meeting\b|\bschool report\b/i,
    make: (e) => [{ kind: 'reminders', text: short(e.title) + ' tomorrow' + (e.time ? ' at ' + fmtT(e.time) : ''), days: 1, time: '19:00' }],
  },
  {
    id: 'exam', re: /\bexams?\b|\bmocks?\b|\bsats\b|\bgcses?\b|\ba[- ]levels?\b|\b11\+|\bspelling test\b|\bentrance test\b|\bmusic exam\b/i,
    make: (e) => [{ kind: 'reminders', text: 'Start revising for ' + short(e.title), days: 7, time: '' }],
  },
  {
    id: 'flight', re: FLIGHT,
    make: (e) => [
      { kind: 'reminders', text: 'Check in online for ' + short(e.title), days: 1, time: '09:00' },
      ...(e.trip ? [] : [{ kind: 'reminders', text: 'Start packing for ' + short(e.title), days: 5, time: '' }]),
    ],
  },
];

// Trips are their own records: start packing about a week before (a few days for a short trip).
function tripSuggestions(t, flying) {
  const len = daysBetween(t.date, t.until && t.until >= t.date ? t.until : t.date) + 1;
  const long = flying || len >= 5;
  return [{ kind: 'reminders', text: 'Start packing for ' + short(t.title) + (/\btrip\b/i.test(t.title) ? '' : ' trip'), days: long ? 7 : 3, time: '' }];
}

export const isTravel = (e) => FLIGHT.test(e.title + ' ' + (e.notes || ''));
export const evKey = (e) => (e.src === 'g' ? 'g:' + e.gid : 'l:' + e.id + ':' + e.date);
export const ruleFor = (e) => RULES.find((r) => r.re.test(e.title + ' ' + (e.notes || '')));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// occ: upcoming one-day events [{src, id|gid, title, notes, date, time, who[], rec, trip}] (trip = id of a trip it falls in)
// trips: trip records. ai: cached Claude results [{k: evKey, s: [{kind, text, days, time}]}].
// skip: keys already added or dismissed. items: existing to-dos (to avoid repeats).
// mail: what the email reader found [{k: email id, subj, url, from, s: [{t: 'todo'|'event'|'house', ...}]}]
// (mailreader.js); events and vaultItems are the family's own, so something already added isn't offered again.
// vault: ready-made suggestions from the Vault (vault.js vaultSuggestions), such as renewing a passport.
export function suggest({ today, occ, trips, ai, skip, items, mail, vault, events, vaultItems }) {
  const td = ymd(today), out = [], skipSet = new Set(skip || []);
  const have = new Set((items || []).map((x) => norm(x.text)));
  const haveSug = new Set((items || []).map((x) => x.sug).filter(Boolean));
  const tripHave = (id) => new Set((items || []).filter((x) => x.trip === id).map((x) => norm(x.text).split(' ').slice(0, 2).join(' ')));
  const aiMap = new Map((ai || []).map((a) => [a.k, a.s || []]));
  const haveOpen = new Set((items || []).filter((x) => !x.done).map((x) => norm(x.text))); // last year's card doesn't count
  const made = new Set(); // the same job from two places (a birthday in the Vault and in Google Calendar) shows once
  for (const v of vault || []) {
    if (skipSet.has(v.key) || haveSug.has(v.key) || haveOpen.has(norm(v.text)) || made.has(norm(v.text))) continue;
    made.add(norm(v.text)); out.push(v);
  }
  const push = (key, s, ev, src) => {
    if (skipSet.has(key) || haveSug.has(key) || have.has(norm(s.text)) || made.has(norm(s.text))) return;
    made.add(norm(s.text));
    if (ev.trip && tripHave(ev.trip).has(norm(s.text).split(' ').slice(0, 2).join(' '))) return;
    let date = ymd(addDays(parse(ev.date), -Math.max(0, s.days || 0)));
    if (date < td) date = td;
    if (date > ev.date) date = ev.date;
    out.push({ key, kind: s.kind, text: s.text, date, time: s.kind === 'reminders' ? (s.time || '') : '', list: ev.trip ? 'Trip' : s.list || 'Home', who: ev.who || [], trip: ev.trip || '', why: ev.title, on: ev.date, src });
  };
  for (const t of trips || []) {
    if (!(t.date > td) || daysBetween(td, t.date) > TRIP_AHEAD) continue;
    const flying = /flight|fly|airport/i.test(t.bookings || '') || (t.srcKeys || []).some((k) => String(k).startsWith('flight'));
    tripSuggestions(t, flying).forEach((s, i) => push('trip:' + t.id + ':' + i, s, { title: t.title, date: t.date, who: t.who || [], trip: t.id }, 'rule'));
  }
  const seenEv = new Set();
  for (const e of occ || []) {
    if (!(e.date > td) || daysBetween(td, e.date) > LOOK_AHEAD) continue;
    const k = evKey(e); if (seenEv.has(k)) continue; seenEv.add(k);
    const r = ruleFor(e);
    if (r && (!e.rec || r.routine)) { r.make(e).forEach((s, i) => push(r.id + ':' + k + ':' + i, s, e, 'rule')); continue; }
    for (const [i, s] of (aiMap.get(k) || []).entries()) push('ai:' + k + ':' + i, s, e, 'ai');
  }
  const old = ymd(addDays(today, -7));
  const haveEv = new Set((events || []).map((e) => e.date + ' ' + norm(e.title)));
  const haveVault = new Set((vaultItems || []).map((v) => v.cat + ' ' + v.date));
  for (const m of mail || []) for (const [i, j] of (m.s || []).entries()) {
    const key = 'mail:' + m.k + ':' + i;
    if (skipSet.has(key) || haveSug.has(key)) continue;
    const base = { key, who: j.who || [], trip: j.trip || '', why: m.subj || 'an email', url: m.url || '', from: m.from || '', src: 'mail' };
    if (j.t === 'event') { // something on a date, for the diary
      if (!(j.date >= td) || haveEv.has(j.date + ' ' + norm(j.title))) continue;
      out.push({ ...base, kind: 'events', text: j.title, date: j.date, time: j.time || '', end: j.end || '', on: j.date, list: j.school ? 'School' : '' });
    } else if (j.t === 'house') { // a renewal or expiry date to keep in House
      if (!(j.date >= old) || haveVault.has(j.cat + ' ' + j.date)) continue;
      const c = VCAT[j.cat] || VCAT.other;
      out.push({ ...base, kind: 'vault', cat: c.id, title: j.title || '', text: (j.title ? c.label + ' · ' + j.title : c.label) + (c.group === 'Documents' ? ' runs out' : c.group === 'Car' || c.group === 'Home' ? ' renews' : ' due'), date: j.date, time: '', on: j.date, list: '' });
    } else { // a job to do (older readers stored jobs without a type)
      if (have.has(norm(j.text)) || (j.date && j.date < old)) continue; // a deadline long gone: drop it
      out.push({ ...base, kind: 'todos', text: j.text, date: j.date ? (j.date > td ? j.date : td) : '', late: !!j.date && j.date < td, time: j.time || '', list: j.trip ? 'Trip' : j.school ? 'School' : 'Home', on: '' });
    }
  }
  return out.sort((a, b) => ((a.date || '9999') + (a.time || '')).localeCompare((b.date || '9999') + (b.time || '')) || a.text.localeCompare(b.text));
}

// Events worth asking Claude about: one-off, coming up soon, no rule fits, not asked about before.
export function forClaude({ today, occ, asked }) {
  const td = ymd(today), done = new Set(asked || []), out = [], seen = new Set();
  for (const e of occ || []) {
    if (!(e.date > td) || daysBetween(td, e.date) > LOOK_AHEAD || e.rec || e.trip) continue;
    const k = evKey(e); if (seen.has(k) || done.has(k) || ruleFor(e)) continue; seen.add(k);
    if (String(e.title || '').trim().length < 3 || /^\(busy\)$/i.test(e.title)) continue;
    out.push({ key: k, title: short(e.title, 120), notes: short(e.notes, 200), date: e.date, time: e.time || '' });
  }
  return out;
}
