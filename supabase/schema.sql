-- Family Hub database. Paste all of this into Supabase: SQL Editor > New query > Run.
-- Safe to run once on a new project.
--
-- How it works:
--   households       one row per family: its name, the people and colours, and an invite code
--   household_users  which login belongs to which family
--   items            every event, to-do and reminder (kind = events | todos | reminders)
-- Row level security means a signed-in person can only ever see or change their own family's rows.

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Our family',
  members jsonb not null default '[]'::jsonb,
  invite_code text not null unique default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
  created_at timestamptz not null default now()
);

create table public.household_users (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index household_users_user on public.household_users(user_id);

create table public.items (
  household_id uuid not null references public.households(id) on delete cascade,
  id text not null,
  kind text not null check (kind in ('events', 'todos', 'reminders')),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (household_id, id)
);

alter table public.households enable row level security;
alter table public.household_users enable row level security;
alter table public.items enable row level security;

create or replace function public.is_member(hid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from household_users where household_id = hid and user_id = auth.uid());
$$;

create policy "see my memberships" on public.household_users
  for select to authenticated using (user_id = auth.uid());

create policy "see my family" on public.households
  for select to authenticated using (public.is_member(id));
create policy "edit my family" on public.households
  for update to authenticated using (public.is_member(id)) with check (public.is_member(id));

create policy "see family items" on public.items
  for select to authenticated using (public.is_member(household_id));
create policy "add family items" on public.items
  for insert to authenticated with check (public.is_member(household_id));
create policy "change family items" on public.items
  for update to authenticated using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy "delete family items" on public.items
  for delete to authenticated using (public.is_member(household_id));

-- Start a new family and join it.
create or replace function public.create_household(p_name text, p_members jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'Please sign in first.'; end if;
  if exists (select 1 from household_users where user_id = auth.uid()) then
    raise exception 'You''re already in a family.';
  end if;
  insert into households (name, members)
    values (coalesce(nullif(trim(p_name), ''), 'Our family'), coalesce(p_members, '[]'::jsonb))
    returning id into hid;
  insert into household_users (household_id, user_id) values (hid, auth.uid());
  return hid;
end $$;

-- Join an existing family with its invite code.
create or replace function public.join_household(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'Please sign in first.'; end if;
  select id into hid from households where invite_code = upper(trim(p_code));
  if hid is null then raise exception 'That invite code didn''t match a family. Check it and try again.'; end if;
  insert into household_users (household_id, user_id) values (hid, auth.uid()) on conflict do nothing;
  return hid;
end $$;

revoke execute on function public.create_household(text, jsonb) from public, anon;
revoke execute on function public.join_household(text) from public, anon;
grant execute on function public.create_household(text, jsonb) to authenticated;
grant execute on function public.join_household(text) to authenticated;

-- Live updates: when one person changes something, everyone else in that family sees it.
-- Run supabase/live_updates.sql next. It sends changes to a private channel per family.
-- (Don't add items or households to the supabase_realtime publication: Supabase can't
-- permission-check deletes there, so every family would hear about every delete.)
