// Home: a proactive summary of the family's day and what's coming, instead of another calendar.
// Ordered by what needs someone to act: briefing, weather and what to wear, today, needs you,
// the next 7 days, the next trip, and things worth thinking about further ahead.
//
// Everything here is worked out on the phone from data the app already has, with simple rules that
// work for any family (no names or country-specific dates built in). Two things come from outside:
//   - the weather, from Open-Meteo (free, no sign-up). Only the home town's map position is sent.
//   - the briefing's wording, from Claude (api/ai/brief.js): one AI read per grown-up per day. Without
//     it, or once the month's AI reads are used up, a plain sentence built here is shown instead.
// Anything dismissed is remembered in the shared suggestions record, so it never comes back.

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mins = (t) => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
export const list = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);

/* ---------- who's a child ---------- */
// Roles are free text the family types. Anything that reads like a child counts as one; everyone else
// is a grown-up who could do a pick-up.
export const isKid = (m) => /daughter|son\b|child|kid|boy|girl|baby|toddler|teen/i.test(m?.role || '');

/* ---------- weather (Open-Meteo) ---------- */
const WX_TTL = 3600000;
export async function findTown(name) {
  const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=5&format=json&language=en&name=' + encodeURIComponent(name));
  if (!r.ok) throw new Error('Couldn’t look that town up just now.');
  const j = await r.json();
  return (j.results || []).map((x) => ({ name: x.name, lat: Math.round(x.latitude * 100) / 100, lon: Math.round(x.longitude * 100) / 100, place: [x.name, x.admin1, x.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', '), cc: x.country_code || '', tz: x.timezone || '' }));
}
// Rounded to about a kilometre, so the forecast is for the area, not the house.
export async function loadWeather(town) {
  const key = 'fh-wx:' + town.lat + ',' + town.lon;
  try { const c = JSON.parse(localStorage.getItem(key) || 'null'); if (c && Date.now() - c.at < WX_TTL && c.day === ymd(new Date())) return c; } catch (e) {}
  const q = 'latitude=' + town.lat + '&longitude=' + town.lon + '&timezone=auto&forecast_days=2' +
    '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m' +
    '&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,uv_index' +
    '&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max';
  const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
  if (!r.ok) throw new Error('weather ' + r.status);
  const j = await r.json();
  const out = { at: Date.now(), day: ymd(new Date()), off: typeof j.utc_offset_seconds === 'number' ? j.utc_offset_seconds : null, current: j.current || {}, hourly: j.hourly || {}, daily: j.daily || {} };
  try { localStorage.setItem(key, JSON.stringify(out)); } catch (e) {}
  return out;
}
// The day and hour where the forecast is (it may be another time zone from the phone's).
function nowAt(wx, plusDays = 0) {
  if (wx && typeof wx.off === 'number') { const d = new Date(Date.now() + wx.off * 1000 + plusDays * 864e5); return { day: d.toISOString().slice(0, 10), h: d.getUTCHours(), date: parse(d.toISOString().slice(0, 10)) }; }
  const d = addDays(new Date(new Date().setHours(0, 0, 0, 0)), plusDays); return { day: ymd(d), h: new Date().getHours(), date: d };
}
// Today's hours as plain objects: { h, t, feel, rain, code, wind, uv }.
function hoursOn(wx, day) {
  const H = wx.hourly || {}, out = [];
  (H.time || []).forEach((t, i) => { if (String(t).slice(0, 10) === day) out.push({ h: +String(t).slice(11, 13), t: H.temperature_2m?.[i], feel: H.apparent_temperature?.[i], rain: H.precipitation_probability?.[i] ?? 0, code: H.weather_code?.[i] ?? 0, wind: H.wind_speed_10m?.[i] ?? 0, uv: H.uv_index?.[i] ?? 0 }); });
  return out;
}
const WMO = [[0, 'Clear', 'sun'], [1, 'Mostly clear', 'sun'], [2, 'Partly cloudy', 'cloud'], [3, 'Cloudy', 'cloud'], [45, 'Fog', 'cloud'], [48, 'Fog', 'cloud'], [51, 'Drizzle', 'rain'], [53, 'Drizzle', 'rain'], [55, 'Drizzle', 'rain'], [56, 'Freezing drizzle', 'rain'], [57, 'Freezing drizzle', 'rain'], [61, 'Light rain', 'rain'], [63, 'Rain', 'rain'], [65, 'Heavy rain', 'rain'], [66, 'Freezing rain', 'rain'], [67, 'Freezing rain', 'rain'], [71, 'Light snow', 'snow'], [73, 'Snow', 'snow'], [75, 'Heavy snow', 'snow'], [77, 'Snow', 'snow'], [80, 'Showers', 'rain'], [81, 'Showers', 'rain'], [82, 'Heavy showers', 'rain'], [85, 'Snow showers', 'snow'], [86, 'Snow showers', 'snow'], [95, 'Thunderstorms', 'rain'], [96, 'Thunderstorms', 'rain'], [99, 'Thunderstorms', 'rain']];
const wmo = (c) => WMO.find(([n]) => n === c) || WMO.filter(([n]) => n <= c).pop() || WMO[0];
export const useF = () => /^en-(US|LR)|^(my|en-MM)/.test(navigator.language || '');
const deg = (c) => (c == null ? '' : Math.round(useF() ? c * 9 / 5 + 32 : c) + '°');

