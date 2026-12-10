-- Family Hub: a monthly cap on Claude (AI) reads for each family.
-- Paste all of this into Supabase: SQL Editor > New query > Run. Safe to run more than once.
--
-- One row per family per month counts how many times the app asked Claude to read something
-- ("Add anything" and the trip email reader). Only the app's server can read or change it:
-- row level security is on and there are no policies, so the family's own logins can't reset it.

create table if not exists public.ai_usage (
  household_id uuid not null references public.households(id) on delete cascade,
  month text not null,              -- 'YYYY-MM' (UTC)
  calls int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (household_id, month)
);
alter table public.ai_usage enable row level security;

-- Takes one AI read for a family if it is still under the cap. Returns the new count, or -1 when the cap is reached.
create or replace function public.ai_take(p_household uuid, p_month text, p_limit int)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into ai_usage (household_id, month, calls) values (p_household, p_month, 1)
  on conflict (household_id, month) do update set calls = ai_usage.calls + 1, updated_at = now()
    where ai_usage.calls < p_limit
  returning calls into n;
  return coalesce(n, -1);
end $$;

revoke execute on function public.ai_take(uuid, text, int) from public, anon, authenticated;
grant execute on function public.ai_take(uuid, text, int) to service_role;
