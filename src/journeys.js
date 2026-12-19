// Getting to the airport: for every flight that leaves from near home, the app works out when to be at
// the airport, roughly how long the trip there takes, and so when to leave. Weeks ahead it asks how
// everyone is getting there (drive and park, a lift, a taxi, the train), and one tap puts the journey in
// the diary, so the briefing on the day can say "leave by 4:45".
//
// Everything is worked out on the phone from data the app already has: flights found in booking emails
// (the trip finder), flights in the diary, the trips, and the home town on the Family tab. No AI, no cost.
// Travel times are a rough guide from the straight-line distance; the Google Maps links give the real
// route with live traffic and public transport. Those links don't send the home address: Google Maps
// starts from wherever the phone is.

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export const PLAN_AHEAD = 42;  // days ahead a flight first shows up as worth planning
export const NEEDS_YOU = 21;   // days ahead it becomes a card in Needs you

/* ---------- airports ---------- */
// The airports families fly from most, with where they are. Others are still found by name or code;
// they just get no travel-time estimate.
const AIRPORTS = {
  LHR: ['Heathrow', 51.47, -0.454, /heathrow/], LGW: ['Gatwick', 51.153, -0.182, /gatwick/], STN: ['Stansted', 51.885, 0.235, /stansted/],
  LTN: ['Luton', 51.875, -0.368, /luton/], LCY: ['London City Airport', 51.505, 0.055, /london city/], SEN: ['Southend Airport', 51.571, 0.696, /southend/],
  MAN: ['Manchester Airport', 53.354, -2.275, /manchester/], BHX: ['Birmingham Airport', 52.454, -1.748, /birmingham/], BRS: ['Bristol Airport', 51.383, -2.719, /bristol/],
  EDI: ['Edinburgh Airport', 55.95, -3.373, /edinburgh/], GLA: ['Glasgow Airport', 55.872, -4.433, /glasgow(?! prestwick)/], NCL: ['Newcastle Airport', 55.037, -1.692, /newcastle/],
  LPL: ['Liverpool Airport', 53.334, -2.85, /liverpool/], EMA: ['East Midlands Airport', 52.831, -1.328, /east midlands/], LBA: ['Leeds Bradford Airport', 53.866, -1.661, /leeds/],
  BFS: ['Belfast International', 54.657, -6.216, /belfast international/], BHD: ['Belfast City Airport', 54.618, -5.872, /belfast city|george best/], ABZ: ['Aberdeen Airport', 57.202, -2.198, /aberdeen/],
  SOU: ['Southampton Airport', 50.95, -1.357, /southampton/], EXT: ['Exeter Airport', 50.734, -3.414, /exeter/], CWL: ['Cardiff Airport', 51.397, -3.343, /cardiff/],
  BOH: ['Bournemouth Airport', 50.78, -1.843, /bournemouth/], NWI: ['Norwich Airport', 52.676, 1.283, /norwich/], DUB: ['Dublin Airport', 53.421, -6.27, /dublin/], ORK: ['Cork Airport', 51.841, -8.491, /cork/],
};
// A city with one main airport stands for that airport.
const CITY_AIRPORT = { manchester: 'MAN', birmingham: 'BHX', bristol: 'BRS', edinburgh: 'EDI', glasgow: 'GLA', newcastle: 'NCL', liverpool: 'LPL', aberdeen: 'ABZ', southampton: 'SOU', exeter: 'EXT', cardiff: 'CWL', bournemouth: 'BOH', norwich: 'NWI', dublin: 'DUB', cork: 'ORK' };
const ap = (code) => { const a = AIRPORTS[code]; return a ? { code, name: a[0], lat: a[1], lon: a[2] } : null; };

// Which airport a flight leaves from, from whatever text there is ("London Gatwick to Dubai", "LGW", a
// calendar event's place). The first airport mentioned is the one it leaves from.
export function airportOf(text, fromCity) {
  const t = String(text || '');
  const hits = [];
  for (const m of t.matchAll(/\b([A-Z]{3})\b/g)) if (AIRPORTS[m[1]]) hits.push([m.index, m[1]]);
  for (const [code, a] of Object.entries(AIRPORTS)) { const i = t.search(new RegExp(a[3].source, 'i')); if (i >= 0) hits.push([i, code]); }
  hits.sort((a, b) => a[0] - b[0]);
  if (hits.length) return ap(hits[0][1]);
  const c = CITY_AIRPORT[norm(fromCity)];
  return c ? ap(c) : null;
}