// The day in a line or two: now, high and low, and when rain is likely.
export function weatherSummary(wx, fmtT) {
  const { day, h: nowH } = nowAt(wx), hrs = hoursOn(wx, day);
  const cur = wx.current || {}, d = wx.daily || {};
  const [, label, icon] = wmo(cur.weather_code ?? hrs.find((x) => x.h === nowH)?.code ?? 0);
  const ahead = hrs.filter((x) => x.h >= nowH && x.h <= 21);
  const wet = ahead.find((x) => x.rain >= 50);
  const dryAgain = wet && ahead.find((x) => x.h > wet.h && x.rain < 30);
  let rain = '';
  if (wet) rain = wet.h <= nowH ? (dryAgain ? 'Rain until about ' + fmtT(pad(dryAgain.h) + ':00') : 'Rain on and off all day') : 'Rain likely from ' + fmtT(pad(wet.h) + ':00');
  else if (ahead.length && ahead.every((x) => x.rain < 20)) rain = 'Dry';
  return { now: deg(cur.temperature_2m), feel: deg(cur.apparent_temperature), label, icon, high: deg(d.temperature_2m_max?.[0]), low: deg(d.temperature_2m_min?.[0]), rain };
}

// What each person should wear, from the hours they're likely to be out and what they're doing.
const SPORT = /football|soccer|rugby|netball|hockey|cricket|athletics|cross[- ]?country|training|match|tennis|forest school|park run|parkrun|cycling|scouts|brownies|cubs|guides|beavers/i;
function tipFor(m, hrs, evs, kid, schoolDay) {
  let from = 8, to = 18;
  const timed = evs.filter((e) => e.time);
  if (timed.length) { from = Math.min(...timed.map((e) => Math.floor(mins(e.time) / 60))); to = Math.max(...timed.map((e) => Math.ceil((mins(e.end) || mins(e.time) + 60) / 60))); }
  if (kid && schoolDay) { from = Math.min(from, 8); to = Math.max(to, 16); }
  let out = hrs.filter((x) => x.h >= from && x.h <= to);
  if (!out.length) out = hrs; // their plans are over: go by the rest of the day
  if (!out.length) return '';
  const feel = Math.min(...out.map((x) => x.feel ?? x.t)), hot = Math.max(...out.map((x) => x.t ?? x.feel)), rain = Math.max(...out.map((x) => x.rain)), wind = Math.max(...out.map((x) => x.wind)), uv = Math.max(...out.map((x) => x.uv));
  const snow = out.some((x) => wmo(x.code)[2] === 'snow');
  const bits = [];
  if (feel <= 2) bits.push(kid ? 'big coat, hat and gloves' : 'big coat and gloves');
  else if (feel <= 8) bits.push(kid ? 'warm coat and a hat' : 'warm coat');
  else if (feel <= 13) bits.push('a jumper or light jacket');
  else if (hot >= 24) bits.push('light, cool clothes');
  if (snow) bits.push(kid ? 'wellies' : 'boots with grip');
  else if (rain >= 60) bits.push(kid ? 'a waterproof' : 'an umbrella');
  else if (rain >= 35) bits.push(kid ? 'a waterproof just in case' : 'an umbrella just in case');
  if (wind >= 40 && !bits.length) bits.push('something windproof');
  if (uv >= 5 && hot >= 18) bits.push('sun cream and a hat');
  const sport = evs.find((e) => SPORT.test(e.title || ''));
  if (sport) {
    const name = String(sport.title).replace(/\s*\(.*\)$/, '').slice(0, 30);
    if (feel <= 8) bits.push('an extra layer and gloves for ' + name);
    else if (hot >= 22) bits.push('a water bottle for ' + name);
    if (rain >= 50) bits.push('spare socks for afterwards');
  }
  return bits.length ? cap(bits[0]) + (bits.length > 1 ? ', ' + list(bits.slice(1)) : '') + '.' : '';
}
// In the evening it looks at tomorrow instead, so it's ready for the morning rush.
export const wearDay = (wx) => ((wx ? nowAt(wx).h : new Date().getHours()) >= 18 ? 1 : 0);
// only: a set of member ids to give tips for (people away, with the weather where they are). Without it,
// everyone at home.
export function wearTips(wx, ctx, only) {
  const off = wearDay(wx), { day, date: d } = nowAt(wx, off), hrs = hoursOn(wx, day), nowH = nowAt(wx).h;
  const later = off ? hrs.filter((x) => x.h >= 7 && x.h <= 19) : hrs.filter((x) => x.h >= Math.min(nowH, 17));
  if (!later.length) return [];
  const schoolDay = d.getDay() > 0 && d.getDay() < 6 && !ctx.breakOn(d) && ctx.hasTerms;
  const evs = ctx.eventsOn(d);
  const away = ctx.awayOn ? ctx.awayOn(day) : new Set(); // nobody needs a coat tip for home while they're in Poland
  const rows = ctx.members.filter((m) => (only ? only.has(m.id) : !away.has(m.id))).map((m) => {
    const mine = evs.filter((e) => ctx.whoArr(e).includes(m.id) && !e.type);
    return { m, text: tipFor(m, later, mine, isKid(m), schoolDay) };
  }).filter((r) => r.text);
  // People with the same advice share a line.
  const by = new Map();
  for (const r of rows) { if (!by.has(r.text)) by.set(r.text, []); by.get(r.text).push(r.m); }
  return [...by].map(([text, ms]) => ({ ms, text }));
}

