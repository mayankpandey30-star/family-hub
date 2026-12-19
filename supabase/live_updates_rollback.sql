-- Undo supabase/live_updates.sql (REV-18). WARNING: this brings back the cross-family
-- delete leak. Use only as a short stop-gap, together with reverting the app change.
drop trigger if exists tell_family on public.items;
drop trigger if exists tell_family on public.households;
drop function if exists public.tell_family();
drop policy if exists "family members hear their family" on realtime.messages;
drop function if exists public.can_hear_family_topic();
alter table public.households drop column if exists live_key;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'items') then
    alter publication supabase_realtime add table public.items;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'households') then
    alter publication supabase_realtime add table public.households;
  end if;
end $$;
