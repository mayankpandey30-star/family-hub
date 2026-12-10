// Trip finder: spots upcoming trips in booking emails and calendar events, READ ONLY.
// It never adds anything by itself. It returns suggestions that the Trips tab shows, and the family adds
// or dismisses each one with a tap.
//
// Where bookings come from:
// - Booking emails. Airlines, hotels, Booking.com, Airbnb, rail and car hire companies hide a machine-readable
//   copy of the booking in their emails (schema.org "Reservation" data, as JSON-LD or microdata). Gmail
//   uses the same data for its own trip cards. Nothing is guessed from free text.
// - Google Calendar. Gmail puts flights and hotel stays on the calendar by itself ("Flight to Lisbon
//   (TP 1351)", "Stay at Memmo Alfama"), and people add their own multi-day "Ski trip" style events.
//
// Bookings close together in time become one trip: a flight out and the flight back, the hotel in between.

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const addDays = (s, n) => { const x = parse(s); x.setDate(x.getDate() + n); return ymd(x); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayLabel = (s) => { const d = parse(s); return DOW[d.getDay()] + ' ' + MON[d.getMonth()] + ' ' + d.getDate(); };
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const norm = (v) => clean(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '');

// What to look for in Gmail. Booking emails can arrive months before the trip, hence a year back.
export const MAIL_QUERY = 'newer_than:1y -category:promotions -category:social (subject:(booking OR booked OR reservation OR confirmation OR confirmed OR itinerary OR "e-ticket" OR eticket OR "your trip" OR "your flight" OR "your stay" OR "boarding pass" OR "check-in") OR from:(booking.com OR airbnb OR expedia OR hotels.com OR vrbo OR easyjet OR ryanair OR ba.com OR britishairways OR jet2 OR jet2holidays OR tui OR loveholidays OR lastminute OR trainline OR lner OR avantiwestcoast OR gwr OR eurostar OR virginatlantic OR wizzair OR vueling OR klm OR airfrance OR lufthansa OR emirates OR qatarairways OR lot OR aerlingus OR premierinn OR travelodge OR hilton OR marriott OR ihg OR accor OR hertz OR avis OR europcar OR enterprise OR sixt OR stenaline OR poferries OR brittany-ferries))';

// Airport codes to city names, for the airports a UK family is most likely to use.
const IATA = {
  LHR: 'London', LGW: 'London', STN: 'London', LTN: 'London', LCY: 'London', SEN: 'London', MAN: 'Manchester', BHX: 'Birmingham', EDI: 'Edinburgh', GLA: 'Glasgow', BRS: 'Bristol', NCL: 'Newcastle', LPL: 'Liverpool', EMA: 'East Midlands', LBA: 'Leeds', BFS: 'Belfast', BHD: 'Belfast', ABZ: 'Aberdeen', CWL: 'Cardiff', SOU: 'Southampton', EXT: 'Exeter', NQY: 'Newquay', INV: 'Inverness', JER: 'Jersey', GCI: 'Guernsey',
  DUB: 'Dublin', ORK: 'Cork', SNN: 'Shannon', CDG: 'Paris', ORY: 'Paris', BVA: 'Paris', NCE: 'Nice', MRS: 'Marseille', LYS: 'Lyon', BOD: 'Bordeaux', TLS: 'Toulouse', GNB: 'Grenoble', CMF: 'Chambéry', AMS: 'Amsterdam', BRU: 'Brussels', CRL: 'Brussels', LUX: 'Luxembourg',
  FCO: 'Rome', CIA: 'Rome', MXP: 'Milan', LIN: 'Milan', BGY: 'Milan', VCE: 'Venice', TSF: 'Venice', NAP: 'Naples', PSA: 'Pisa', FLR: 'Florence', BLQ: 'Bologna', CTA: 'Catania', PMO: 'Palermo', OLB: 'Olbia', CAG: 'Cagliari', BRI: 'Bari', VRN: 'Verona', TRN: 'Turin',
  BCN: 'Barcelona', MAD: 'Madrid', AGP: 'Málaga', ALC: 'Alicante', PMI: 'Palma', IBZ: 'Ibiza', MAH: 'Menorca', VLC: 'Valencia', SVQ: 'Seville', BIO: 'Bilbao', GRO: 'Girona', REU: 'Reus', TFS: 'Tenerife', TFN: 'Tenerife', LPA: 'Gran Canaria', ACE: 'Lanzarote', FUE: 'Fuerteventura', LIS: 'Lisbon', OPO: 'Porto', FAO: 'Faro', FNC: 'Madeira', PDL: 'Azores',
  FRA: 'Frankfurt', MUC: 'Munich', BER: 'Berlin', HAM: 'Hamburg', DUS: 'Düsseldorf', CGN: 'Cologne', STR: 'Stuttgart', ZRH: 'Zurich', GVA: 'Geneva', BSL: 'Basel', VIE: 'Vienna', SZG: 'Salzburg', INN: 'Innsbruck', PRG: 'Prague', BUD: 'Budapest',
  WAW: 'Warsaw', WMI: 'Warsaw', KRK: 'Kraków', GDN: 'Gdańsk', KTW: 'Katowice', WRO: 'Wrocław', POZ: 'Poznań', RZE: 'Rzeszów', SZZ: 'Szczecin', LUZ: 'Lublin',
  CPH: 'Copenhagen', ARN: 'Stockholm', OSL: 'Oslo', HEL: 'Helsinki', KEF: 'Reykjavík', RIX: 'Riga', TLL: 'Tallinn', VNO: 'Vilnius',
  ATH: 'Athens', HER: 'Crete', CHQ: 'Crete', RHO: 'Rhodes', CFU: 'Corfu', JMK: 'Mykonos', JTR: 'Santorini', ZTH: 'Zakynthos', KGS: 'Kos', SKG: 'Thessaloniki', DBV: 'Dubrovnik', SPU: 'Split', ZAG: 'Zagreb', PUY: 'Pula', LJU: 'Ljubljana', TIV: 'Tivat', MLA: 'Malta', LCA: 'Larnaca', PFO: 'Paphos', SOF: 'Sofia', VAR: 'Varna', BOJ: 'Burgas', OTP: 'Bucharest',
  IST: 'Istanbul', SAW: 'Istanbul', AYT: 'Antalya', DLM: 'Dalaman', BJV: 'Bodrum', ADB: 'Izmir', RAK: 'Marrakech', AGA: 'Agadir', CMN: 'Casablanca', HRG: 'Hurghada', SSH: 'Sharm el-Sheikh', CAI: 'Cairo', TUN: 'Tunis', CPT: 'Cape Town', JNB: 'Johannesburg', NBO: 'Nairobi',
  DXB: 'Dubai', AUH: 'Abu Dhabi', DOH: 'Doha', MCT: 'Muscat', DEL: 'Delhi', BOM: 'Mumbai', BLR: 'Bengaluru', MAA: 'Chennai', HYD: 'Hyderabad', CCU: 'Kolkata', COK: 'Kochi', GOI: 'Goa', GOX: 'Goa', AMD: 'Ahmedabad', LKO: 'Lucknow', PNQ: 'Pune', ATQ: 'Amritsar', JAI: 'Jaipur', CMB: 'Colombo', MLE: 'Maldives',
  SIN: 'Singapore', HKG: 'Hong Kong', BKK: 'Bangkok', HKT: 'Phuket', KUL: 'Kuala Lumpur', DPS: 'Bali', NRT: 'Tokyo', HND: 'Tokyo', KIX: 'Osaka', ICN: 'Seoul', PEK: 'Beijing', PVG: 'Shanghai', SYD: 'Sydney', MEL: 'Melbourne', AKL: 'Auckland',
  JFK: 'New York', EWR: 'New York', LGA: 'New York', BOS: 'Boston', IAD: 'Washington', DCA: 'Washington', ORD: 'Chicago', MCO: 'Orlando', MIA: 'Miami', TPA: 'Tampa', LAX: 'Los Angeles', SFO: 'San Francisco', LAS: 'Las Vegas', SEA: 'Seattle', YYZ: 'Toronto', YVR: 'Vancouver', YUL: 'Montreal', CUN: 'Cancún', BGI: 'Barbados', ANU: 'Antigua', MBJ: 'Montego Bay',
};

/* ---------- reading the booking data in an email ---------- */
const typeOf = (o) => { const t = o && (o['@type'] || o.type); return clean(Array.isArray(t) ? t[0] : t).replace(/^https?:\/\/schema\.org\//i, ''); };
const one = (v) => (Array.isArray(v) ? v[0] : v);

// Every schema.org object in the email, from JSON-LD scripts and microdata.
export function structuredData(html) {
  const out = [];
  const re = /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html || ''))) {
    const raw = m[1].replace(/^\s*<!--/, '').replace(/-->\s*$/, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    try { out.push(JSON.parse(raw)); } catch (e) {}
  }
  if (/itemscope/i.test(html || '') && typeof DOMParser !== 'undefined') {
    try { out.push(...microdata(new DOMParser().parseFromString(html, 'text/html'))); } catch (e) {}
  }
  const flat = [];
  const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (v['@graph']) walk(v['@graph']); else flat.push(v); } };
  walk(out);
  return flat;
}
function microdata(doc) {
  const read = (el) => {
    const obj = { '@type': String(el.getAttribute('itemtype') || '').split(/\s+/)[0].split('/').pop() };
    const visit = (node) => {
      for (const c of node.children) {
        const prop = c.getAttribute('itemprop');
        if (prop) {
          const v = c.hasAttribute('itemscope') ? read(c) : clean(c.getAttribute('content') ?? c.getAttribute('datetime') ?? c.getAttribute('href') ?? c.textContent);
          for (const p of prop.split(/\s+/)) obj[p] = obj[p] === undefined ? v : [].concat(obj[p], v);
        }
        if (!c.hasAttribute('itemscope')) visit(c);
      }
    };
    visit(el);
    return obj;
  };
  return [...doc.querySelectorAll('[itemscope]')].filter((el) => !el.hasAttribute('itemprop')).map(read);
}

