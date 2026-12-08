// Gives the signed-in person a fresh hour-long, read-only Google access token.
import { handler, getUser, googleToken, loadRefresh, deleteRefresh, HttpError } from './_lib.js';

export default handler(async (req) => {
  const user = await getUser(req);
  const refresh = await loadRefresh(user.id);
  if (!refresh) throw new HttpError(404, 'Google isn’t connected for this login.');
  try {
    const t = await googleToken({ refresh_token: refresh, grant_type: 'refresh_token' });
    return { access_token: t.access_token, expires_in: t.expires_in };
  } catch (e) {
    if (e.google === 'invalid_grant') { await deleteRefresh(user.id); throw new HttpError(404, 'Google needs connecting again.'); }
    throw e;
  }
});
