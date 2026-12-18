// A small line icon for each kind of plan, picked from the event's title, so the diary reads at a glance
// instead of as a column of text. Plain rules, no AI. Anything that matches nothing gets a calendar.
const P = {
  school: '<path d="M3 9l9-5 9 5-9 5z"/><path d="M7 11v5c3 2 7 2 10 0v-5"/>',
  work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 13h18"/>',
  health: '<path d="M12 21s-7-4.5-9.3-9A5 5 0 0 1 12 6a5 5 0 0 1 9.3 6c-2.3 4.5-9.3 9-9.3 9z"/><path d="M12 10v5M9.5 12.5h5"/>',
  swim: '<path d="M2 18c2 0 2-1.5 4-1.5S8 18 10 18s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5M2 14c2 0 2-1.5 4-1.5S8 14 10 14s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><circle cx="15" cy="6" r="2"/>',
  sport: '<circle cx="12" cy="12" r="9"/><path d="M12 7l4 3-1.5 5h-5L8 10z"/>',
  party: '<rect x="3" y="8" width="18" height="13" rx="1"/><path d="M12 8v13M3 12h18M12 8c-2-4-6-4-6-1s6 1 6 1 6 2 6-1-4-3-6 1"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  food: '<path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M17 21V3c-2 1-3 3.5-3 7 0 2 1 3 3 3"/>',
  travel: '<path d="M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  car: '<path d="M5 17h14M5 17a2 2 0 1 0 4 0M15 17a2 2 0 1 0 4 0M3 17v-5l2-5h14l2 5v5"/><path d="M3 12h18"/>',
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M10 21v-6h4v6"/>',
  star: '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
};
const RULES = [
  ['travel', /\b(flight|fly|airport|train|ferry|hotel|check[- ]?in|holiday)\b/i],
  ['health', /\b(dentist|doctor|gp|hospital|clinic|check-?up|vaccin\w*|jab|optician|eye test|physio|orthodontist|nurse)\b/i],
  ['swim', /\bswim/i],
  ['sport', /\b(football|rugby|tennis|training|match|gym|cricket|netball|hockey|running|yoga|karate|judo|dance|ballet|gymnastics|climbing|cycling|golf)\b/i],
  ['party', /\b(birthday|party|anniversary|wedding|celebrat\w*)\b/i],
  ['music', /\b(piano|music|guitar|violin|choir|drums?|singing|orchestra|band)\b/i],
  ['school', /\b(school|nativity|term|parents'? evening|pta|inset|class|homework|exam|nursery|assembly|sports day)\b/i],
  ['work', /\b(meeting|review|call|work|office|stand-?up|interview|conference|1:1|one to one)\b/i],
  ['food', /\b(dinner|lunch|breakfast|brunch|restaurant|drinks|coffee|bbq)\b/i],
  ['car', /\b(car|mot|garage|tyres?)\b/i],
  ['home', /\b(plumber|electrician|boiler|cleaner|delivery|bin|builder|decorator)\b/i],
  ['star', /\b(fair|club|show|concert|cinema|theatre|museum|zoo|festival|trip)\b/i],
];
export function evIconName(e) {
  if (e.type === 'trip') return 'travel';
  if (e.type === 'meal') return 'food';
  const t = String(e.title || '');
  for (const [name, re] of RULES) if (re.test(t)) return name;
  return 'cal';
}
export const evIcon = (e) => '<span class="eico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + P[evIconName(e)] + '</svg></span>';
