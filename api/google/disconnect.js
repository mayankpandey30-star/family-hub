// Forgets one Google account and tells Google to revoke its sign-in.
// Anyone in the family can disconnect a family account; only the owner can disconnect their own.
import { handler, getUser, ownersFor, listAccounts, deleteAccount, emailUsedElsewhere, HttpError } from './_lib.js';

export default handler(async (req) => {
  const user = await getUser(req);
  const { id } = req.body || {};
  if (!id) throw new HttpError(400, 'Which Google account?');
  const row = (await listAccounts(await ownersFor(user.id))).find((a) => a.id === id);
  if (!row) throw new HttpError(404, 'That Google account isn’t connected.');
  // Revoking in Google would cut off every copy of that account, so only do it for the last one.
  if (!(await emailUsedElsewhere(row.id, row.email))) try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(row.refresh_token), { method: 'POST' }); } catch (e) {}
  await deleteAccount(row.id);
  return { ok: true };
});