const dateOf = (v) => { const s = clean(one(v)); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ''; };
const timeOf = (v) => { const s = clean(one(v)); return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? s.slice(11, 16) : ''; };
function cityOf(place) {
  place = one(place); if (!place) return '';
  if (typeof place === 'string') return place;
  const code = clean(place.iataCode).toUpperCase();
  if (IATA[code]) return IATA[code];
  const a = one(place.address);
  if (a && typeof a === 'object' && clean(a.addressLocality)) return clean(a.addressLocality);
  if (typeof a === 'string') { const c = cityFromAddress(a); if (c) return c; }
  return clean(place.name) || code;
}
const placeName = (place) => { place = one(place); if (!place) return ''; if (typeof place === 'string') return place; return clean(place.name) || clean(place.iataCode); };
// "Hotel, 27 Some Street, 1100-348 Lisboa, Portugal" -> "Lisboa"
export function cityFromAddress(s) {
  const segs = String(s || '').split(',').map(clean).filter(Boolean);
  for (let i = segs.length - 2; i >= 1; i--) {
    const c = segs[i].split(' ').filter((w) => !/\d/.test(w) && !/^[A-Z]{1,2}\d/.test(w)).join(' ').trim();
    if (c && c.length > 1 && !/street|road|avenue|rua|calle|via|strasse|straße|lane|\bst\b|\brd\b/i.test(c)) return c;
  }
  return '';
}
const cancelled = (r) => /cancel/i.test(clean(r.reservationStatus));

