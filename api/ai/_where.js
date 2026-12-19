// Where the family is, for every AI read: home, who is away and where until when, and local times.
// The phone works these lines out (src/where.js) from what the family typed or booked, never from the
// phone's location. Here they're only tidied and wrapped, with a note on how to use them.

export function cleanWhere(v) {
  return (Array.isArray(v) ? v : []).slice(0, 20).map((s) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean);
}

export function whereText(lines) {
  if (!lines.length) return '';
  return '<where_everyone_is>\n' + lines.map((l) => '- ' + l).join('\n') + '\n</where_everyone_is>\n' +
    'Use this: jobs at home (collecting, school runs, chores, being in for a delivery) go to someone who is at home then, never to someone away. ' +
    'When someone is in a different time zone, give times for them in their local time if it matters. ' +
    'A flight that lands near home is the way back: the job is getting home from the airport, not leaving home.';
}
