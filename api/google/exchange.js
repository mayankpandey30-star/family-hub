// Finishes connecting a Google account: swaps Google's one-time code for a lasting read-only sign-in.
// shared: true saves it as the FAMILY account everyone in this family sees; otherwise it is this login's own.
import { handler, getUser, googleToken, onlyReadOnly, householdOf, saveAccount, emailFromIdToken, HttpError } from './_lib.js';

export default handler(async (req) => {
  const user = await getUser(req);
  const { code, redirectUri, shared } = req.body || {};
  if (!code || !redirectUri) throw new HttpError(400, 'Missing Google code.');
  let owner = 'u:' + user.id;
  if (shared) {
    const hid = await householdOf(user.id);
    if (!hid) throw new HttpError(400, 'Join or create your family first, then connect the family Google account.');
    owner = 'h:' + hid;
  }
  const t = await googleToken({ code: String(code), redirect_uri: String(redirectUri), grant_type: 'authorization_code' });
  if (!onlyReadOnly(t.scope)) throw new HttpError(400, 'Google granted more than read-only access, so it wasn’t saved.');
  if (!t.refresh_token) throw new HttpError(400, 'Google didn’t give a lasting sign-in. Please press Connect again.');
  const email = emailFromIdToken(t.id_token);
  const row = await saveAccount({ owner, connectedBy: user.id, email, refreshToken: t.refresh_token, scope: t.scope });
  return { id: row?.id, email, shared: !!shared };
});
