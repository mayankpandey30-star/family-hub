-- Lasting, read-only Google sign-ins, one per Family Hub login.
-- Paste into Supabase: SQL Editor > New query > Run. Safe to run once.
-- Only the app's server functions (using the service role key) can read or write this table:
-- row level security is on and there are no policies, so the app in the browser can't see it.
create table if not exists public.google_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token text not null,
  scope text,
  updated_at timestamptz not null default now()
);
alter table public.google_tokens enable row level security;
revoke all on public.google_tokens from anon, authenticated;
