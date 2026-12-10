-- Several Google accounts per family (read-only).
-- Paste into Supabase: SQL Editor > New query > Run. Safe to run more than once.
--
-- Each row is one lasting, read-only Google sign-in (a refresh token):
--   owner 'h:<household id>'  a FAMILY account: everyone signed in to that family sees it
--   owner 'u:<user id>'       someone's OWN account: only that login sees it
-- Only the app's server functions (using the service role key) can read or write this table:
-- row level security is on and there are no policies, so the app in the browser can't see it.
create extension if not exists pgcrypto;

create table if not exists public.google_accounts (
  id uuid primary key default gen_random_uuid(),
  owner text not null check (owner ~ '^[hu]:'),
  connected_by uuid references auth.users(id) on delete set null,
  email text not null default '',
  refresh_token text not null,
  scope text,
  updated_at timestamptz not null default now(),
  unique (owner, email)
);
alter table public.google_accounts enable row level security;
revoke all on public.google_accounts from anon, authenticated;

-- Bring across the Google sign-ins saved before (one per login), as each person's own account.
do $$
begin
  if to_regclass('public.google_tokens') is not null then
    insert into public.google_accounts (owner, connected_by, email, refresh_token, scope, updated_at)
    select 'u:' || user_id, user_id, '', refresh_token, scope, updated_at from public.google_tokens
    on conflict (owner, email) do nothing;
  end if;
end $$;
