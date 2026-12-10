// The Vault: the family's key dates that come round once a year or run out, such as birthdays,
// anniversaries, passports, driving licences, the car's MOT and insurance, the boiler service and
// check-ups. Each one is an items record (kind events, type "vault"), so no database change is needed:
//   { id, type: 'vault', cat, title, who: [], date: 'YYYY-MM-DD', every: months (0 = once), lead: days, noYear, notes }
// date is the birthday, the anniversary, the expiry date or the renewal date. Only names and dates are kept:
// the app never asks for passport, licence or policy numbers, and Add anything strips them out.
//
// Categories are plain data, so other countries' documents can be added later without touching the logic.

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);

export const VGROUPS = ['Celebrations', 'Documents', 'Car', 'Home', 'Health', 'School', 'Other'];
// every: how often it comes round, in months (0 = a one-off date such as an expiry). lead: days of notice.
// todo: the to-do suggested when it's time to act. name: what to call the title field.
export const VCATS = [
  { id: 'birthday', label: 'Birthday', group: 'Celebrations', every: 12, lead: 10, name: 'Whose birthday', ph: 'Grandma', todo: (n) => 'Card and present for ' + n },
  { id: 'anniversary', label: 'Anniversary', group: 'Celebrations', every: 12, lead: 10, name: 'Name', ph: 'Our wedding', todo: (n) => 'Card and gift for ' + n },
  { id: 'passport', label: 'Passport', group: 'Documents', every: 0, lead: 183, expires: true, todo: (n) => 'Renew ' + n },
  { id: 'licence', label: 'Driving licence', group: 'Documents', every: 0, lead: 60, expires: true, todo: (n) => 'Renew ' + n },
  { id: 'visa', label: 'Visa or residence permit', group: 'Documents', every: 0, lead: 90, expires: true, todo: (n) => 'Renew ' + n },
  { id: 'ghic', label: 'Health card (GHIC/EHIC)', group: 'Documents', every: 0, lead: 30, expires: true, todo: (n) => 'Renew ' + n },
  { id: 'mot', label: 'MOT', group: 'Car', every: 12, lead: 30, name: 'Car', ph: 'Blue Golf', todo: (n) => 'Book ' + n },
  { id: 'carins', name: 'Car', ph: 'Blue Golf', label: 'Car insurance', group: 'Car', every: 12, lead: 28, expires: true, todo: (n) => 'Compare quotes for ' + n },
  { id: 'cartax', name: 'Car', ph: 'Blue Golf', label: 'Car tax', group: 'Car', every: 12, lead: 14, expires: true, todo: (n) => 'Renew ' + n },
  { id: 'carservice', name: 'Car', ph: 'Blue Golf', label: 'Car service', group: 'Car', every: 12, lead: 30, todo: (n) => 'Book ' + n },
  { id: 'breakdown', name: 'Car', ph: 'Blue Golf', label: 'Breakdown cover', group: 'Car', every: 12, lead: 28, expires: true, todo: (n) => 'Renew ' + n },
  { id: 'homeins', label: 'Home insurance', group: 'Home', every: 12, lead: 28, expires: true, todo: (n) => 'Compare quotes for ' + n },
  { id: 'boiler', label: 'Boiler service', group: 'Home', every: 12, lead: 30, todo: (n) => 'Book ' + n },
  { id: 'tvlicence', label: 'TV licence', group: 'Home', every: 12, lead: 30, expires: true, todo: (n) => 'Renew ' + n },
  { id: 'contract', label: 'Contract or subscription', group: 'Home', every: 12, lead: 30, name: 'What', ph: 'Broadband contract', renews: true, todo: (n) => 'Review ' + n + ' before it renews' },
  { id: 'dentist', label: 'Dentist check-up', group: 'Health', every: 6, lead: 21, todo: (n) => 'Book ' + n },
  { id: 'optician', label: 'Eye test', group: 'Health', every: 24, lead: 21, todo: (n) => 'Book ' + n },
  { id: 'vaccination', label: 'Vaccination', group: 'Health', every: 0, lead: 30, name: 'Which', ph: 'Preschool booster', todo: (n) => 'Book ' + n },
  { id: 'school', label: 'School application', group: 'School', every: 0, lead: 30, name: 'What', ph: 'Secondary school application', deadline: true, todo: (n) => 'Send in ' + n },
  { id: 'other', label: 'Something else', group: 'Other', every: 0, lead: 30, name: 'What', ph: 'Railcard', todo: (n) => 'Sort out ' + n },
];
export const VCAT = Object.fromEntries(VCATS.map((c) => [c.id, c]));
export const catOf = (v) => VCAT[v.cat] || VCAT.other;
export const everyOf = (v) => (v.every === undefined || v.every === '' || v.every === null ? catOf(v).every : +v.every || 0);
export const isCelebration = (v) => catOf(v).group === 'Celebrations';
export const EVERY = [[0, 'Just this date'], [6, 'Every 6 months'], [12, 'Every year'], [24, 'Every 2 years'], [36, 'Every 3 years'], [60, 'Every 5 years'], [120, 'Every 10 years']];
export const LEADS = [[7, '1 week before'], [10, '10 days before'], [14, '2 weeks before'], [21, '3 weeks before'], [30, '1 month before'], [60, '2 months before'], [90, '3 months before'], [183, '6 months before'], [274, '9 months before']];

