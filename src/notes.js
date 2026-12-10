// Notes: what the family wants the assistant to know. Plain sentences, for the whole family or for one
// person, such as "Mayank has NZ and GB passports and travels on the GB one". The assistant reads them
// before it suggests anything, and they go along with the AI reads that already happen (the Home
// briefing, diary and email suggestions, Add anything), so they cost no extra reads.
//
// Each note is an items record (kind events, type "note"), so no database change is needed:
//   { id, type: 'note', text, who: [], from: 'YYYY-MM-DD' | '', until: 'YYYY-MM-DD' | '', trip: tripId | '',
//     about: vaultId | '', quiet: bool, mute: 'rule:<rule>:<event>' | 'home:<card>' | '', checked: ms, created: ms }
// from/until: when it applies (either can be empty). trip: the note ends with that trip.
// about + quiet: no suggestions about that Vault item while the note applies (the NZ passport case).
// mute: a built-in suggestion the family told the app it doesn't need, from "Tell it why" on a dismissal.
// checked: when someone last said it's still true. Ongoing notes are asked about again after a while.
//
// Everything here is plain rules on the phone: no names, countries or family data are built in.

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
export const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export const STALE_DAYS = 120; // ask "Still true?" about an ongoing note after about four months
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MRE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ORD = '(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)';
// A date as people type it: 2027-03-31, 31/3/2027, 31 March 2027, March 31st, March 2027, March, end of March.
const DATE = '(?:(?:the\\s+)?end\\s+of\\s+)?(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|' + ORD + '\\s+(?:of\\s+)?' + MRE + '(?:,?\\s+\\d{4})?|' + MRE + '\\s+' + ORD + '(?:,?\\s+\\d{4})?|' + MRE + '(?:\\s+\\d{4})?)';
const D = '(' + DATE.replace(/\((?!\?)/g, '(?:') + ')'; // one capturing group per date
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, couple: 2, few: 3 };

