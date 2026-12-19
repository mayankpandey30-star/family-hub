// Suggested to-dos (some with a time to be reminded at) from what's coming up in the diary, and from
// jobs Claude spotted in new emails (main.js scanMailJobs).
//
// Built-in rules cover the common cases for free (trips and flights, birthdays, school trips,
// appointments, dressing-up days, matches, parents' evenings, weddings, exams). Unusual one-off events
// can be read by Claude instead (api/ai/suggest.js), which counts toward the family's monthly AI reads.
// Nothing here is saved by itself: each suggestion is added with one tap, or dismissed.
//
// Every suggestion has a stable key built from the rule and the event it's for, so a suggestion that
// was added or dismissed is never offered again (main.js keeps those keys in a shared record).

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
    // A child's party (not a birthday party, which the rule above covers): the same card-and-present job.
    id: 'party', re: /\bparty\b/i, routine: false,
    make: (e) => [{ kind: 'todos', text: 'Card and present for ' + short(e.title), days: 4, list: 'Errands' }],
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
// mail: jobs Claude found in new emails [{k: email id, subj, url, s: [{text, date, time, trip}]}].
// vault: ready-made suggestions from the Vault (vault.js vaultSuggestions), such as renewing a passport.
export function suggest({ today, occ, trips, ai, skip, items, mail, vault }) {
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
    if (ATTEND.test(s.text)) return; // the event is in the diary already: going to it isn't a to-do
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
    if (e.jrny) continue; // a journey to the airport the app planned: the flight has its own suggestions
    const r = ruleFor(e);
    if (r && (!e.rec || r.routine)) { r.make(e).forEach((s, i) => push(r.id + ':' + k + ':' + i, s, e, 'rule')); continue; }
    for (const [i, s] of (aiMap.get(k) || []).entries()) push('ai:' + k + ':' + i, s, e, 'ai');
  }
  const old = ymd(addDays(today, -7));
  // Something at a set time (an interview, a call, a party) is a diary event, not a to-do (Mayank
  // 2026-12-19): it's offered for the diary, never once it's over, once however many emails mention it,
  // and not at all when the diary already has it. Older jobs saved before emails were sorted into
  // to-dos and events count as events when they have a day and a time, or start with Attend/Join.
  const diaryAt = (k, t, words) => (occ || []).some((e) => e.date === k && ((t && e.time && Math.abs(mins(e.time) - mins(t)) <= 30) || overlap(words, e.title) >= 2));
  for (const m of mail || []) for (const [i, j] of (m.s || []).entries()) {
    const key = 'mail:' + m.k + ':' + i;
    if (skipSet.has(key) || haveSug.has(key) || have.has(norm(j.text))) continue;
    const isEv = j.kind === 'event' || (j.date && j.time && j.kind !== 'todo') || ATTEND.test(j.text);
    if (isEv) {
      if (!j.date || j.date < td) continue; // over, or no day to put it on
      const title = cap(String(j.text).replace(ATTEND, '').trim()), slot = 'ev:' + j.date + ':' + (j.time || norm(title));
      if (made.has(slot) || diaryAt(j.date, j.time, title)) continue;
      made.add(slot);
      out.push({ key, kind: 'events', text: title, date: j.date, time: j.time || '', list: '', who: [], trip: j.trip || '', why: m.subj || 'an email', on: j.date, url: m.url || '', src: 'mail' });
      continue;
    }
    if (j.date && j.date < old) continue; // a deadline long gone: drop it
    out.push({ key, kind: 'todos', text: j.text, date: j.date ? (j.date > td ? j.date : td) : '', late: !!j.date && j.date < td, time: j.time || '', list: j.trip ? 'Trip' : 'Home', who: [], trip: j.trip || '', why: m.subj || 'an email', on: '', url: m.url || '', src: 'mail' });
  }
  return out.sort((a, b) => ((a.date || '9999') + (a.time || '')).localeCompare((b.date || '9999') + (b.time || '')) || a.text.localeCompare(b.text));
}

const ATTEND = /^(attend|join|go to|be at|take part in|dial in to|dial into)\s+(the\s+)?/i;
const mins = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
const cap = (x) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
const STOP = new Set('the a an and with for to of on at in your you my call meeting interview remote'.split(' '));
const overlap = (a, b) => { const w = new Set(norm(a).split(' ').filter((x) => x.length > 2 && !STOP.has(x))); return norm(b).split(' ').filter((x) => w.has(x)).length; };

// Events worth asking Claude about: one-off, coming up soon, no rule fits, not asked about before.
export function forClaude({ today, occ, asked }) {
  const td = ymd(today), done = new Set(asked || []), out = [], seen = new Set();
  for (const e of occ || []) {
    if (!(e.date > td) || daysBetween(td, e.date) > LOOK_AHEAD || e.rec || e.trip) continue;
    if (e.jrny) continue;
    const k = evKey(e); if (seen.has(k) || done.has(k) || ruleFor(e)) continue; seen.add(k);
    if (String(e.title || '').trim().length < 3 || /^\(busy\)$/i.test(e.title)) continue;
    out.push({ key: k, title: short(e.title, 120), notes: short(e.notes, 200), date: e.date, time: e.time || '' });
  }
  return out;
}
