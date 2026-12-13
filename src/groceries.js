// Reads recipe ingredient lines ("500g beef mince", "2 onions, chopped", "1 tbsp olive oil") and adds the same
// ingredient up across dishes, so the Groceries list shows one line such as "900g beef mince".
// Pure functions only: no app state, so it can be tested on its own and reused by a store app later.

// Units that can be converted into each other: mass in grams, volume in millilitres.
const MASS = { g: 1, kg: 1000, oz: 28.35, lb: 453.6 };
const VOL = { ml: 1, cl: 10, l: 1000, tsp: 5, tbsp: 15, cup: 240 };
const SPOONS = new Set(['tsp', 'tbsp']);
const ALIAS = {
  g: 'g', gm: 'g', gms: 'g', gr: 'g', grm: 'g', gram: 'g', grams: 'g', gramme: 'g', grammes: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', mls: 'ml', millilitre: 'ml', millilitres: 'ml', milliliter: 'ml', milliliters: 'ml',
  cl: 'cl', l: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l',
  tsp: 'tsp', tsps: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbsp: 'tbsp', tbsps: 'tbsp', tbs: 'tbsp', tbl: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  cup: 'cup', cups: 'cup',
};
// Units you count, like "2 tins". Same ingredient in the same counted unit adds up.
const COUNT = ['clove', 'tin', 'can', 'pack', 'packet', 'bunch', 'slice', 'rasher', 'sprig', 'handful', 'pinch', 'jar', 'bag', 'bottle', 'head', 'stick', 'piece', 'fillet', 'carton', 'box', 'punnet', 'loaf', 'sachet', 'cube', 'tub', 'pot', 'ball', 'sheet', 'stalk'];
for (const u of COUNT) { ALIAS[u] = u; ALIAS[plural(u)] = u; }
const dim = (u) => (u == null ? null : MASS[u] ? 'mass' : VOL[u] ? 'vol' : 'n:' + u);

