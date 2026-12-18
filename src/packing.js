// Packing suggestions for a trip, worked out on the device from plain rules (no AI, no cost):
//   - who is going (grown-ups and children, from the roles the family typed on the Family tab),
//   - how long for (number of nights sets how many clothes; long trips add laundry),
//   - where to, and the weather there on those dates,
//   - how they're getting there (flights from the bookings: passports, boarding passes, long-haul comfort),
//   - whether it's abroad (adapters, cards and cash, insurance).
// The weather comes from Open-Meteo (free): the destination's name is looked up once to find it on the map,
// then the forecast is used when the trip is within about two weeks, and last year's weather on the same
// dates when it's further off. Only the place name and its rough map position are sent.
import { isKid } from './home.js';

const DAY = 864e5;
const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const parse = (k) => { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/* ---------- where the trip is going ---------- */
// The trip's name is "Where to" (Melbourne, Christmas in Lisbon, Cornwall trip). Bookings help when it isn't.
const FILLER = /\b(trip|holiday|holidays|vacation|break|getaway|weekend|week|family|visit|visiting|christmas|easter|summer|winter|half[- ]term|half|term|xmas|new year|birthday|wedding|honeymoon|ski|skiing|the|our|a|to|in|at|for|and|with|from|\d{4})\b/gi;
export function placeGuesses(t) {
  const out = [];
  const title = String(t.title || '').replace(/[()·,:–—-]+/g, ' ').replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
  if (title) out.push(title);
  // "Flight QF2, London to Melbourne, …" or "Stay at …, …": the last "to X" in the bookings
  const tos = [...String(t.bookings || '').matchAll(/\bto ([A-Z][\w' .-]+?)(?:,|\n|$| ·| \()/g)].map((m) => m[1].trim());
  if (tos.length) out.push(tos[0]);
  if (title.includes(' ')) out.push(title.split(' ').pop());
  return [...new Set(out.filter((x) => x.length > 1))];
}
async function geocode(name) {
  const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&format=json&language=en&name=' + encodeURIComponent(name));
  if (!r.ok) throw new Error('geo ' + r.status);
  const x = ((await r.json()).results || [])[0];
  return x ? { name: x.name, lat: Math.round(x.latitude * 100) / 100, lon: Math.round(x.longitude * 100) / 100, cc: x.country_code || '', country: x.country || '', place: [x.name, x.admin1, x.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ') } : null;
}
export async function findPlace(t) {
  for (const g of placeGuesses(t)) { const p = await geocode(g); if (p) return p; }
  return null;
}

/* ---------- the weather on the trip's dates ---------- */
const DAILY = 'temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum';
async function daily(base, p, from, to, extra) {
  const q = 'latitude=' + p.lat + '&longitude=' + p.lon + '&timezone=auto&start_date=' + from + '&end_date=' + to + '&daily=' + DAILY + (extra || '');
  const r = await fetch(base + '?' + q);
  if (!r.ok) throw new Error('weather ' + r.status);
  return (await r.json()).daily || {};
}
// Short summary: { lo, hi, avgHi, wetDays, days, snow, uv, src: 'forecast' | 'last-year' }
export async function tripWeather(p, t) {
  const today = new Date(), td = ymd(today), lastFc = ymd(addDays(today, 15));
  const from = t.date < td ? td : t.date, end = t.until && t.until >= t.date ? t.until : t.date;
  let D, src;
  if (from <= lastFc) {
    D = await daily('https://api.open-meteo.com/v1/forecast', p, from, end < lastFc ? end : lastFc, ',uv_index_max'); src = 'forecast';
  } else {
    const y = (k) => { const d = parse(k); return ymd(new Date(d.getFullYear() - 1, d.getMonth(), d.getDate())); };
    D = await daily('https://archive-api.open-meteo.com/v1/archive', p, y(from), y(end)); src = 'last-year';
  }
  const hi = (D.temperature_2m_max || []).filter((v) => v != null), lo = (D.temperature_2m_min || []).filter((v) => v != null);
  if (!hi.length) return null;
  const rain = D.precipitation_sum || [], snow = D.snowfall_sum || [], uv = (D.uv_index_max || []).filter((v) => v != null);
  return {
    lo: Math.round(Math.min(...lo)), hi: Math.round(Math.max(...hi)), avgHi: Math.round(hi.reduce((a, b) => a + b, 0) / hi.length),
    wetDays: rain.filter((v) => v >= 1).length, days: hi.length, snow: snow.some((v) => v > 0.5), uv: uv.length ? Math.round(Math.max(...uv)) : null, src,
  };
}
export function weatherLine(w) {
  if (!w) return '';
  const rain = w.wetDays === 0 ? 'dry' : w.wetDays / w.days >= 0.4 ? 'often wet' : 'some rain';
  return w.lo + '° to ' + w.hi + '°, ' + rain + (w.snow ? ', snow' : '') + (w.uv != null && w.uv >= 6 ? ', strong sun' : '') + (w.src === 'last-year' ? ' (last year on these dates)' : '');
}

/* ---------- plugs, distance ---------- */
const PLUG = {};
const plugs = (g, list) => list.split(' ').forEach((c) => { PLUG[c] = g; });
plugs('G', 'GB IE MT CY HK SG MY AE QA BH KW OM IM JE GG GI');
plugs('I', 'AU NZ FJ PG CN AR');
plugs('A', 'US CA MX JP TW PH CO EC PE VE PA CR GT DO PR BS JM');
plugs('C', 'FR DE ES IT PT NL BE AT GR PL SE NO FI DK CZ HU HR SI SK RO BG LU EE LV LT IS TR');
const km = (a, b) => { const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };

/* ---------- the rules ---------- */
// Each suggestion: { key, text, who } where who is a member id, or '' for the shared list.
// key is stable (rule + person), so a dismissed or added suggestion is recognised later.
export function suggestPacking(t, ctx) {
  const { trav, place, home, wx } = ctx;
  const nights = Math.max(0, Math.round((parse(t.until && t.until >= t.date ? t.until : t.date) - parse(t.date)) / DAY));
  const clothes = Math.min(Math.max(nights + 1, 1), 7);
  const bk = String(t.bookings || '') + ' ' + (t.srcKeys || []).join(' ');
  const flying = /\bflight|\bfly|airport|airways|airlines/i.test(bk) || /\b(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{2,4}\b/.test(bk) || (t.srcKeys || []).some((k) => String(k).startsWith('flight'));
  const carHire = /car hire|car rental|rental car/i.test(bk);
  const abroad = !!(place && home && place.cc && home.cc && place.cc !== home.cc) || (!!place && !home && flying);
  const far = place && home ? km(place, home) : 0;
  const longHaul = flying && far > 4000;
  const hot = wx && wx.avgHi >= 24, warm = wx && wx.avgHi >= 19, cool = wx && wx.lo <= 14, cold = wx && wx.avgHi <= 9;
  const wet = wx && (wx.wetDays >= 2 || wx.wetDays / Math.max(wx.days, 1) >= 0.3);
  const sunny = (wx && wx.uv != null && wx.uv >= 6) || hot;
  const kids = trav.filter(isKid), grown = trav.filter((m) => !isKid(m));
  const little = (m) => /baby|toddler|infant/i.test(m.role || '');
  const out = [];
  const add = (key, text, who, why) => out.push({ key: key + ':' + (who || ''), text, who: who || '', why: why || '' });
  const shared = (key, text, why) => add(key, text, '', why);
  const each = (key, text, why, list) => (list || trav).forEach((m) => add(key, typeof text === 'function' ? text(m) : text, m.id, why));

  // Clothes for everyone, sized to the trip
  if (nights >= 1) {
    each('underwear', 'Underwear ×' + clothes, nights + 1 > 7 ? 'A week’s worth, then wash' : '');
    each('socks', 'Socks ×' + clothes);
    each('tops', (hot ? 'T-shirts ×' : 'Tops ×') + clothes);
    each('bottoms', hot ? 'Shorts ×' + Math.min(clothes, 4) : 'Trousers ×' + Math.min(Math.ceil(clothes / 2), 3));
    each('nightwear', 'Pyjamas');
  }
  each('shoes', hot ? 'Sandals' : 'Comfortable shoes');
  // Weather
  if (hot || warm) each('swim', 'Swimwear', wx && 'Highs around ' + wx.avgHi + '°');
  if (sunny) { each('sunhat', 'Sun hat', wx && wx.uv ? 'UV up to ' + wx.uv : 'Hot and sunny'); each('sunglasses', 'Sunglasses'); }
  if (cool && !cold) each('layer', 'Jumper or fleece', 'Down to ' + wx.lo + '° at night');
  if (cold) { each('coat', 'Warm coat', 'Highs around ' + wx.avgHi + '°'); each('hatgloves', 'Hat, gloves and scarf'); }
  if (wx && wx.snow) each('boots', 'Waterproof boots', 'Snow likely');
  if (wet) each('raincoat', 'Raincoat', wx.wetDays + ' wet ' + (wx.wetDays === 1 ? 'day' : 'days') + ' in the ' + (wx.src === 'forecast' ? 'forecast' : 'same week last year'));
  // Children
  kids.forEach((m) => {
    if (flying || nights >= 2) add('journey', 'Books or games for the journey', m.id);
    if (flying) add('headphones', 'Headphones', m.id);
    if (longHaul) add('spareclothes', 'Spare clothes in hand luggage', m.id, 'Long flight');
    if (little(m)) { add('comfort', 'Comfort toy or blanket', m.id); add('nappies', 'Nappies and wipes', m.id); }
  });
  // Grown-ups
  grown.forEach((m) => {
    add('charger', 'Phone and charger', m.id);
    if (longHaul) add('pillow', 'Neck pillow', m.id, 'Long flight');
  });
  // Shared
  shared('toiletries', 'Toothbrushes, toothpaste and toiletries');
  if (nights >= 2) shared('meds', 'Regular medicines and a small first aid kit');
  if (sunny) shared('sunscreen', 'Sunscreen', wx && wx.uv ? 'UV up to ' + wx.uv : '');
  if (hot && nights >= 4) shared('aftersun', 'After-sun');
  if (hot) shared('repellent', 'Insect repellent');
  if (wet && !cold) shared('umbrella', 'Compact umbrella');
  if (flying || abroad) shared('passports', abroad ? 'Passports' + (trav.length > 1 ? ' for all ' + trav.length : '') : 'Photo ID for the flight', abroad ? 'Going abroad' : '');
  if (flying) shared('boarding', 'Boarding passes and booking confirmations');
  if (abroad) {
    const a = PLUG[home.cc], b = PLUG[place.cc];
    if (!a || !b || a !== b) shared('adapter', b ? 'Travel adapters (type ' + b + ')' : 'Travel adapters', 'Different plugs in ' + (place.country || place.name));
    shared('money', 'Bank cards and some local cash');
    shared('insurance', 'Travel insurance details');
  }
  if (carHire) shared('licence', 'Driving licence', 'Car hire booked');
  if (longHaul) shared('snacks', 'Snacks and empty water bottles for the flight', 'Long flight');
  if (nights >= 8) shared('laundry', 'Travel wash or laundry bag', nights + ' nights');
  if (nights >= 1) shared('chargers', 'Spare chargers and a power bank');
  return out;
}

// Leave out what's already on the list (same person, same thing) and what someone dismissed.
const core = (s) => String(s || '').toLowerCase().replace(/×\s*\d+|\(.*?\)|\d+/g, ' ').replace(/[^a-z ]+/g, ' ').replace(/\b(and|or|a|an|the|some|for|all|of|spare|small|compact|regular)\b/g, ' ').trim().split(/\s+/).filter(Boolean);
const stem = (w) => w.replace(/(es|s)$/, '');
export function stillToAdd(sugs, packItems, dismissed) {
  const no = new Set(dismissed || []);
  const taken = new Set(packItems.map((x) => x.sug).filter(Boolean));
  return sugs.filter((s) => {
    if (no.has(s.key) || taken.has(s.key)) return false;
    const want = core(s.text).map(stem);
    if (!want.length) return true;
    return !packItems.some((x) => {
      const w = (x.who || [])[0] || '';
      if (w !== s.who) return false;
      const have = new Set(core(x.text).map(stem));
      return want.slice(0, 2).every((v) => have.has(v)); // the main thing is already there for this person
    });
  });
}

// The home town as a place with a country code (older saved towns don't have one).
export async function homePlace(town) {
  if (!town || !town.lat) return null;
  if (town.cc) return town;
  const key = 'fh-homecc:' + town.lat + ',' + town.lon;
  try { const c = localStorage.getItem(key); if (c) return { ...town, cc: c }; } catch (e) {}
  const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=10&format=json&language=en&name=' + encodeURIComponent(town.name));
  if (!r.ok) return null;
  const list = (await r.json()).results || [];
  const x = list.find((y) => Math.abs(y.latitude - town.lat) < 0.3 && Math.abs(y.longitude - town.lon) < 0.3) || list.find((y) => String(town.place || '').endsWith(y.country || '§'));
  if (!x || !x.country_code) return null;
  try { localStorage.setItem(key, x.country_code); } catch (e) {}
  return { ...town, cc: x.country_code };
}