const poss = (n) => n + (/s$/i.test(n) ? '’' : '’s');
const lower = (l) => (/^.[A-Z]/.test(l) ? l : l.charAt(0).toLowerCase() + l.slice(1)).replace(/\s*\(.*\)$/, '');
// What to call it: "Eli’s passport", "Grandma’s birthday", "Our wedding anniversary", "MOT · Blue Golf", "TV licence".
export function vaultName(v, names) {
  const c = catOf(v), t = String(v.title || '').trim(), who = names(v.who || []);
  if (c.id === 'birthday') { const n = t || who || 'Someone'; return /birthday/i.test(n) ? n : poss(n) + ' birthday'; }
  if (c.id === 'anniversary') { const n = t || 'Anniversary'; return /anniversary/i.test(n) ? n : n + ' anniversary'; }
  if (c.name === 'Car') return t ? c.label + ' · ' + t : c.label;
  if (t) return t;
  return who && !c.name ? poss(who) + ' ' + lower(c.label) : c.label;
}
// The to-do wording: "Renew Eli’s passport", "Book the MOT for Blue Golf", "Card and present for Grandma’s birthday".
export function vaultTodo(v, names) {
  const c = catOf(v), t = String(v.title || '').trim(), who = names(v.who || []);
  if (c.group === 'Celebrations') return c.todo(vaultName(v, names));
  if (c.name === 'Car') return c.todo('the ' + lower(c.label)) + (t ? ' for ' + t : '');
  if (t) return c.todo(t);
  return c.todo(who && !c.name ? poss(who) + ' ' + lower(c.label) : 'the ' + lower(c.label));
}

// The next time it comes round, on or after today (or the date itself for a one-off, even if past).
export function nextDate(v, today) {
  const td = ymd(today); if (!v.date) return '';
  const every = everyOf(v); if (!every) return v.date;
  const s = parse(v.date);
  const at = (k) => { const m = s.getMonth() + k * every, y = s.getFullYear() + Math.floor(m / 12), mm = ((m % 12) + 12) % 12; const last = new Date(y, mm + 1, 0).getDate(); return ymd(new Date(y, mm, Math.min(s.getDate(), last))); };
  let k = Math.max(0, Math.floor(((today.getFullYear() - s.getFullYear()) * 12 + today.getMonth() - s.getMonth()) / every) - 1);
  while (at(k) < td) k++;
  return at(k);
}
// For birthdays and anniversaries with a known year: the age they turn, or the years it marks.
export function yearsAt(v, next) {
  if (!isCelebration(v) || v.noYear || !v.date || !next) return 0;
  const n = +next.slice(0, 4) - +v.date.slice(0, 4);
  return n > 0 && n < 130 ? n : 0;
}
const leadOf = (v) => (v.lead === '' || v.lead == null ? catOf(v).lead : +v.lead || 0);
// When to act: the next date less the notice the family asked for.
export const actFrom = (v, next) => ymd(addDays(parse(next), -leadOf(v)));

// status: expired (a one-off date that has passed), act (time to sort it out), soon (within 60 days), later.
export function vaultStatus(v, today) {
  const td = ymd(today), next = nextDate(v, today); if (!next) return { next: '', days: 0, state: 'later' };
  const days = daysBetween(td, next), act = actFrom(v, next);
  const state = next < td ? 'expired' : (act <= td && !isCelebration(v)) || (isCelebration(v) && days <= 14) ? 'act' : days <= 60 ? 'soon' : 'later';
  return { next, days, act, state };
}

// One to-do per Vault item when it's time to act, for the Suggested panel (main.js turns these into
// to-dos with one tap). The key includes the date, so next year's birthday is suggested afresh.
export function vaultSuggestions({ today, vault, names }) {
  const td = ymd(today), out = [];
  for (const v of vault || []) {
    const next = nextDate(v, today); if (!next) continue;
    const c = catOf(v), act = actFrom(v, next);
    if (next < td && (everyOf(v) || daysBetween(next, td) > 60)) continue; // long gone
    if (daysBetween(td, act) > 14) continue; // not yet
    const name = vaultName(v, names), text = vaultTodo(v, names);
    const when = next < td ? (c.deadline ? 'was due ' : 'ran out ') : c.expires ? 'runs out ' : c.renews ? 'renews ' : c.deadline ? 'is due ' : isCelebration(v) ? 'is ' : 'is due ';
    out.push({
      key: 'vault:' + v.id + ':' + next, kind: 'todos', text, date: act > td ? (act > next ? next : act) : td, late: next < td, time: '',
      list: c.group === 'School' ? 'School' : isCelebration(v) ? 'Errands' : 'Home', who: v.who || [], trip: '',
      why: name, on: next, sn: name + ' ' + when, src: 'vault', vid: v.id,
    });
  }
  return out;
}