// One typed date, as a range: "March" is the whole month, "31 March" one day. Without a year it's the
// next time that comes round on or after `after`.
function readDate(s, after) {
  s = s.toLowerCase().replace(/^(the\s+)?end\s+of\s+/, '').trim();
  let y = null, m = null, d = null, mt;
  if ((mt = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) { y = +mt[1]; m = +mt[2] - 1; d = +mt[3]; }
  else if ((mt = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) { d = +mt[1]; m = +mt[2] - 1; if (mt[3]) y = mt[3].length === 2 ? 2000 + +mt[3] : +mt[3]; }
  else {
    const mon = s.match(new RegExp(MRE)); if (!mon) return null;
    m = MONTHS.indexOf(mon[1].slice(0, 3));
    const yr = s.match(/\b(\d{4})\b/); if (yr) y = +yr[1];
    const dy = s.replace(/\b\d{4}\b/, '').match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/); if (dy) d = +dy[1];
  }
  if (m < 0 || m > 11 || (d && (d < 1 || d > 31))) return null;
  const range = (yy) => ({ start: ymd(new Date(yy, m, d || 1)), end: ymd(new Date(yy, m, d ? Math.min(d, lastDay(yy, m)) : lastDay(yy, m))) });
  if (y) return range(y);
  let yy = after.getFullYear(); if (range(yy).end < ymd(after)) yy++;
  return range(yy);
}

// When a note applies, worked out from its own words. Returns { from, until, said } or null, where
// said is the phrase it was read from. breaks: the school holidays, for "this term".
export function readWhen(text, today, breaks = []) {
  const t = ' ' + String(text || '').toLowerCase().replace(/[’']/g, '') + ' ', td = ymd(today);
  let m;
  // A range: "from Jan to Mar", "Jan to Mar 2027", "3 Feb - 10 Feb", "between May and July".
  if ((m = t.match(new RegExp('\\b(?:from\\s+|between\\s+)?' + D + '\\s*(?:to|until|till|til|through|thru|and|-|–)\\s*' + D + '\\b')))) {
    const b0 = readDate(m[2], today), a = readDate(m[1], b0 && /\d{4}/.test(m[2]) && !/\d{4}/.test(m[1]) ? addDays(parse(b0.end), -366) : today);
    const b = a && readDate(m[2], parse(a.start));
    if (a && b && b.end >= a.start) return { from: a.start > td ? a.start : '', until: b.end, said: m[0].trim() };
  }
  if ((m = t.match(new RegExp('\\b(until|till|til|up to|through|thru|valid until|valid till|expires?|expiring|runs out|ends?|ending|by|before)\\s+(?:on\\s+|in\\s+)?' + D)))) {
    const b = readDate(m[2], today);
    if (b) return { from: '', until: m[1] === 'before' ? ymd(addDays(parse(b.start), -1)) : b.end, said: m[0].trim() };
  }
  if ((m = t.match(new RegExp('\\b(from|starting|starts|after)\\s+(?:on\\s+|in\\s+)?' + D)))) {
    const a = readDate(m[2], today); if (a) return { from: m[1] === 'after' ? ymd(addDays(parse(a.end), 1)) : a.start, until: '', said: m[0].trim() };
  }
  if ((m = t.match(/\bfor (?:the next |another )?(\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|a couple of|a few) (day|week|month|year)s?\b/))) {
    const n = NUM[m[1].replace(/^a (couple|few) of$/, '$1').replace(/^a (couple|few)$/, '$1')] || +m[1] || 1, u = m[2];
    const end = u === 'day' ? addDays(today, n - 1) : u === 'week' ? addDays(today, n * 7 - 1) : u === 'month' ? new Date(today.getFullYear(), today.getMonth() + n, today.getDate() - 1) : new Date(today.getFullYear() + n, today.getMonth(), today.getDate() - 1);
    return { from: '', until: ymd(end), said: m[0].trim() };
  }
  if ((m = t.match(/\b(this|next) (week|month|year|term)\b/))) {
    const next = m[1] === 'next', u = m[2];
    if (u === 'week') { const mon = addDays(today, -((today.getDay() + 6) % 7) + (next ? 7 : 0)); return { from: next ? ymd(mon) : '', until: ymd(addDays(mon, 6)), said: m[0] }; }
    if (u === 'month') { const a = new Date(today.getFullYear(), today.getMonth() + (next ? 1 : 0), 1); return { from: next ? ymd(a) : '', until: ymd(new Date(a.getFullYear(), a.getMonth() + 1, 0)), said: m[0] }; }
    if (u === 'year') { const y = today.getFullYear() + (next ? 1 : 0); return { from: next ? y + '-01-01' : '', until: y + '-12-31', said: m[0] }; }
    // Terms: from the school holidays the family entered on the School tab.
    const bs = (breaks || []).filter((b) => b && b.start).map((b) => ({ start: b.start, end: b.end || b.start })).sort((a, b) => a.start.localeCompare(b.start));
    const long = bs.filter((b) => (parse(b.end) - parse(b.start)) / 864e5 >= 4); // half terms and holidays, not single days off
    const after = long.filter((b) => b.start > td);
    const cur = after[0]; if (!cur) return null;
    if (!next) return { from: '', until: ymd(addDays(parse(cur.start), -1)), said: m[0] };
    const nxt = after[1]; if (!nxt) return null;
    return { from: ymd(addDays(parse(cur.end), 1)), until: ymd(addDays(parse(nxt.start), -1)), said: m[0] };
  }
  if ((m = t.match(/\b(today|tonight)\b/))) return { from: '', until: td, said: m[0] };
  if ((m = t.match(/\btomorrow\b/))) { const k = ymd(addDays(today, 1)); return { from: k, until: k, said: m[0] }; }
  return null;
}

export const fmtDay = (s, today) => { const d = parse(s); return d.getDate() + ' ' + MON[d.getMonth()] + (d.getFullYear() !== (today || new Date()).getFullYear() ? ' ' + d.getFullYear() : ''); };

// Whether a note applies on a day (YYYY-MM-DD). tripEndOf(id) gives a trip's last day, or '' if it's gone.
export function applies(n, day, tripEndOf) {
  if (!n || !String(n.text || '').trim()) return false;
  if (n.from && day < n.from) return false;
  if (n.until && day > n.until) return false;
  if (n.trip) { const e = tripEndOf(n.trip); if (!e || day > e) return false; }
  return true;
}
// past: it no longer applies and never will again. later: it starts after today.
export function state(n, today, tripEndOf) {
  const td = ymd(today);
  if (n.until && n.until < td) return 'past';
  if (n.trip) { const e = tripEndOf(n.trip); if (!e || e < td) return 'past'; }
  if (n.from && n.from > td) return 'later';
  return 'now';
}
// An ongoing note nobody has looked at for a while: no end date, not tied to a trip.
export function isStale(n, now) {
  if (n.until || n.trip) return false;
  const at = n.checked || n.created || 0;
  return !!at && now - at > STALE_DAYS * 864e5;
}

// The window in words: "Ongoing", "Until 31 Mar", "From 1 Jan to 31 Mar", "Until the end of the Lisbon trip".
export function windowText(n, today, tripTitle) {
  if (n.trip) return 'Until the end of the ' + (tripTitle(n.trip) || 'trip') + ' trip';
  if (n.from && n.until) return n.from === n.until ? 'On ' + fmtDay(n.from, today) : 'From ' + fmtDay(n.from, today) + ' to ' + fmtDay(n.until, today);
  if (n.until) return 'Until ' + fmtDay(n.until, today);
  if (n.from) return 'From ' + fmtDay(n.from, today);
  return 'Ongoing';
}

// What a dismissed suggestion tells us, for "Tell it why": which Vault item it was about, or which
// built-in suggestion to stop. key and why come from the suggestion (suggest.js, home.js).
export function fromDismissal(key, why) {
  const k = String(key || ''), p = k.split(':');
  if (p[0] === 'vault') return { about: p[1], mute: '' };
  if (p[0] === 'home' && (p[1] === 'v' || p[1] === 'pp')) return { about: p[2], mute: '' };
  if (p[0] === 'home' && (p[1] === 'meals' || p[1] === 'hol')) return { about: '', mute: 'home:' + p[1] };
  if (p[0] === 'home' || p[0] === 'ai' || p[0] === 'mail') return { about: '', mute: '' }; // one-offs: the note still goes to Claude
  if (why) return { about: '', mute: 'rule:' + p[0] + ':' + norm(why).slice(0, 60) }; // a built-in rule for an event, such as "Pack kit for <match>"
  return { about: '', mute: '' };
}

// What active notes switch off today: Vault item ids, and built-in suggestions.
export function quietSets(notes, day, tripEndOf) {
  const vault = new Set(), mute = new Set();
  for (const n of notes || []) {
    if (!applies(n, day, tripEndOf)) continue;
    if (n.about && n.quiet) vault.add(n.about);
    if (n.mute) mute.add(n.mute);
  }
  return { vault, mute };
}
// Whether a suggestion (from suggest.js or home.js) is switched off by a note.
export function isQuiet(s, q) {
  const k = String(s.key || ''), p = k.split(':');
  if (p[0] === 'vault' && q.vault.has(p[1])) return true;
  if (p[0] === 'home') { if ((p[1] === 'v' || p[1] === 'pp') && q.vault.has(p[2])) return true; return q.mute.has('home:' + p[1]); }
  if (s.src === 'rule' || p[0] === 'trip') return q.mute.has('rule:' + p[0] + ':' + norm(s.why).slice(0, 60));
  return false;
}

// The notes as short lines for Claude: who it's about, the note, and when it applies.
export function forAI(notes, today, { names, tripTitle, vaultName, tripEndOf, max = 30 }) {
  const td = ymd(today), out = [];
  for (const n of notes || []) {
    if (state(n, today, tripEndOf) === 'past') continue;
    const who = names(n.who || []);
    const when = windowText(n, today, tripTitle);
    const about = n.about && vaultName(n.about) ? ' [about: ' + vaultName(n.about) + ']' : '';
    out.push((who ? who + ': ' : 'Family: ') + String(n.text).replace(/\s+/g, ' ').trim().slice(0, 280) + about + (when === 'Ongoing' ? '' : ' (' + when.toLowerCase() + (n.from && n.from > td ? ', not yet' : '') + ')'));
    if (out.length >= max) break;
  }
  return out;
}
