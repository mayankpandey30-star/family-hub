// Plain-English dates for Claude. Claude has no clock and is weaker at weekday sums than at reading, so
// every AI read gets today written out the way a person would say it, with a small calendar of the
// days around it. Then "Saturday", "next Tuesday" or "a week on Friday" become look-ups, not maths.
// All dates are calendar days (YYYY-MM-DD) in the family's own time, as the phone sent them.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const at = (iso) => new Date(iso + 'T00:00:00Z'); // UTC midnight, so the server's own time zone never shifts the day
const iso = (d) => d.toISOString().slice(0, 10);
const add = (d, n) => new Date(d.getTime() + n * 864e5);

// "Thursday 17 December 2026"
export function sayDate(s, { year = true } = {}) {
  if (!isDate(s)) return '';
  const d = at(s);
  return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + (year ? ' ' + d.getUTCFullYear() : '');
}
// "2026-12-17 (Thursday)": for dates inside data, such as when an email was sent.
export const dateWithDay = (s) => (isDate(s) ? s + ' (' + DAYS[at(s).getUTCDay()] + ')' : '');

// Today, given by the phone if it sent a good one, otherwise the server's UTC day.
export const todayFrom = (s) => (isDate(s) ? s : iso(new Date()));

// A short calendar: today, tomorrow, this week, next week and the week after (weeks run Monday to Sunday,
// as in the UK), each day with its date, plus how to read "this Friday" and "next Friday".
export function calendarText(today) {
  const t = at(todayFrom(today)), back = (t.getUTCDay() + 6) % 7, mon = add(t, -back);
  const week = (start) => Array.from({ length: 7 }, (_, i) => { const d = add(start, i); return DAYS[d.getUTCDay()].slice(0, 3) + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3) + ' = ' + iso(d); }).join(', ');
  return 'Today is ' + sayDate(iso(t)) + ' (' + iso(t) + '). Tomorrow is ' + sayDate(iso(add(t, 1)), { year: false }) + '.\n' +
    'This week: ' + week(mon) + '.\n' +
    'Next week: ' + week(add(mon, 7)) + '.\n' +
    'The week after: ' + week(add(mon, 14)) + '.\n' +
    'Read days from this calendar rather than working them out. A day name on its own ("on Saturday", "this Saturday") means the next one after today. ' +
    '"Next Saturday" usually means the one in next week, though some people mean the coming one. A date with no year is the next one on or after today, unless the text says otherwise.';
}
