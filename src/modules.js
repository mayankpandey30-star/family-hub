// Family Hub is made of modules that each family switches on or off (Family > Modules).
// Every module declares the same few things here, and the rest of the app asks this file rather than
// hard-coding tabs: which tabs it owns, what Add anything may create for it, and what the assistant may
// read from it. Planner is the core and is always on. Money and Health are planned and not built yet.
//
// The switches are one shared setting per family (the home-settings record, field `modules`), so the
// whole family sees the same app on every device. A module that is switched off keeps all its data:
// its tabs, Home cards, suggestions and assistant facts are hidden, and switching it back on restores them.

export const MODULES = [
  { id: 'planner', name: 'Planner', always: true, blurb: 'Diary, week, to-dos and the wall board. Every family has this.', tabs: ['today', 'week', 'todos', 'board'], kinds: ['event', 'todo', 'reminder'] },
  { id: 'meals', name: 'Meals', blurb: 'Recipes, meal plans and the shopping list.', tabs: ['meals'], kinds: ['recipe', 'meal', 'grocery'] },
  { id: 'trips', name: 'Trips', blurb: 'Trips found in booking emails, trip plans, to-dos and packing.', tabs: ['trips'], kinds: ['trip', 'booking'] },
  { id: 'school', name: 'School', blurb: 'Term dates, holidays and things that repeat on school days.', tabs: ['school'], kinds: ['school_holiday'] },
  { id: 'house', name: 'House', blurb: 'Renewals, documents, car and home dates, and birthdays (the Vault).', tabs: ['vault'], kinds: ['vault'] },
  { id: 'health', name: 'Health', soon: true, blurb: 'Appointments, medicines, allergies and diets. Works with Meals.' },
  { id: 'money', name: 'Money', soon: true, blurb: 'Statements and receipt photos, spending, bills, budgets and subscriptions.' },
];

// Every tab, in the order the desktop tab row shows them. `mod` is the module that owns it; Home and
// Family belong to the shared layers and are always there.
export const TABS = [
  { view: 'home', label: 'Home' },
  { view: 'today', label: 'Diary', mod: 'planner' },
  { view: 'week', label: 'Week', mod: 'planner' },
  { view: 'school', label: 'School', mod: 'school' },
  { view: 'meals', label: 'Meals', mod: 'meals' },
  { view: 'trips', label: 'Trips', mod: 'trips' },
  { view: 'todos', label: 'To-dos', mod: 'planner' },
  { view: 'vault', label: 'Vault', mod: 'house' },
  { view: 'family', label: 'Family' },
  { view: 'board', label: 'Board view', mod: 'planner', cls: 'boardlink' },
];
// The phone's bottom bar holds four tabs and More. Home, Diary and To-dos always; the fourth is the
// first of these that is switched on, and everything else goes under More.
export const PHONE_FIXED = ['home', 'today', 'todos'];
export const PHONE_FOURTH = ['trips', 'meals', 'school', 'vault'];

const byId = Object.fromEntries(MODULES.map((m) => [m.id, m]));
export const moduleById = (id) => byId[id] || null;

// Which modules are on, from the family's saved switches. Anything not saved yet is on if it's built,
// so a family that has never opened the Modules settings sees the app exactly as before.
export function enabledSet(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return new Set(MODULES.filter((m) => !m.soon && (m.always || s[m.id] !== false)).map((m) => m.id));
}
export const tabOn = (view, on) => { const t = TABS.find((x) => x.view === view); return !!t && (!t.mod || on.has(t.mod)); };
export const kindOn = (kind, on) => { const m = MODULES.find((x) => (x.kinds || []).includes(kind)); return !m || on.has(m.id); };
export function phoneTabs(on) {
  const fourth = PHONE_FOURTH.find((v) => tabOn(v, on));
  const bar = [...PHONE_FIXED, ...(fourth ? [fourth] : [])];
  const more = TABS.filter((t) => !bar.includes(t.view) && tabOn(t.view, on)).map((t) => t.view);
  return { bar, more };
}
