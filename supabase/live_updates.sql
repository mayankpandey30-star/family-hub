-- REV-18: keep live updates inside each family.
-- Paste into Supabase: SQL Editor > New query > Run. Safe to run more than once.
--
-- Before: the app listened to raw table changes. Supabase can't filter or permission-check
-- DELETE changes, so every signed-in person, in every family, was told about every delete,
-- including the family's id and the item's id (like "meal-2026-12-10").
--
-- After: the database itself sends a short "something changed" note to one private channel
-- per family, "family:<household id>:<live key>". Supabase only lets someone listen to that
-- channel if they belong to that family and give its current key (the policy below), and
-- nobody can send to it from the app. The key is renewed when someone is removed or leaves
-- (membership.sql), which moves the family to a fresh channel so they stop hearing it at once.
-- The raw table changes are switched off, so old copies of the app can't leak either
-- (they fall back to their 2-minute refresh until they update).
--
-- Undo: supabase/live_updates_rollback.sql (it brings the leak back, so only as a stop-gap).

-- 1. Stop broadcasting raw table changes.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'items') then
    alter publication supabase_realtime drop table public.items;
  end if;
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'households') then
    alter publication supabase_realtime drop table public.households;
  end if;
end $$;

-- 2. Each family's live-update key. Members can read it (with the rest of the family row).
alter table public.households add column if not exists live_key text not null default replace(gen_random_uuid()::text, '-', '');

-- 3. Tell the family's private channel when its items or family details change.
--    The note says only what happened (add/change/delete), to which table, and the item id.
create or replace function public.tell_family() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rec jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  note jsonb := jsonb_build_object('op', tg_op, 'table', tg_table_name,
    'id', case when tg_table_name = 'items' then rec->>'id' end,
    'kind', rec->>'kind');
  topics text[];
  t text;
begin
  begin
    if tg_table_name = 'households' then
      -- Family details changed. If the live key changed, tell the old channel too, so members
      -- still on it reload and move across.
      topics := array['family:' || (rec->>'id') || ':' || (rec->>'live_key')];
      if tg_op = 'UPDATE' and old.live_key is distinct from new.live_key then
        topics := topics || ('family:' || old.id || ':' || old.live_key);
      end if;
    else
      select array_agg('family:' || h.id || ':' || h.live_key) into topics
        from households h
        where h.id::text in (rec->>'household_id', case when tg_op = 'UPDATE' then to_jsonb(old)->>'household_id' end);
    end if;
    foreach t in array coalesce(topics, '{}') loop
      perform realtime.send(note, 'change', t, true);
    end loop;
  exception when others then
    raise warning 'Family Hub live update not sent: %', sqlerrm; -- never block the save itself
  end;
  return null;
end $$;
revoke execute on function public.tell_family() from public, anon, authenticated;

drop trigger if exists tell_family on public.items;
create trigger tell_family after insert or update or delete on public.items
  for each row execute function public.tell_family();
drop trigger if exists tell_family on public.households;
create trigger tell_family after update or delete on public.households
  for each row execute function public.tell_family();

-- 4. Only members of a family may listen to "family:<its id>". No one may send from the app.
create or replace function public.can_hear_family_topic() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare t text := realtime.topic(); hid uuid;
begin
  if t is null or t !~ '^family:[0-9a-f-]{36}:[0-9a-f]{32}$' then return false; end if;
  hid := split_part(t, ':', 2)::uuid;
  return public.is_member(hid)
    and exists (select 1 from households where id = hid and live_key = split_part(t, ':', 3));
end $$;
revoke execute on function public.can_hear_family_topic() from public, anon;
grant execute on function public.can_hear_family_topic() to authenticated;

drop policy if exists "family members hear their family" on realtime.messages;
create policy "family members hear their family" on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and public.can_hear_family_topic());
