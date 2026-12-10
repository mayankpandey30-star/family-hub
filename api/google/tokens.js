// Gives the signed-in person a fresh hour-long, read-only access token for every Google account they
// can use: their own accounts, and their family's shared ones.
import { handler, getUser, googleToken, ownersFor, listAccounts, deleteAccount, setAccountEmail } from './_lib.js';

async function profileEmail(accessToken) {
  try {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: 'Bearer ' + accessToken } });
    if (!r.ok) return '';
    return String((await r.json()).emailAddress || '').toLowerCase();
  } catch (e) { return ''; }
}

export default handler(async (req) => {
  const user = await getUser(req);
  const rows = await listAccounts(await ownersFor(user.id));
  const out = await Promise.all(rows.map(async (row) => {
    try {
      const t = await googleToken({ refresh_token: row.refresh_token, grant_type: 'refresh_token' });
      let email = row.email;
      if (!email) {
        // Saved before accounts had names: look the address up once and remember it.
        email = await profileEmail(t.access_token);
        if (email && !(await setAccountEmail(row.id, email))) { await deleteAccount(row.id); return null; } // already saved under its name
      }
      return { id: row.id, email, shared: row.owner.startsWith('h:'), access_token: t.access_token, expires_in: t.expires_in };
    } catch (e) {
      if (e.google === 'invalid_grant') await deleteAccount(row.id); // access was removed in Google; forget it
      return null;
    }
  }));
  return { accounts: out.filter(Boolean) };
});