const FRAC = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 };
const NUM = '(?:\\d+(?:[.,]\\d+)?\\s*[½⅓⅔¼¾⅛]?|[½⅓⅔¼¾⅛]|\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+)';
const RANGE = NUM + '(?:\\s*(?:-|–|to)\\s*' + NUM + ')?';
const UNIT = '([a-zA-Z]+\\.?)';
function num(s) {
  s = String(s).trim();
  const r = s.split(/\s*(?:-|–|to)\s*/); if (r.length > 1) return num(r[r.length - 1]); // "2-3 carrots": buy 3
  let m;
  if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
  if ((m = s.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
  if ((m = s.match(/^(\d+(?:[.,]\d+)?)?\s*([½⅓⅔¼¾⅛])?$/))) return (m[1] ? parseFloat(m[1].replace(',', '.')) : 0) + (m[2] ? FRAC[m[2]] : 0);
  return NaN;
}
const unitOf = (w) => (w ? ALIAS[String(w).toLowerCase().replace(/\.$/, '')] : undefined);

const PREP = /\b(chopped|diced|sliced|grated|minced|crushed|peeled|halved|quartered|cubed|shredded|beaten|melted|softened|drained|rinsed|trimmed|to taste|to serve|optional|finely|roughly|thinly|for frying|for serving|at room temperature)\b/i;
const SIZE = /\b(large|medium|small|big|fresh|whole)\b/g;

function plural(w) {
  if (/(ch|sh|x|ss)$/.test(w)) return w + 'es';
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ies';
  if (w === 'loaf') return 'loaves';
  return w + 's';
}
function single(w) {
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(tomato|potato|mango)es$/.test(w)) return w.slice(0, -2);
  if (/(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (/ves$/.test(w) && w !== 'olives' && w !== 'chives') return w.slice(0, -3) + 'f';
  if (/[^su]s$/.test(w)) return w.slice(0, -1);
  return w;
}
// The name used to match the same ingredient across recipes: "2 large Onions" and "1 onion" both give "onion".
export function keyOf(name) {
  const w = String(name || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(SIZE, ' ').replace(/[^a-z0-9À-ɏ ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!w.length) return '';
  w[w.length - 1] = single(w[w.length - 1]);
  return w.join(' ');
}

// One ingredient line -> { name, key, q, u }. q is null when there's no amount ("Salt and pepper").
// u is a unit ('g', 'tbsp', 'tin') or '' for a plain count ("2 onions").
export function parseIng(line) {
  let s = String(line || '').replace(/^[-*•\s]+/, '').replace(/\s+/g, ' ').trim();
  let q = null, u = null, name = s, m;
  const cut = (x) => x.replace(/^of\s+/i, '').trim();
  // "2 x 400g tins chopped tomatoes"
  if ((m = s.match(new RegExp('^(' + NUM + ')\\s*[x×]\\s*(' + NUM + ')\\s*' + UNIT + '\\s+(.+)$', 'i'))) && dim(unitOf(m[3])) && !dim(unitOf(m[3])).startsWith('n:')) {
    q = num(m[1]) * num(m[2]); u = unitOf(m[3]); name = m[4].replace(/^(\w+)\s+/, (all, w) => (unitOf(w) && dim(unitOf(w)).startsWith('n:') ? '' : all));
  } else if ((m = s.match(new RegExp('^(' + RANGE + ')\\s*' + UNIT + '(?=[\\s,]|$)\\s*(.*)$', 'i'))) && unitOf(m[2]) && m[3]) {
    q = num(m[1]); u = unitOf(m[2]); name = m[3];
  } else if ((m = s.match(new RegExp('^(' + RANGE + ')\\s+(.+)$')))) {
    q = num(m[1]); u = ''; name = m[2];
  } else if ((m = s.match(new RegExp('^(.+?)\\s*[-–:,(]?\\s*(' + RANGE + ')\\s*' + UNIT + '\\)?$', 'i'))) && unitOf(m[3])) {
    q = num(m[2]); u = unitOf(m[3]); name = m[1]; // "Beef mince 500g", "Beef mince (500 g)"
  }
  if (q != null && !(q > 0)) { q = null; u = null; name = s; }
  name = cut(name);
  // Drop preparation notes after a comma ("2 onions, finely chopped") so the shopping line stays short.
  const c = name.indexOf(','); if (c > 0 && PREP.test(name.slice(c))) name = name.slice(0, c).trim();
  name = name.replace(/\s*\((?:[^)]*\b(?:chopped|diced|sliced|optional)\b[^)]*)\)\s*/gi, ' ').trim();
  if (q == null) u = null;
  return { name: name || s, key: keyOf(name || s), q, u };
}

const round = (x) => { const r = Math.round(x * 100) / 100; return String(r); };
function nice(q, u) { // 1.5 onions -> 1½ onions; metric amounts stay as decimals
  if (u && (MASS[u] || u === 'ml' || u === 'cl' || u === 'l')) return round(q);
  const w = Math.floor(q + 1e-9), f = q - w;
  const fr = Math.abs(f - 0.5) < 0.01 ? '½' : Math.abs(f - 0.25) < 0.01 ? '¼' : Math.abs(f - 0.75) < 0.01 ? '¾' : Math.abs(f - 1 / 3) < 0.01 ? '⅓' : Math.abs(f - 2 / 3) < 0.01 ? '⅔' : null;
  if (f < 0.01) return String(w);
  return fr ? (w ? w : '') + fr : round(q);
}
export function amount(q, u) {
  if (q == null) return '';
  if (u === '') return nice(q, u);
  if (MASS[u] || u === 'ml' || u === 'l' || u === 'cl') return nice(q, u) + u;
  if (VOL[u]) return nice(q, u) + ' ' + (u === 'cup' && q > 1 ? 'cups' : u);
  return nice(q, u) + ' ' + (q > 1 ? plural(u) : u);
}

// Adds up a list of parts ({q, u}) of one ingredient. Returns the amounts that can't be added together,
// such as ["900g", "1 pack"], biggest kind first.
export function sumParts(parts) {
  const groups = new Map();
  for (const p of parts) { const d = dim(p.u); if (!d) continue; if (!groups.has(d)) groups.set(d, []); groups.get(d).push(p); }
  const out = [];
  const order = (d) => (d === 'mass' ? 0 : d === 'vol' ? 1 : d === 'n:' ? 2 : 3);
  for (const [d, ps] of [...groups].sort((a, b) => order(a[0]) - order(b[0]))) {
    const units = new Set(ps.map((p) => p.u));
    if (units.size === 1) { const u = ps[0].u; out.push(amount(ps.reduce((a, p) => a + p.q, 0), u)); continue; }
    if (d === 'mass' && [...units].every((u) => u === 'oz' || u === 'lb')) { const oz = ps.reduce((a, p) => a + p.q * (p.u === 'lb' ? 16 : 1), 0); out.push(oz >= 16 ? amount(oz / 16, 'lb') : amount(oz, 'oz')); continue; }
    if (d === 'mass') { const g = ps.reduce((a, p) => a + p.q * MASS[p.u], 0); out.push(g >= 1000 ? amount(g / 1000, 'kg') : amount(Math.round(g), 'g')); continue; }
    if (d === 'vol') {
      const ml = ps.reduce((a, p) => a + p.q * VOL[p.u], 0);
      if ([...units].every((u) => SPOONS.has(u))) out.push(ml % 15 === 0 ? amount(ml / 15, 'tbsp') : amount(ml / 5, 'tsp'));
      else out.push(ml >= 1000 ? amount(ml / 1000, 'l') : amount(Math.round(ml), 'ml'));
      continue;
    }
    out.push(amount(ps.reduce((a, p) => a + p.q, 0), ps[0].u));
  }
  return out;
}

// The shopping line for an ingredient from its parts (one per dish): "900g beef mince", "3 onions".
export function lineFor(parts) {
  const amts = sumParts(parts);
  const cnt = parts.filter((p) => p.u === '').reduce((a, p) => a + p.q, 0);
  // Prefer the plural name when buying more than one ("3 onions", not "3 onion").
  let name = parts[0]?.n || '';
  if (cnt > 1) { const pl = parts.find((p) => p.u === '' && p.q > 1); if (pl) name = pl.n; else if (keyOf(name) === name.toLowerCase()) name = name.replace(/(\w+)$/, (w) => plural(w)); }
  else if (cnt === 1 && amts.length === 1) { const sg = parts.find((p) => p.u === '' && p.q <= 1); if (sg) name = sg.n; }
  return (amts.length ? amts.join(' + ') + ' ' : '') + name;
}