const km = (a, b) => { const R = 6371, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
// A rough door-to-door drive: roads are about a quarter longer than a straight line, and slower near towns.
export function driveMins(home, airport) {
  if (!home || !home.lat || !airport) return null;
  const d = km(home, airport) * 1.25, speed = d < 25 ? 30 : d < 80 ? 48 : 65;
  return Math.ceil((d / speed * 60 + 10) / 5) * 5;
}

// Long-haul flights need longer at the airport.
const LONG = /dubai|abu dhabi|doha|muscat|delhi|mumbai|bengaluru|bangalore|chennai|hyderabad|kolkata|kochi|goa|ahmedabad|lucknow|pune|amritsar|jaipur|colombo|male|singapore|hong kong|bangkok|phuket|kuala lumpur|bali|denpasar|tokyo|osaka|seoul|beijing|shanghai|sydney|melbourne|perth|brisbane|auckland|new york|boston|washington|chicago|orlando|miami|tampa|los angeles|san francisco|las vegas|seattle|toronto|vancouver|montreal|cancun|mexico|barbados|antigua|jamaica|cape town|johannesburg|nairobi|mauritius|seychelles|riyadh|jeddah|tel aviv|lagos|accra|sao paulo|rio|buenos aires|lima|bogota|havana|kingston/i;
export const longHaul = (to) => LONG.test(String(to || ''));

/* ---------- finding the flights ---------- */
const fmtNo = (no) => String(no || '').replace(/^([A-Z0-9]{2})\s*(\d+)$/, '$1 $2');
const minsOf = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const at = (date, mins) => { const d = parse(date); d.setMinutes(mins); return { date: ymd(d), time: pad(d.getHours()) + ':' + pad(d.getMinutes()) }; };

// Where a flight leaves from and where it lands, from its route text ("Dubai International to London
// Stansted", "LHR to DXB"). The trip finder writes the route after the flight number: "Flight EK065, ...".
function route(text) {
  const t = String(text || '').replace(/^flight\b[^,]*,\s*/i, '');
  const m = t.match(/^(.*?)\s(?:to|→|->|–)\s(.*)$/i);
  return m ? [m[1], m[2]] : [t, ''];
}

// bookings: the trip finder's flights [{kind, start, end, at, arr, from, to, no, name, line, who}]
// diary: diary events in the coming weeks [{title, notes, date, time, end, who, src, gid, id}] (any kind; flights are picked out)
// trips: trip records. home: {lat, lon, name} or null. today: Date.
// awayOn(day): who is away from home that day (where.js), so a flight they take while away is the way back.
// Returns { out, back }:
//   out:  flights leaving from near home, soonest first:
//         {key, no, date, time, to, airport, who[], tripId, travel (mins by car or null), beThere (mins before), leave {date,time} | null}
//   back: flights landing near home (the way home), soonest first:
//         {key, back: true, no, date, time (landing, or ''), depDate, depTime, from, airport, who[], tripId, travel}
export function flightsHome({ bookings, diary, trips, home, today, awayOn }) {
  const td = ymd(today), end = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + PLAN_AHEAD));
  const list = [];
  for (const b of bookings || []) {
    if (b.kind !== 'flight' || !b.start || b.start < td || b.start > end) continue;
    const time = /T\d{2}:\d{2}/.test(b.at || '') && !String(b.at).endsWith('T00:00') ? String(b.at).slice(11, 16) : '';
    const [a, z] = route(b.name || b.line);
    const lands = airportOf(z, b.to);
    // Without a clear route, the first airport named is the one it leaves from (as before).
    const airport = airportOf(a, b.from) || (lands ? null : airportOf((b.name || '') + ' ' + (b.line || ''), b.from));
    list.push({ no: b.no || '', date: b.start, time, from: b.from || '', to: b.to || '', airport, lands, landDate: b.end || b.start, landTime: b.arr || '', who: b.who || [] });
  }
  for (const e of diary || []) {
    if (!e.date || e.date < td || e.date > end || !e.time || e.jrny) continue; // jrny: the app's own journey to or from the airport
    const text = e.title + ' ' + (e.notes || '');
    if (!/\bflights?\b|✈|\bdepart/i.test(text)) continue;
    const no = (text.match(/\b([A-Z][A-Z0-9]|[A-Z0-9][A-Z])\s?(\d{1,4})\b/) || []).slice(1).join('');
    const to = ((e.title.match(/\bto ([A-Z][\w .'’-]+?)(?:\s*\(|,|\s+-|$)/) || [])[1] || '').trim();
    // The calendar's place is where it leaves from; leave the destination out so it isn't taken for the airport.
    list.push({ no, date: e.date, time: e.time, from: '', to, airport: airportOf((e.notes || '') + ' ' + e.title.replace(/\bto [^(,]+/i, '')), lands: airportOf(to, to), landDate: e.date, landTime: e.end && e.end > e.time ? e.end : '', who: e.who || [] });
  }
  // The same flight from an email and from the calendar is one flight.
  const by = new Map();
  for (const f of list) {
    const k = f.date + ':' + (f.no || norm(f.to));
    const had = by.get(k);
    if (!had) { by.set(k, { ...f, key: k }); continue; }
    had.time = had.time || f.time; had.airport = had.airport || f.airport; had.to = had.to || f.to; had.from = had.from || f.from;
    had.lands = had.lands || f.lands; had.landTime = had.landTime || f.landTime;
    had.who = [...new Set([...had.who, ...f.who])];
  }
  const out = [], back = [];
  const nearHome = (a) => (home && home.lat && a ? km(home, a) <= 200 : null);
  const isHomeCity = (c) => !!(home && home.name && c && (norm(c) === norm(home.name) || norm(c).split(' ').includes(norm(home.name))));
  for (const f of by.values()) {
    if (!f.time) continue;
    const trip = (trips || []).find((t) => t.date <= f.date && f.date <= (t.until && t.until >= t.date ? t.until : t.date));
    const who = f.who.length ? f.who : (trip && Array.isArray(trip.who) ? trip.who : []);
    const leavesHome = nearHome(f.airport);
    let landsHome = nearHome(f.lands);
    if (landsHome === null && f.to) landsHome = isHomeCity(f.to) || null;
    // Everyone on it is away from home that day: it's a flight on the way back (or between two places), not from home.
    const awayNow = !!awayOn && who.length > 0 && who.every((id) => awayOn(f.date).has(id));
    const lastOfTrip = !!trip && f.date === (trip.until && trip.until >= trip.date ? trip.until : trip.date);
    if (leavesHome !== true && (landsHome === true || (landsHome === null && awayNow && lastOfTrip))) {
      const travel = driveMins(home, f.lands);
      back.push({ key: 'back:' + f.key, back: true, no: fmtNo(f.no), date: f.landDate || f.date, time: f.landTime, depDate: f.date, depTime: f.time, from: f.from, to: f.to, airport: f.lands, who, tripId: trip ? trip.id : '', travel });
      continue;
    }
    if (awayNow && leavesHome !== true) continue; // a flight between two places while away
    // Only flights that leave from near home. Without a known home or airport, the first flight of a trip counts.
    const near = leavesHome;
    if (near === false) continue;
    if (near === null) {
      const fromHome = home && home.name && f.from ? norm(f.from) === norm(home.name) : null;
      if (!fromHome && !(trip && trip.date === f.date)) continue;
      // A connection: the same people took another flight in the 48 hours before.
      const t0 = Date.parse(f.date + 'T' + f.time);
      if ([...by.values()].some((g) => { const h = (t0 - Date.parse(g.date + 'T' + (g.time || '00:00'))) / 36e5; return g !== f && h > 0 && h <= 48 && g.who.some((id) => f.who.includes(id)); })) continue;
    }
    const travel = driveMins(home, f.airport), beThere = longHaul(f.to) ? 180 : 120;
    const leave = travel != null ? at(f.date, Math.floor((minsOf(f.time) - beThere - travel) / 5) * 5) : null;
    out.push({ key: f.key, no: fmtNo(f.no), date: f.date, time: f.time, to: f.to, airport: f.airport, who, tripId: trip ? trip.id : '', travel, beThere, leave, arrive: at(f.date, minsOf(f.time) - beThere) });
  }
  const soonest = (a, b) => (a.date + (a.time || a.depTime)).localeCompare(b.date + (b.time || b.depTime));
  return { out: out.sort(soonest), back: back.sort(soonest) };
}
export const homeFlights = (o) => flightsHome(o).out;

// Has this flight already left? (Used to drop it, and anything about it, once it's gone.)
export const departed = (f, now) => (f.date + 'T' + (f.time || '23:59')) < (ymd(now) + 'T' + pad(now.getHours()) + ':' + pad(now.getMinutes()));

/* ---------- words ---------- */
export const dur = (m) => (m == null ? '' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : ''));
export const airportName = (f) => (f.airport ? f.airport.name : 'the airport');
export const flightName = (f) => (f.no ? f.no + ' ' : 'the flight ') + (f.to ? 'to ' + f.to : '');
// Google Maps directions to the airport, from wherever the phone is.
export const mapsLink = (f, mode) => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(f.airport ? f.airport.name + (/airport|international/i.test(f.airport.name) ? '' : ' Airport') + ' ' + f.airport.code : (f.from || '') + ' airport') + '&travelmode=' + mode;

// How they could get there. Each choice puts the journey in the diary, and some add a to-do.
export const HOW = {
  drive: { label: 'Drive and park', todo: (f) => 'Book parking at ' + airportName(f) + ' for ' + flightName(f), lead: 21 },
  lift: { label: 'Someone drives them', todo: null },
  taxi: { label: 'Taxi', todo: (f) => 'Book a taxi to ' + airportName(f) + ' for ' + flightName(f), lead: 7 },
  train: { label: 'Train or coach', todo: (f) => 'Buy train or coach tickets to ' + airportName(f) + ' for ' + flightName(f), lead: 14 },
};

// A recommendation, so the family only has to say yes: who's going, whether a grown-up is staying home,
// how long they'll be away (parking adds up), how early they must leave (no trains before about 5 am),
// and whether the airport has a station.
const RAIL = new Set(['LGW', 'LHR', 'STN', 'LTN', 'LCY', 'SEN', 'MAN', 'BHX', 'SOU', 'EDI']);
// f: a flight from homeFlights. going: members travelling. home: grown-ups staying at home. nights: how long away.
export function recommend(f, { going, home, nights, isKid }) {
  const kids = going.filter(isKid).length, early = f.leave && minsOf(f.leave.time) < 5 * 60 + 15, lots = going.length >= 3;
  const days = nights != null ? nights + ' night' + (nights === 1 ? '' : 's') : '';
  if (home.length && (kids || lots)) return { how: 'lift', by: home[0].id, why: home[0].name + ' isn’t flying, so a drop-off is the easiest with ' + (kids ? 'the children' : 'everyone') + ' and the bags, and there’s no parking to pay.' };
  if (nights != null && nights >= 5) {
    if (!early && !lots && f.airport && RAIL.has(f.airport.code)) return { how: 'train', why: 'Parking for ' + days + ' adds up, and ' + f.airport.name + ' has its own station.' };
    if (home.length) return { how: 'lift', by: home[0].id, why: 'Parking for ' + days + ' adds up, and ' + home[0].name + ' is at home.' };
    return { how: 'taxi', why: 'Parking for ' + days + ' adds up' + (early ? ', and it’s too early for most trains' : '') + '. Book the taxi a week or so ahead.' };
  }
  return { how: 'drive', why: (days ? 'It’s only ' + days + ', so parking is reasonable. ' : '') + 'Book it early: airport parking is cheaper weeks ahead.' };
}

/* ---------- the way home ---------- */
// After a flight lands near home: how everyone gets from the airport to the house. Same idea as getting
// there: a recommendation, one tap puts it in the diary, and a to-do where something needs booking.
export const backName = (f) => (f.no ? f.no : 'the flight') + (f.from ? ' from ' + f.from : '');
export const BACK = {
  lift: { label: 'Someone collects them', todo: null },
  taxi: { label: 'Taxi home', todo: (f) => 'Book a taxi home from ' + airportName(f) + ' after ' + backName(f) + ' lands', lead: 7 },
  train: { label: 'Train or coach home', todo: (f) => 'Buy train or coach tickets home from ' + airportName(f) + ' after ' + backName(f), lead: 14 },
  parked: { label: 'Car is at the airport', todo: null },
};
// Google Maps directions from the airport to the home town (the town's name only, never an address).
export const mapsHomeLink = (f, home, mode) => 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(f.airport ? f.airport.name + (/airport|international/i.test(f.airport.name) ? '' : ' Airport') + ' ' + f.airport.code : 'airport') + (home && home.name ? '&destination=' + encodeURIComponent(home.place || home.name) : '') + '&travelmode=' + mode;
// f: a flight from flightsHome().back. going: members on it. home: grown-ups at home then. parked: they drove there and parked.
export function recommendBack(f, { going, home, isKid, parked }) {
  if (parked) return { how: 'parked', why: 'The car was left at the airport on the way out.' };
  const kids = going.filter(isKid).length, lots = going.length >= 3, h = f.time ? minsOf(f.time) : null;
  const late = h != null && (h >= 22 * 60 + 30 || h < 6 * 60);
  if (home.length) return { how: 'lift', by: home[0].id, why: home[0].name + ' is at home' + (kids || lots ? ', and it’s easiest with ' + (kids ? 'the children' : 'everyone') + ' and the bags' : '') + (f.travel ? '. It’s about ' + dur(f.travel) + ' each way' : '') + '.' };
  if (!late && !lots && f.airport && RAIL.has(f.airport.code)) return { how: 'train', why: f.airport.name + ' has its own station, and nobody is at home to collect.' };
  return { how: 'taxi', why: (late ? 'It lands too late for most trains' : 'Nobody is at home to collect') + ', so book a taxi to meet the flight. Give the driver the flight number so they track any delay.' };
}
