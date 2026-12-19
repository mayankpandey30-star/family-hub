// Family Hub is made of modules that each family switches on or off (Family > Modules).
// Every module declares the same few things here, and the rest of the app asks this file rather than
// hard-coding tabs: which tabs it owns, what Add anything may create for it, and what the assistant may
// read from it. Planner is the core and is always on. Money and Health are planned and not built yet.
//
// The switches are one shared setting per family (the home-settings record, field `modules`), so the
// whole family sees the same app on every device. A module that is switched off keeps all its data:
// its tabs, Home cards, suggestions and assistant facts are hidden, and switching it back on restores them.

export const MODULES = [
  { id: 'planner', name: 'Planner', always: true, blurb: 'Diary, week, to-dos, projects and the wall board. Every family has this.', tabs: ['today', 'week', 'todos', 'projects', 'board'], kinds: ['project', 'event', 'todo', 'reminder'] },
  { id: 'meals', name: 'Meals', blurb: 'Recipes, meal plans and the shopping list.', tabs: ['meals'], kinds: ['recipe', 'meal', 'grocery'] },
  { id: 'trips', name: 'Trips', blurb: 'Trips found in booking emails, trip plans, to-dos and packing.', tabs: ['trips'], kinds: ['trip', 'booking'] },
  { id: 'school', name: 'School', blurb: 'Term dates, holidays and things that repeat on school days.', tabs: ['school'], kinds: ['school_holiday'] },
  { id: 'house', name: 'House', blurb: 'Renewals, documents, car and home dates, and check-ups (what was the Vault).', tabs: ['house'], kinds: ['vault'] },
  { id: 'health', name: 'Health', soon: true, blurb: 'Appointments, medicines, allergies and diets. Works with Meals.' },
  { id: 'money', name: 'Money', soon: true, blurb: 'Statements and receipt photos, spending, bills, budgets and subscriptions.' },
];

// The top-level tabs: one per module, plus Home and Family from the shared layers. `views` are the
// screens inside it (Planner holds Diary, Week, To-dos, Projects and the wall board).
export const NAV = [
  { id: 'home', label: 'Home', views: ['home'] },
  { id: 'planner', label: 'Planner', mod: 'planner', views: ['today', 'week', 'todos', 'projects', 'board'] },
  { id: 'meals', label: 'Meals', mod: 'meals', views: ['meals'] },
  { id: 'trips', label: 'Trips', mod: 'trips', views: ['trips'] },
  { id: 'school', label: 'School', mod: 'school', views: ['school'] },
  { id: 'house', label: 'House', mod: 'house', views: ['house'] },
  // Planned modules show as greyed-out tabs with a "coming soon" page, so the family can see what's on the way.
  { id: 'health', label: 'Health', mod: 'health', soon: true, views: ['health'] },
  { id: 'money', label: 'Money', mod: 'money', soon: true, views: ['money'] },
  { id: 'family', label: 'Family', views: ['family'] },
];
export const PLANNER_VIEWS = [['today', 'Diary'], ['week', 'Week'], ['todos', 'To-dos'], ['projects', 'Projects'], ['board', 'Board view']];
// Old addresses that still work: #vault is the House tab now.
export const ALIAS = { vault: 'house' };
// Planner screens that show the Diary / Week / To-dos / Projects switcher and are remembered as the last one used.
export const PLANNER_STRIP = ['today', 'week', 'todos', 'projects'];
export const navOf = (view) => NAV.find((n) => n.views.includes(view)) || null;
const byId = Object.fromEntries(MODULES.map((m) => [m.id, m]));
export const moduleById = (id) => byId[id] || null;

// Which modules are on, from the family's saved switches. Anything not saved yet is on if it's built,
// so a family that has never opened the Modules settings sees the app exactly as before.
export function enabledSet(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return new Set(MODULES.filter((m) => !m.soon && (m.always || s[m.id] !== false)).map((m) => m.id));
}
export const tabOn = (view, on) => { const n = navOf(view); return !!n && (!n.mod || n.soon || on.has(n.mod)); };
// The tabs to show: Home, Family, the modules that are on, and the greyed-out ones still to come.
export const navsOn = (on) => NAV.filter((n) => !n.mod || n.soon || on.has(n.mod));
// A birthday or anniversary belongs to Family, so Add anything can always add one.
export const kindOn = (kind, on) => { const m = MODULES.find((x) => (x.kinds || []).includes(kind)); return !m || on.has(m.id); };
// The phone's bottom bar: Home, Planner and the first two other modules that are on, then More.
export function phoneTabs(on) {
  const navs = navsOn(on);
  const bar = navs.filter((n) => n.id === 'home' || n.id === 'planner').concat(navs.filter((n) => n.mod && !n.soon && n.id !== 'planner').slice(0, 2));
  return { bar: bar.map((n) => n.id), more: navs.filter((n) => !bar.includes(n)).map((n) => n.id) };
}
