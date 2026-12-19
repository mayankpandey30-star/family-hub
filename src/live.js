// Live updates: when someone in the family changes something, everyone else's screen updates.
//
// The database sends a short note ({ op, table, id, kind }) to one private channel per family,
// "family:<household id>:<live key>" (supabase/live_updates.sql). Supabase checks the signed-in
// person belongs to that family, and has its current key, before letting them listen, so nothing
// reaches other families. The key changes when someone is removed or leaves: the caller then
// calls watchFamily again with the new key (see main.js reloadShared).
// Kept apart from store.js so scripts/isolation-test.mjs can run this exact code.
export function watchFamily(sb, hh, onChange) {
  let ch = null, stopped = false;
  (async () => {
    try { await sb.realtime.setAuth(); } catch (e) {} // send this person's sign-in, so the family check can run
    if (stopped) return;
    ch = sb.channel('family:' + hh.id + ':' + hh.live_key, { config: { private: true } })
      .on('broadcast', { event: 'change' }, (m) => onChange(m.payload))
      .subscribe();
  })();
  return () => { stopped = true; if (ch) sb.removeChannel(ch); };
}
