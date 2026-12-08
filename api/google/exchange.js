// Finishes connecting Google: swaps Google's one-time code for a lasting read-only sign-in.
import { handler, getUser, googleToken, saveRefresh, onlyReadOnly, HttpError } from './_lib.js';

export default handler(async (req) => {
  const user = await getUser(req);
  const { code, redirectUri } = req.body || {};
  if (!code || !redirectUri) throw new HttpError(400, 'Missing Google code.');
  const t = await googleToken({ code: String(code), redirect_uri: String(redirectUri), grant_type: 'authorization_code' });
  if (!onlyReadOnly(t.scope)) throw new HttpError(400, 'Google granted more than read-only access, so it wasn’t saved.');
  if (!t.refresh_token) throw new HttpError(400, 'Google didn’t give a lasting sign-in. Please press Connect Google again.');
  await saveRefresh(user.id, t.refresh_token, t.scope || '');
  return { access_token: t.access_token, expires_in: t.expires_in };
});