/* ---------- clashes: a child's plan while every grown-up is busy ---------- */
export function findClashes(ctx, days = 7) {
  const grown = ctx.members.filter((m) => !isKid(m)), kids = new Set(ctx.members.filter(isKid).map((m) => m.id));
  if (!grown.length || !kids.size) return [];
  const out = [], now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let i = 0; i <= days; i++) {
    const d = addDays(d0, i), k = ymd(d), evs = ctx.eventsOn(d).filter((e) => e.time && !e.type);
    for (const e of evs) {
      const who = ctx.whoArr(e);
      if (!who.length || !who.every((id) => kids.has(id)) || e.repeat === 'schoolday') continue;
      const st = mins(e.time); if (i === 0 && st < now.getHours() * 60 + now.getMinutes()) continue;
      const busy = grown.map((g) => {
        const b = evs.find((x) => x !== e && ctx.whoArr(x).includes(g.id) && (() => { const a = mins(x.time), z = mins(x.end) || a + 60; return a < st + 30 && z > st - 30; })());
        return b ? { g, b } : null;
      });
      if (busy.every(Boolean)) out.push({ key: 'home:clash:' + (e.id || e.gid) + ':' + k, e, date: k, busy, kidNames: who.map((id) => ctx.mem(id)?.name).filter(Boolean) });
    }
  }
  return out.filter((c) => !ctx.done.has(c.key));
}

