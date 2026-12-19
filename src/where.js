// Where everyone is: at home, or away somewhere until a date.
//
// The assistant needs this to be any use to a family that is spread out (Dad in Melbourne for work, Mum
// and the children at Granny's in Poland, home in London). Each person is at home unless:
//   - someone set where they are by hand on the Family tab (or through Add anything): a place, and
//     optionally the days it's for. Kept in the shared home-settings record, field `where`, keyed by
//     member id: { name, place, lat, lon, cc, tz, from, until }. Old entries are tidied away on save.
//   - they're on a trip that day (after the day they leave, up to the day they're back), with the
//     trip's place worked out from its name, as for packing.
// A place set by hand wins over a trip, so a family can correct it.
//
// Nothing here uses the phone's location: places are only what the family typed or booked. The place
// names, with each person's local time, go to Claude with every AI read so it gives jobs to whoever is
// actually at home and gives times in the place each person is (api/ai/_where.js).

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const sayDay = (k) => { const d = parse(k); return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
const list = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);

// Looks a place up on Open-Meteo's free map search (the same one the weather uses), with its time zone.
// A country name ("Poland") finds the country, not a village of the same name somewhere else.
export async function findPlace(name) {
  const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=10&format=json&language=en&name=' + encodeURIComponent(name));
  if (!r.ok) throw new Error('Couldn’t look that place up just now.');
  const res = (await r.json()).results || [];
  const typed = String(name).trim().toLowerCase();
  const x = res.find((y) => /^PCL/.test(y.feature_code || '') && String(y.name).toLowerCase() === typed) || res[0];
  if (!x) return null;
  const country = /^PCL/.test(x.feature_code || '');
  return {
    name: x.name, lat: Math.round(x.latitude * 100) / 100, lon: Math.round(x.longitude * 100) / 100, cc: x.country_code || '', tz: x.timezone || '',
    place: country ? x.name : [x.name, x.admin1, x.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', '), country,
  };
}

// A hand-set place that covers day k (YYYY-MM-DD).
export function setOn(where, id, k) {
  const e = where && where[id];
  if (!e || !e.name) return null;
  if (e.from && k < e.from) return null;
  if (e.until && k > e.until) return null;
  return e;
}

// Where one person is on day k: { away, name, place, tz, lat, lon, until, src: 'set' | 'trip' | 'home', trip }.
// ctx: { home, where, trips, tripEnd, whoArr, members, tripPlace(t) }
export function whereOn(ctx, m, k) {
  const e = setOn(ctx.where, m.id, k);
  if (e) return { away: true, name: e.name, place: e.place || e.name, tz: e.tz || '', lat: e.lat, lon: e.lon, cc: e.cc || '', until: e.until || '', src: 'set' };
  const t = (ctx.trips || []).find((x) => x.date < k && k <= ctx.tripEnd(x) && (ctx.whoArr(x).length ? ctx.whoArr(x).includes(m.id) : true));
  if (t) {
    const p = ctx.tripPlace ? ctx.tripPlace(t) : null;
    return { away: true, name: p ? p.name : t.title, place: p ? p.place : t.title, tz: p?.tz || '', lat: p?.lat, lon: p?.lon, cc: p?.cc || '', until: ctx.tripEnd(t), src: 'trip', trip: t };
  }
  const h = ctx.home || null;
  return { away: false, name: h ? h.name : '', place: h ? h.place || h.name : '', tz: h?.tz || '', lat: h?.lat, lon: h?.lon, cc: h?.cc || '', until: '', src: 'home' };
}

// Who is away on day k.
export const awayOn = (ctx, k) => new Set(ctx.members.filter((m) => whereOn(ctx, m, k).away).map((m) => m.id));

// "Friday 23:54" in a time zone, or '' if the phone doesn't know it.
export function localTime(tz, now = new Date()) {
  if (!tz) return '';
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
    return p.weekday + ' ' + p.hour + ':' + p.minute;
  } catch (e) { return ''; }
}
export const phoneZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } };

// People in the same place until the same day share a row: [{ ms, w }].
export function groups(ctx, k) {
  const by = new Map();
  for (const m of ctx.members) {
    const w = whereOn(ctx, m, k), key = w.away ? w.place + '|' + w.until : 'home';
    if (!by.has(key)) by.set(key, { ms: [], w });
    by.get(key).ms.push(m);
  }
  return [...by.values()];
}

// Plain lines for Claude: home, where each person is now and until when, local times, and anyone who
// sets off or comes back in the next fortnight. `meId` is the person using the app, called "you".
export function aiLines(ctx, today, { meId = '', now = new Date(), ahead = 21 } = {}) {
  const out = [], h = ctx.home, names = (ms) => list(ms.map((m) => m.name + (m.id === meId ? ' (you)' : '')));
  const here = phoneZone();
  if (h && h.name) out.push('Home is ' + (h.place || h.name) + (h.tz ? ' (time there now: ' + localTime(h.tz, now) + ')' : '') + '.');
  else out.push('The family hasn\'t said where home is.');
  for (const g of groups(ctx, today)) {
    const w = g.w;
    if (!w.away) { out.push(names(g.ms) + ': at home' + (h && h.name ? ' in ' + h.name : '') + '.'); continue; }
    const lt = w.tz && w.tz !== h?.tz ? localTime(w.tz, now) : '';
    out.push(names(g.ms) + ': away in ' + w.place + (w.until ? ' until ' + sayDay(w.until) : '') + (w.src === 'trip' ? ' (the ' + w.trip.title + ' trip)' : '') + (lt ? ', where it is now ' + lt : '') + '.');
  }
  // Changes coming up: someone setting off, or coming home.
  const d0 = parse(today);
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  let prev = new Map(ctx.members.map((m) => [m.id, whereOn(ctx, m, today)]));
  for (let i = 1; i <= ahead; i++) {
    const k = ymd(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i)), moves = new Map();
    for (const m of ctx.members) {
      const w = whereOn(ctx, m, k), p = prev.get(m.id);
      if (w.away !== p.away || w.place !== p.place) {
        const what = w.away ? 'in ' + w.place + (w.until ? ' until ' + sayDay(w.until) : '') : 'back home';
        if (!moves.has(what)) moves.set(what, []);
        moves.get(what).push(m);
      }
      prev.set(m.id, w);
    }
    for (const [what, ms] of moves) out.push('From ' + sayDay(k) + ': ' + names(ms) + ' ' + what + '.');
  }
  if (here) out.push('The phone sending this is set to the ' + here + ' time zone' + (localTime(here, now) ? ' (' + localTime(here, now) + ')' : '') + '. Times in the diary are shown in that time.');
  return out.slice(0, 20);
}

// One person's line for the Family tab: "At home in London", "In Melbourne until Mon 5 Jan".
export function label(w, fmtShort) {
  if (!w.away) return w.name ? 'At home in ' + w.name : 'At home';
  return 'In ' + w.name + (w.until ? ' until ' + fmtShort(w.until) : '');
}

// Drop hand-set places that have ended.
export function tidy(where, today) {
  const out = {};
  for (const [id, e] of Object.entries(where || {})) if (e && e.name && !(e.until && e.until < today)) out[id] = e;
  return out;
}
