-- REV-18: keep live updates inside each family.
-- Paste into Supabase: SQL Editor > New query > Run. Safe to run more than once.
--
-- Before: the app listened to raw table changes. Supabase can't filter or permission-check
-- DELETE changes, so every signed-in person, in every family, was told about every delete,
-- including the family's id and the item's id (like "meal-2026-12-10").
--
-- After: the database itself sends a short "something changed" note to one private channel
-- per family, "family:<household id>". Supabase only lets someone listen to that channel if
-- they belong to that family (the policy below), and nobody can send to it from the app.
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

-- 2. Tell the family's private channel when its items or family details change.
--    The note says only what happened (add/change/delete), to which table, and the item id.
create or replace function public.tell_family() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rec jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  hid text := coalesce(rec->>'household_id', rec->>'id');
  note jsonb := jsonb_build_object('op', tg_op, 'table', tg_table_name,
    'id', case when tg_table_name = 'items' then rec->>'id' end,
    'kind', rec->>'kind');
  old_hid text := case when tg_op = 'UPDATE' then coalesce(to_jsonb(old)->>'household_id', to_jsonb(old)->>'id') end;
begin
  begin
    perform realtime.send(note, 'change', 'family:' || hid, true);
    if old_hid is not null and old_hid <> hid then
      perform realtime.send(note, 'change', 'family:' || old_hid, true);
    end if;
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

-- 3. Only members of a family may listen to "family:<its id>". No one may send from the app.
create or replace function public.can_hear_family_topic() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare t text := realtime.topic(); hid uuid;
begin
  if t is null or t not like 'family:%' then return false; end if;
  begin hid := substr(t, 8)::uuid; exception when others then return false; end;
  return public.is_member(hid);
end $$;
revoke execute on function public.can_hear_family_topic() from public, anon;
grant execute on function public.can_hear_family_topic() to authenticated;

drop policy if exists "family members hear their family" on realtime.messages;
create policy "family members hear their family" on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and public.can_hear_family_topic());
