// A monthly cap on Claude reads for each family, so one family (or a stuck page) can't run up the bill.
// Counted in the ai_usage table (supabase/ai_usage.sql), which only this server can change.
//
// Optional Vercel settings: AI_MONTHLY_LIMIT (default 300 reads per family per month) and AI_SORT_LIMIT
// (default 1,000 email sorts per family per month; a sort uses the cheapest model and costs a tiny fraction of a read).
import { HttpError, householdOf } from '../google/_lib.js';

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
export const SORT_LIMIT = Math.max(1, parseInt(process.env.AI_SORT_LIMIT || '', 10) || 1000);
export const AI_LIMIT = Math.max(1, parseInt(process.env.AI_MONTHLY_LIMIT || '', 10) || 300);

// The family this login belongs to. AI reads are always counted against a family.
export async function familyOf(user) {
  const hid = await householdOf(user.id);
  if (!hid) throw new HttpError(403, 'Join or start a family first.');
  return hid;
}

// Takes one read for this family, or refuses once the month's reads are used up.
export async function takeAiRead(householdId) {
  if (!SUPABASE_URL || !SERVICE_KEY) throw new HttpError(500, 'The app isn’t fully set up for AI reading yet. Missing in Vercel: SUPABASE_SERVICE_ROLE_KEY.');
  const month = new Date().toISOString().slice(0, 7);
  const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/ai_take', {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_household: householdId, p_month: month, p_limit: AI_LIMIT }),
  });
  if (!r.ok) throw new HttpError(500, 'Couldn’t check this month’s AI reads. Has supabase/ai_usage.sql been run in Supabase?');
  const used = Number(await r.json());
  if (!(used > 0)) {
    const e = new HttpError(429, 'Your family has used all ' + AI_LIMIT + ' AI reads for this month. They reset on the 1st.');
    e.usage = { used: AI_LIMIT, limit: AI_LIMIT };
    throw e;
  }
  return { used, limit: AI_LIMIT };
}

// Takes one email sort (the email reader's cheap first step) for this family. Sorts have their own monthly
// allowance (ai_take_sort). Until supabase/ai_usage.sql has been run again to add it, a sort counts as a read.
export async function takeAiSort(householdId) {
  if (!SUPABASE_URL || !SERVICE_KEY) throw new HttpError(500, 'The app isn’t fully set up for AI reading yet. Missing in Vercel: SUPABASE_SERVICE_ROLE_KEY.');
  const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/ai_take_sort', {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_household: householdId, p_month: new Date().toISOString().slice(0, 7), p_limit: SORT_LIMIT }),
  });
  if (r.status === 404) return takeAiRead(householdId); // the new function isn't there yet
  if (!r.ok) throw new HttpError(500, 'Couldn’t check this month’s email sorts.');
  const used = Number(await r.json());
  if (!(used > 0)) throw new HttpError(429, 'Your family has used all ' + SORT_LIMIT + ' email sorts for this month. They reset on the 1st.');
  return { used, limit: SORT_LIMIT };
}
