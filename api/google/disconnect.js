// Forgets this login's Google sign-in and tells Google to revoke it.
import { handler, getUser, loadRefresh, deleteRefresh } from './_lib.js';

export default handler(async (req) => {
  const user = await getUser(req);
  const refresh = await loadRefresh(user.id);
  if (refresh) { try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(refresh), { method: 'POST' }); } catch (e) {} }
  await deleteRefresh(user.id);
  return { ok: true };
});