/* ---------- childcare gaps: days without school when every grown-up is out (REV-70) ----------
   On a day the children aren't at school (a weekend, a holiday or an INSET day), the times when every
   grown-up at home has something on are the times nobody is with the children. Anything that reads as
   childcare (grandparents, a holiday club, a childminder…) covers it. */
const CARE = /grand(ma|pa|mother|father|parents?|ad)|granny|\bnan(a|na)?\b|\bgran\b|grampa|childmind|nanny|babysit|holiday club|\bcamp\b|play ?date|sleepover|nursery|childcare|au pair|club\b/i;
const fmtHM = (m) => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
export function findCareGaps(ctx, days = 14) {
  const grown = ctx.members.filter((m) => !isKid(m)), kids = ctx.members.filter(isKid);
  if (!grown.length || !kids.length) return [];
  const out = [], n = new Date(), d0 = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  for (let i = 0; i <= days; i++) {
    const d = addDays(d0, i), k = ymd(d), wd = d.getDay();
    const noSchool = wd === 0 || wd === 6 || (ctx.hasTerms && ctx.breakOn(d));
    if (!noSchool) continue;
    const away = ctx.awayOn ? ctx.awayOn(k) : new Set(), home = kids.filter((m) => !away.has(m.id));
    if (!home.length) continue;
    const evs = ctx.eventsOn(d).filter((e) => !e.type || e.type === 'vault');
    // Who's around to look after them: grown-ups who aren't away. If they're all away, it's someone else's job.
    const carers = grown.filter((g) => !away.has(g.id)); if (!carers.length) continue;
    const busy = (g) => evs.filter((e) => e.time && ctx.whoArr(e).includes(g.id) && !ctx.whoArr(e).some((id) => home.some((m) => m.id === id))).map((e) => [mins(e.time), mins(e.end) || mins(e.time) + 60]);
    // Times every carer is busy, from 8 am to 8 pm.
    let gap = [[8 * 60, 20 * 60]];
    for (const g of carers) {
      const b = busy(g), next = [];
      for (const [a, z] of gap) for (const [x, y] of b) { const s = Math.max(a, x), e = Math.min(z, y); if (e - s >= 30) next.push([s, e]); }
      gap = next;
    }
    if (!gap.length) continue;
    const s = Math.min(...gap.map((x) => x[0])), e = Math.max(...gap.map((x) => x[1]));
    const covered = evs.some((x) => CARE.test(x.title || '') && (!x.time || (mins(x.time) < e && (mins(x.end) || mins(x.time) + 60) > s)));
    if (covered) continue;
    if (i === 0 && e <= n.getHours() * 60 + n.getMinutes()) continue;
    // A grandparent or childminder on a day nearby is the obvious person to ask.
    let near = null;
    for (let j = -3; j <= 3 && !near; j++) { if (!j) continue; const x = ctx.eventsOn(addDays(d, j)).find((y) => CARE.test(y.title || '') && /grand|granny|\bnan|gran\b|childmind|nanny/i.test(y.title || '')); if (x) near = { e: x, d: ymd(addDays(d, j)) }; }
    out.push({ key: 'home:care:' + k + ':' + fmtHM(s), date: k, from: fmtHM(s), to: fmtHM(e), kids: home, why: carers.map((g) => ({ g, e: evs.find((x) => x.time && ctx.whoArr(x).includes(g.id) && mins(x.time) < e && (mins(x.end) || mins(x.time) + 60) > s) })), holiday: wd > 0 && wd < 6, near });
  }
  return out.filter((c) => !ctx.done.has(c.key));
}