// Booking emails -> bookings. Each booking: {key, kind, start, end, from, to, place, name, ref, line}.
export function bookingsFromData(items) {
  const out = [], gone = [];
  for (const r of items) {
    const t = typeOf(r); if (!/Reservation$/.test(t)) continue;
    const f = one(r.reservationFor) || {};
    const ref = clean(r.reservationNumber || r.confirmationNumber);
    let b = null;
    if (t === 'FlightReservation') {
      const no = (clean(one(f.airline)?.iataCode) + clean(f.flightNumber)).replace(/\s+/g, '').toUpperCase();
      const start = dateOf(f.departureTime); if (!start) continue;
      const from = cityOf(f.departureAirport), to = cityOf(f.arrivalAirport);
      b = { kind: 'flight', start, end: dateOf(f.arrivalTime) || start, from, to, no, ref,
        line: 'Flight' + (no ? ' ' + no : '') + ', ' + (placeName(f.departureAirport) || from) + ' to ' + (placeName(f.arrivalAirport) || to) + ', ' + dayLabel(start) + (timeOf(f.departureTime) ? ' ' + timeOf(f.departureTime) : '') };
    } else if (t === 'TrainReservation' || t === 'BusReservation' || t === 'BoatReservation') {
      const kind = t === 'TrainReservation' ? 'train' : t === 'BusReservation' ? 'bus' : 'boat';
      const dep = f.departureStation || f.departureBusStop || f.departureBoatTerminal, arr = f.arrivalStation || f.arrivalBusStop || f.arrivalBoatTerminal;
      const start = dateOf(f.departureTime); if (!start) continue;
      const from = cityOf(dep), to = cityOf(arr);
      b = { kind, start, end: dateOf(f.arrivalTime) || start, from, to, no: norm(f.trainNumber || f.busNumber || ''), ref,
        line: { train: 'Train', bus: 'Coach', boat: 'Ferry' }[kind] + ', ' + (placeName(dep) || from) + ' to ' + (placeName(arr) || to) + ', ' + dayLabel(start) + (timeOf(f.departureTime) ? ' ' + timeOf(f.departureTime) : '') };
    } else if (t === 'LodgingReservation') {
      const start = dateOf(r.checkinDate || r.checkinTime), end = dateOf(r.checkoutDate || r.checkoutTime) || start; if (!start) continue;
      const name = clean(f.name);
      b = { kind: 'hotel', start, end, place: cityOf(f), name, ref, line: 'Stay' + (name ? ' at ' + name : '') + ', ' + dayLabel(start) + ' to ' + dayLabel(end) };
    } else if (t === 'RentalCarReservation') {
      const start = dateOf(r.pickupTime), end = dateOf(r.dropoffTime) || start; if (!start) continue;
      const co = clean(one(f.rentalCompany)?.name || one(f.brand)?.name || one(r.provider)?.name);
      b = { kind: 'car', start, end, place: cityOf(r.pickupLocation), name: co, ref, line: 'Car hire' + (co ? ', ' + co : '') + (placeName(r.pickupLocation) ? ', ' + placeName(r.pickupLocation) : '') + ', ' + dayLabel(start) + ' to ' + dayLabel(end) };
    } else if (t === 'EventReservation' || t === 'FoodEstablishmentReservation') {
      const start = dateOf(f.startDate || r.startTime); if (!start) continue;
      const name = clean(f.name);
      b = { kind: t === 'EventReservation' ? 'event' : 'food', start, end: start, place: cityOf(f.location || f), name, ref, line: (name || 'Booking') + ', ' + dayLabel(start) + (timeOf(f.startDate || r.startTime) ? ' ' + timeOf(f.startDate || r.startTime) : '') };
    } else continue;
    b.key = sigOf(b);
    if (b.ref) b.line += ' · ref ' + b.ref;
    (cancelled(r) ? gone : out).push(b);
  }
  return { bookings: dedupe(out), cancelled: gone.map((b) => b.key) };
}
// The same booking found twice (two passengers, or once in an email and once on the calendar) has one key.
function sigOf(b) {
  if (b.kind === 'flight' || b.kind === 'train' || b.kind === 'bus' || b.kind === 'boat') return b.kind + ':' + b.start + ':' + (b.no || norm(b.to));
  if (b.kind === 'hotel' || b.kind === 'car') return b.kind + ':' + b.start;
  return b.kind + ':' + b.start + ':' + norm(b.name || b.place);
}
function dedupe(list) { const m = new Map(); for (const b of list) { const had = m.get(b.key); if (!had || (!had.ref && b.ref) || (b.src === 'mail' && had.src !== 'mail')) m.set(b.key, { ...had, ...b }); } return [...m.values()]; }

