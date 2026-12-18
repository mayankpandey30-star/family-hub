// Projects (Planner): a named goal with its own to-dos, a target date, notes and progress, such as
// "Redo the garden" or "Eli's birthday party".
//
// A project is an items record (kind events, type project). It has no `date`, so it never shows on the
// calendar itself: { id, type: 'project', title, target: 'YYYY-MM-DD' or '', who: [], notes, done, created }.
// Its to-dos are ordinary to-dos with `project: <id>`, the same pattern as trip to-dos, so they show in
// To-dos too and ticking one anywhere ticks it everywhere. Progress is worked out from them.
//
// Gaps are the assistant's part: plain rules on the device that spot a project drifting and say what to
// do about it. They show under "Worth thinking about" on Home and on the project's own page.

const DAY = 864e5;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const daysTo = (from, to) => Math.round((parse(to) - parse(from)) / DAY);

export const isProject = (e) => !!e && e.type === 'project';
export const projectTodos = (p, todos) => todos.filter((t) => t.project === p.id);

export function progress(p, todos) {
  const l = projectTodos(p, todos), done = l.filter((t) => t.done).length;
  return { total: l.length, done, open: l.length - done, pct: l.length ? Math.round((done / l.length) * 100) : 0 };
}

// "in 12 days", "today", "3 days late". td is today's YYYY-MM-DD.
export function targetWhen(p, td) {
  if (!p.target) return '';
  const n = daysTo(td, p.target);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n > 1) return 'in ' + n + ' days';
  return -n === 1 ? '1 day late' : -n + ' days late';
}

// Active projects first by target date (no date last), then by when they were made.
export const projectSort = (a, b) => (a.target || '9999').localeCompare(b.target || '9999') || (a.created || 0) - (b.created || 0);

// What needs the family's attention on a project, each with a recommendation.
// Returns [{ key, rule, title, sub, sort }]. Keys change when the facts behind them change, so a gap
// the family dismissed comes back only if things move on (a new target date, more undated to-dos).
export function projectGaps(p, todos, td, now = Date.now()) {
  if (!isProject(p) || p.done) return [];
  const l = projectTodos(p, todos), open = l.filter((t) => !t.done), pr = progress(p, todos), out = [];
  const name = p.title || 'This project';
  const n = p.target ? daysTo(td, p.target) : null;
  if (!l.length) {
    if (now - (p.created || 0) > DAY) out.push({ key: 'proj:' + p.id + ':steps', rule: 'steps', sort: p.target || td, title: name + ' has no steps yet', sub: 'Break it into two or three to-dos so it gets going. The first one can be small.' });
    return out;
  }
  if (!open.length) {
    out.push({ key: 'proj:' + p.id + ':finished:' + pr.total, rule: 'finished', sort: td, title: 'Everything on ' + name + ' is done', sub: 'Mark the project finished, or add what’s left.' });
    return out;
  }
  if (n !== null && n < 0) {
    out.push({ key: 'proj:' + p.id + ':late:' + p.target, rule: 'late', sort: td, title: name + ' is past its target date', sub: open.length + (open.length === 1 ? ' to-do is' : ' to-dos are') + ' left. Pick a new date that works, or mark it finished.' });
    return out;
  }
  const undated = open.filter((t) => !t.due);
  if (n !== null && n <= 21 && undated.length) {
    out.push({ key: 'proj:' + p.id + ':undated:' + p.target + ':' + undated.length, rule: 'undated', sort: p.target, title: name + ': ' + undated.length + (undated.length === 1 ? ' to-do has' : ' to-dos have') + ' no date', sub: 'The target is ' + targetWhen(p, td) + '. Give each one a day before then so nothing is left to the last minute.' });
  }
  const after = n !== null ? open.filter((t) => t.due && t.due > p.target) : [];
  if (after.length) {
    out.push({ key: 'proj:' + p.id + ':after:' + p.target + ':' + after.length, rule: 'after', sort: p.target, title: name + ': ' + after.length + (after.length === 1 ? ' to-do is' : ' to-dos are') + ' due after the target', sub: 'Bring them forward, or move the target date.' });
  }
  // Nothing ticked or added for two weeks while there is still work to do.
  const lastMove = Math.max(p.created || 0, ...l.map((t) => Math.max(t.created || 0, t.doneAt || 0)));
  if (lastMove && now - lastMove > 14 * DAY && !out.length) {
    const next = open.slice().sort((a, b) => (a.due || '9').localeCompare(b.due || '9'))[0];
    out.push({ key: 'proj:' + p.id + ':stalled:' + Math.floor(lastMove / DAY), rule: 'stalled', sort: td, title: name + ' hasn’t moved for two weeks', sub: 'Next up: ' + next.text + '. Give it a day this week?' });
  }
  return out;
}