/* ---------- who takes them: a child's one-off plan with no grown-up on it (REV-70) ---------- */
export function findLifts(ctx, days = 7) {
  const grown = ctx.members.filter((m) => !isKid(m)), kids = new Set(ctx.members.filter(isKid).map((m) => m.id));
  if (!grown.length || !kids.size) return [];
  const out = [], n = new Date(), d0 = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  for (let i = 0; i <= days; i++) {
    const d = addDays(d0, i), k = ymd(d), evs = ctx.eventsOn(d).filter((e) => !e.type && e.time);
    const away = ctx.awayOn ? ctx.awayOn(k) : new Set();
    for (const e of evs) {
      const who = ctx.whoArr(e);
      if (!who.length || !who.every((id) => kids.has(id)) || (e.repeat && e.repeat !== 'none') || e.src === 'g') continue;
      // In school hours on a school day they're at school, so it's a school event, not a lift.
      if (d.getDay() > 0 && d.getDay() < 6 && ctx.hasTerms && !ctx.breakOn(d) && mins(e.time) >= 8 * 60 && mins(e.time) < 15 * 60 + 30) continue;
      if (i === 0 && mins(e.time) < n.getHours() * 60 + n.getMinutes()) continue;
      const st = mins(e.time), z = mins(e.end) || st + 60;
      const free = grown.filter((g) => !away.has(g.id) && !evs.some((x) => x !== e && ctx.whoArr(x).includes(g.id) && mins(x.time) < z + 30 && (mins(x.end) || mins(x.time) + 60) > st - 30));
      if (!free.length) continue; // nobody free is a clash, which findClashes already raises
      out.push({ key: 'home:lift:' + e.id + ':' + k, e, date: k, kids: who.map(ctx.mem).filter(Boolean), free });
    }
  }
  return out.filter((c) => !ctx.done.has(c.key));
}

/* ---------- school holidays with nothing planned: a plan, not just a question ---------- */
// A break in the next 10 weeks with 2 or more weekdays where the children are home and nothing is in the
// diary for them. Holiday clubs and time off go early, so it's raised well ahead with a suggested split:
// family who had them before first, then a couple of days off each for the grown-ups who are home, and a
// holiday club for the rest.
const FAMILY = /grand(ma|pa|mother|father|parents?|ad)|granny|\bnan(a|na)?\b|\bgran\b|grampa|auntie|\baunt\b|uncle|childmind|nanny/i;
export function findHolidayPlans(ctx, days = 70) {
  const kids = ctx.members.filter(isKid), grown = ctx.members.filter((m) => !isKid(m));
  if (!kids.length || !ctx.hasTerms) return [];
  const out = [], n = new Date(), d0 = new Date(n.getFullYear(), n.getMonth(), n.getDate()), td = ymd(d0), end = ymd(addDays(d0, days));
  const kidIds = new Set(kids.map((m) => m.id));
  for (const b of ctx.breaks()) {
    if (b.end < ymd(addDays(d0, 3)) || b.start > end) continue;
    const empty = [], away = {};
    for (let d = parse(b.start > td ? b.start : ymd(addDays(d0, 1))); ymd(d) <= b.end; d = addDays(d, 1)) {
      const k = ymd(d);
      if (d.getDay() === 0 || d.getDay() === 6 || ctx.tripOn(k)) continue;
      const aw = ctx.awayOn ? ctx.awayOn(k) : new Set();
      if (kids.every((m) => aw.has(m.id))) continue; // the children are away (with family, on a trip)
      const evs = ctx.eventsOn(d).filter((e) => !e.type && e.repeat !== 'schoolday' && e.repeat !== 'termweekly');
      if (evs.some((e) => { const w = ctx.whoArr(e); return !w.length || w.some((id) => kidIds.has(id)) || FAMILY.test(e.title || ''); })) continue;
      empty.push(k); away[k] = aw;
    }
    if (empty.length < 2) continue;
    // Family who looked after them in the last year, newest first.
    let family = null;
    for (let i = 1; i <= 365 && !family; i++) { const d = addDays(d0, -i), e = ctx.eventsOn(d).find((x) => !x.type && FAMILY.test(x.title || '')); if (e) family = { e, d: ymd(d) }; }
    // Grown-ups at home on those days, and how many days off each could cover (2 each at most).
    const plan = [], left = [...empty];
    if (family) plan.push({ who: 'family', days: left.splice(0, Math.min(2, left.length - 1)) });
    for (const g of grown) {
      if (!left.length) break;
      const mine = left.filter((k) => !away[k].has(g.id)).slice(0, 2);
      if (!mine.length) continue;
      plan.push({ who: g, days: mine }); mine.forEach((k) => left.splice(left.indexOf(k), 1));
    }
    if (left.length) plan.push({ who: 'club', days: left });
    const awayGrown = grown.filter((g) => empty.some((k) => away[k].has(g.id)));
    const decide = ymd(addDays(parse(empty[0]), -42));
    out.push({ key: 'home:hol:' + b.start + ':' + empty.length, b, date: empty[0], empty, kids: kids.filter((m) => empty.some((k) => !away[k].has(m.id))), family, plan, awayGrown, decide: decide > td ? decide : td });
  }
  return out.filter((x) => !ctx.done.has(x.key));
}