/* ---------- reading calendar events ---------- */
const TRIPWORDS = /\b(trip|holiday|holidays|vacation|getaway|weekend away|ski|skiing|camping|honeymoon|travel|travelling|traveling|staycation|city break|cruise|road trip|visiting)\b/i;
// Google Calendar events (raw API objects) -> bookings.
export function bookingsFromCalendar(events, calName) {
  const out = [];
  for (const e of events || []) {
    if (e.status === 'cancelled') continue;
    if (Array.isArray(e.attendees) && e.attendees.some((a) => a && a.self && a.responseStatus === 'declined')) continue;
    if (e.eventType === 'birthday' || e.eventType === 'workingLocation' || e.eventType === 'outOfOffice' || e.eventType === 'focusTime') continue;
    const st = e.start || {}, en = e.end || {}; const title = clean(e.summary);
    const start = st.date || dateOf(st.dateTime); if (!start || !title) continue;
    const end = en.date ? addDays(en.date, -1) : dateOf(en.dateTime) || start;
    const loc = clean(e.location); const link = String(e.htmlLink || '').startsWith('https://') ? e.htmlLink : '';
    let b = null, m;
    if ((m = title.match(/^(flight|train|bus|coach|ferry) to (.+?)(?:\s*\(([^)]+)\))?$/i))) {
      const kind = { flight: 'flight', train: 'train', bus: 'bus', coach: 'bus', ferry: 'boat' }[m[1].toLowerCase()];
      const no = (m[3] || '').replace(/\s+/g, '').toUpperCase();
      b = { kind, start, end, from: '', to: clean(m[2]), no: kind === 'flight' ? no : norm(no), line: title + ', ' + dayLabel(start) + (st.dateTime ? ' ' + timeOf(st.dateTime) : '') };
    } else if ((m = title.match(/^(?:hotel )?stay at (.+)$/i))) {
      b = { kind: 'hotel', start, end: en.date ? en.date : end, place: cityFromAddress(loc) || '', name: clean(m[1]), line: 'Stay at ' + clean(m[1]) + ', ' + dayLabel(start) + ' to ' + dayLabel(en.date || end) };
    } else if (/^(car rental|rental car|car hire|car pick-?up)\b/i.test(title)) {
      b = { kind: 'car', start, end, place: cityFromAddress(loc), name: '', line: title + ', ' + dayLabel(start) };
    } else if (e.eventType === 'fromGmail' && (m = title.match(/^reservation at (.+)$/i))) {
      b = { kind: 'food', start, end: start, place: cityFromAddress(loc), name: clean(m[1]), line: title + ', ' + dayLabel(start) };
    } else if (st.date && end > start && TRIPWORDS.test(title)) {
      b = { kind: 'trip', start, end, place: placeFromTitle(title), name: title, line: '' };
    }
    if (!b) continue;
    b.key = sigOf(b); b.src = 'cal'; b.from = b.from || ''; b.link = link; b.cal = calName || '';
    out.push(b);
  }
  return out;
}
// "Ski trip to Morzine" -> "Morzine", "Holiday in Crete" -> "Crete", "Half term camping" stays as it is.
export function placeFromTitle(t) {
  const m = String(t).match(/\b(?:to|in|at)\s+([A-Z][\p{L}'’ .-]+)$/u);
  return m ? clean(m[1]) : clean(t);
}

/* ---------- turning bookings into trips ---------- */
const TRAVEL = new Set(['flight', 'train', 'bus', 'boat']);
const MAJOR = new Set(['flight', 'train', 'bus', 'boat', 'hotel', 'car', 'trip']);
// Groups bookings into trips. Only trips that haven't finished by `today` are kept.
export function groupTrips(all, today) {
  const list = dedupe(all).filter((b) => b.start).sort((a, b) => a.start.localeCompare(b.start));
  const home = homeOf(list);
  // A journey out stretches to the journey home: the next one within a month heading home (or back to
  // where it started from). Failing that, to the next one heading somewhere else.
  const span = new Map();
  list.forEach((b, i) => {
    let end = b.end || b.start;
    if (TRAVEL.has(b.kind) && b.to && norm(b.to) !== home) {
      const later = list.slice(i + 1).filter((x) => TRAVEL.has(x.kind) && x.to && x.start <= addDays(b.start, 30));
      const back = later.find((x) => norm(x.to) === (b.from ? norm(b.from) : home)) || later.find((x) => norm(x.to) === home) || later.find((x) => norm(x.to) !== norm(b.to));
      if (back && back.start > end) end = back.start;
    }
    span.set(b, end);
  });
  const groups = [];
  for (const b of list.filter((x) => MAJOR.has(x.kind))) {
    const g = groups[groups.length - 1];
    if (g && b.start <= addDays(g.end, 1)) { g.items.push(b); if (span.get(b) > g.end) g.end = span.get(b); }
    else groups.push({ start: b.start, end: span.get(b), items: [b] });
  }
  // Restaurant and event bookings only join a trip they fall inside.
  for (const b of list.filter((x) => !MAJOR.has(x.kind))) { const g = groups.find((x) => x.start <= b.start && b.start <= x.end); if (g) g.items.push(b); }
  // A lone journey home is the end of something, not a trip.
  const homeOnly = (g) => g.items.every((b) => !MAJOR.has(b.kind) || (TRAVEL.has(b.kind) && norm(b.to) === home));
  return groups.filter((g) => g.end >= today && !homeOnly(g)).map((g) => ({ ...g, title: destination(g.items.filter((b) => norm(b.to || b.place) !== home || b.kind === 'hotel'), g.items), items: g.items.sort((a, b) => a.start.localeCompare(b.start)) }));
}
// Home is the place journeys most often start from or go to: every trip goes back there.
// Ties go to the latest journey's destination, which is usually the trip home.
function homeOf(list) {
  const n = new Map(); let last = '';
  for (const b of list) if (TRAVEL.has(b.kind)) { for (const c of [b.from, b.to]) if (c) n.set(norm(c), (n.get(norm(c)) || 0) + 1); if (b.to) last = norm(b.to); }
  let best = '', top = 0;
  for (const [c, k] of n) if (k > top || (k === top && c === last)) { best = c; top = k; }
  return top >= 2 ? best : '';
}
function destination(items, all) {
  if (!items.length) items = all;
  const uniq = (a) => [...new Map(a.filter(Boolean).map((x) => [norm(x), x])).values()];
  const stays = uniq(items.filter((b) => b.kind === 'hotel').map((b) => b.place));
  if (stays.length) return stays.slice(0, 2).join(' and ');
  const first = items.find((b) => TRAVEL.has(b.kind) && b.to);
  if (first) return first.to;
  const named = items.find((b) => b.place);
  return named ? named.place : 'Trip';
}

/* ---------- suggestions ---------- */
// trips: the family's trips; dismissed: booking keys someone dismissed.
// Returns [{kind:'new'|'update', trip?, title, date, until, add:[bookings], items:[bookings]}].
export function suggestions(groups, trips, dismissed) {
  const no = new Set(dismissed || []);
  const out = [];
  for (const g of groups) {
    const t = trips.find((x) => (x.srcKeys || []).some((k) => g.items.some((b) => b.key === k))) ||
      trips.find((x) => x.date <= addDays(g.end, 1) && addDays(x.until || x.date, 1) >= g.start);
    const have = new Set(t ? t.srcKeys || [] : []);
    const text = t ? String(t.bookings || '').toLowerCase() : '';
    const add = g.items.filter((b) => !no.has(b.key) && !have.has(b.key) && !(b.ref && text.includes(b.ref.toLowerCase())));
    if (!add.length) continue;
    if (!t) { out.push({ kind: 'new', title: g.title, date: g.start, until: g.end, add, items: g.items }); continue; }
    const date = g.start < t.date ? g.start : t.date, until = g.end > (t.until || t.date) ? g.end : (t.until || t.date);
    if (!add.some((b) => b.line) && date === t.date && until === (t.until || t.date)) continue; // nothing to add
    out.push({ kind: 'update', trip: t, title: t.title, date, until, add, items: g.items });
  }
  return out;
}
// The trip record a suggestion turns into (new) or the updated trip (update).
export function applySuggestion(s, makeId) {
  const lines = s.add.map((b) => b.line).filter(Boolean);
  if (s.kind === 'new') return { id: makeId(), type: 'trip', title: s.title, date: s.date, until: s.until, who: [], bookings: lines.join('\n'), notes: '', repeat: 'daily', srcKeys: s.add.map((b) => b.key) };
  const t = s.trip; const had = String(t.bookings || '').trim();
  return { ...t, date: s.date, until: s.until, bookings: [had, ...lines].filter(Boolean).join('\n'), srcKeys: [...new Set([...(t.srcKeys || []), ...s.add.map((b) => b.key)])] };
}

/* ---------- bookings Claude read from emails without booking data (api/trips/read.js) ---------- */
export function bookingsFromAI(list) {
  const out = [], gone = [];
  for (const r of list || []) {
    const kind = r.kind; const start = r.start, end = r.end || r.start;
    const no = kind === 'flight' ? clean(r.number).replace(/\s+/g, '').toUpperCase() : norm(r.number);
    const b = { kind, start, end, from: clean(r.from), to: clean(r.to), place: clean(r.place), name: clean(r.name), no, ref: clean(r.ref), email: r.email };
    const at = r.time ? ' ' + clean(r.time) : '';
    if (TRAVEL.has(kind)) b.line = { flight: 'Flight', train: 'Train', bus: 'Coach', boat: 'Ferry' }[kind] + (no && kind === 'flight' ? ' ' + no : '') + ', ' + (b.name || (b.from + ' to ' + b.to)) + ', ' + dayLabel(start) + at;
    else if (kind === 'hotel') b.line = 'Stay' + (b.name ? ' at ' + b.name : '') + ', ' + dayLabel(start) + ' to ' + dayLabel(end);
    else if (kind === 'car') b.line = 'Car hire' + (b.name ? ', ' + b.name : '') + (b.place ? ', ' + b.place : '') + ', ' + dayLabel(start) + ' to ' + dayLabel(end);
    else b.line = (b.name || 'Booking') + ', ' + dayLabel(start) + at;
    b.key = sigOf(b);
    if (b.ref) b.line += ' · ref ' + b.ref;
    (r.cancelled ? gone : out).push(b);
  }
  return { bookings: out, cancelled: gone.map((b) => b.key) };
}

// Plain text of an HTML email, for Claude to read.
export function htmlToText(html) {
  const s = String(html || '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, '\n').replace(/<[^>]+>/g, ' ');
  let t = s;
  if (typeof document !== 'undefined') { const a = document.createElement('textarea'); a.innerHTML = s; t = a.value; }
  return t.replace(/[ \t ]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
