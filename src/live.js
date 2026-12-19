// Live updates: when someone in the family changes something, everyone else's screen updates.
//
// The database sends a short note ({ op, table, id, kind }) to one private channel per family,
// "family:<household id>" (supabase/live_updates.sql). Supabase checks the signed-in person
// belongs to that family before letting them listen, so nothing reaches other families.
// Kept apart from store.js so scripts/isolation-test.mjs can run this exact code.
export function watchFamily(sb, hid, onChange) {
  let ch = null, stopped = false;
  (async () => {
    try { await sb.realtime.setAuth(); } catch (e) {} // send this person's sign-in, so the family check can run
    if (stopped) return;
    ch = sb.channel('family:' + hid, { config: { private: true } })
      .on('broadcast', { event: 'change' }, (m) => onChange(m.payload))
      .subscribe();
  })();
  return () => { stopped = true; if (ch) sb.removeChannel(ch); };
}