/* ---------- passport rules by country ---------- */
// Schengen area: the passport must run out at least 3 months after the day you leave
// (https://www.gov.uk/foreign-travel-advice/poland/entry-requirements). Other countries vary, so they get
// the general check instead. Country codes are from the map search (packing.js findPlace).
const SCHENGEN = new Set('AT BE BG CH CZ DE DK EE ES FI FR GR HR HU IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(' '));
const addMonths = (k, n) => { const d = parse(k); const x = new Date(d.getFullYear(), d.getMonth() + n, d.getDate()); return ymd(x); };
export function passportRule(place, leave) {
  if (!place?.cc || !SCHENGEN.has(place.cc.toUpperCase())) return null;
  return { country: place.country || place.name, need: addMonths(leave, 3), text: 'it to last 3 months after you leave' };
}

/* ---------- further ahead ---------- */
export function lookAhead(ctx) {
  const out = [], n = new Date(), d0 = new Date(n.getFullYear(), n.getMonth(), n.getDate()), td = ymd(d0), end = ymd(addDays(d0, 60));
  const kids = new Set(ctx.members.filter(isKid).map((m) => m.id));
  // School-holiday weekdays with nothing planned are raised by findHolidayPlans (Needs you), not here.
  // Dinners, once the family plans meals in the app.
  if (ctx.usesMeals) {
    const free = [...Array(7)].map((_, i) => addDays(d0, i + 1)).filter((d) => !ctx.mealName(ctx.mealOn(d)) && !ctx.tripOn(ymd(d)));
    if (free.length >= 3) out.push({ key: 'home:meals:' + ymd(free[0]), when: 'Next 7 days', sort: ymd(free[0]), title: free.length + ' dinners not planned yet', sub: 'Plan them from your recipes and the shopping goes on the Groceries list.', href: '#meals' });
  }
  // Vault dates that aren't due for action yet, and whether they land during a trip.
  for (const { v, st } of ctx.vaultAhead()) {
    if (st.state === 'act' || st.state === 'expired' || st.days < 4 || st.days > 60) continue;
    const t = ctx.tripOn(st.next);
    out.push({ key: 'home:v:' + v.id + ':' + st.next, away: t && !ctx.isCelebration(v) ? t.date : '', todo: t && !ctx.isCelebration(v) ? ctx.vName(v) + ' before the ' + t.title + ' trip' : '', when: ctx.fmtShort(st.next), sort: st.next, title: ctx.vName(v) + (ctx.isCelebration(v) ? '' : t ? ' while you’re away' : ''), sub: ctx.vDetail(v, st) + (t && !ctx.isCelebration(v) ? '. That’s during the ' + t.title + ' trip.' : ''), href: ctx.isCelebration(v) ? '#family' : '#house' });
  }
  // Passports for trips abroad (REV-70). Where the rule for the country is known, it's checked exactly:
  // the Schengen countries want 3 months left after the day you leave. Elsewhere, anything under 6 months
  // after the trip is flagged to check. A UK break gets nothing (tripAbroad is null when it can't tell).
  for (const t of ctx.trips().filter((x) => ctx.tripEnd(x) >= td && (!ctx.tripAbroad || ctx.tripAbroad(x) === true))) {
    const who = ctx.whoArr(t), pl = ctx.tripPlace ? ctx.tripPlace(t).place : null, rule = passportRule(pl, ctx.tripEnd(t));
    for (const { v, st } of ctx.vaultAhead(true)) {
      if (v.cat !== 'passport' || !st.next) continue;
      if (who.length && ctx.whoArr(v).length && !ctx.whoArr(v).some((id) => who.includes(id))) continue;
      const base = { key: 'home:pp:' + v.id + ':' + t.id, vid: v.id, when: ctx.fmtShort(t.date), sort: t.date, href: '#house' };
      if (st.next < t.date) out.push({ ...base, bad: true, title: ctx.vName(v) + ' runs out before the ' + t.title + ' trip', sub: 'It runs out ' + ctx.fmtShort(st.next) + '. Renew it now: allow 3 weeks, or about a week with Fast Track.', todo: 'Renew ' + ctx.vName(v) });
      else if (rule && st.next < rule.need) out.push({ ...base, bad: true, title: ctx.vName(v) + ' won’t be valid for ' + rule.country, sub: 'It runs out ' + ctx.fmtShort(st.next) + '. ' + rule.country + ' needs ' + rule.text + ' (' + ctx.fmtShort(ctx.tripEnd(t)) + '), so until at least ' + ctx.fmtShort(rule.need) + '. Renew it now: allow 3 weeks, or about a week with Fast Track.', todo: 'Renew ' + ctx.vName(v) });
      else if (!rule && st.next < ymd(addDays(parse(ctx.tripEnd(t)), 183)))
        out.push({ ...base, title: 'Check ' + ctx.vName(v) + ' for ' + t.title, sub: 'It runs out ' + ctx.fmtShort(st.next) + '. Many countries want 6 months left on a passport, so check ' + (pl?.country || 'the country') + '’s rules.' });
    }
  }
  return out.filter((x) => !ctx.done.has(x.key)).sort((a, b) => a.sort.localeCompare(b.sort)).slice(0, 6);
}

/* ---------- the briefing ---------- */
// A plain version, always available, built from the same facts Claude gets.
export function plainBrief(f) {
  const s = [];
  if (f.eve && f.tomorrow && !f.family.length) {
    const t = f.tomorrow.evs;
    s.push(t.length ? 'Tomorrow: ' + list(t.slice(0, 3).map((e) => e.title + (e.time ? ' at ' + e.time : ''))) + (t.length > 3 ? ' and ' + (t.length - 3) + ' more' : '') + '.' : 'Nothing in the diary tomorrow.');
    if (f.tomorrow.dayType) s.push(f.tomorrow.dayType);
    if (f.needs) s.push(f.needs === 1 ? 'One thing needs you.' : f.needs + ' things need you.');
    if (f.trip) s.push(f.trip + '.');
    return s.join(' ');
  }
  if (f.dayType) s.push(f.dayType);
  const n = f.mine.length, fam = f.family.length;
  if (n) s.push((f.me ? 'You have ' : 'There ' + (n === 1 ? 'is ' : 'are ')) + n + (n === 1 ? ' thing' : ' things') + (f.started ? ' still' : '') + ' on today' + (f.mine[0].time ? ', ' + (n === 1 ? 'at ' : 'starting at ') + f.mine[0].time : '') + '.');
  else if (fam) s.push((f.me ? 'Nothing more for you today' : 'Nothing more today') + ', and ' + fam + (fam === 1 ? ' thing' : ' things') + ' left for the family.');
  else s.push(f.started ? 'Nothing else in the diary today.' : 'A clear day in the diary.');
  if (f.needs) s.push(f.needs === 1 ? 'One thing needs you this week.' : f.needs + ' things need you this week.');
  if (f.trip) s.push(f.trip + '.');
  return s.join(' ');
}
