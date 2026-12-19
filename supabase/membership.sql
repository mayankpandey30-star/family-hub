-- REV-20: change the invite code, remove someone, leave a family.
-- Paste into Supabase: SQL Editor > New query > Run. Safe to run more than once.
--
-- Before: the invite code never changed, anyone holding it could join, nobody could be
-- removed or leave, and any member could set the code to anything by editing the family row.
--
-- After:
--   family_logins(family)        who is signed in to the family (email, joined date)
--   rotate_invite_code(family)   new random code; the old one stops working at once
--   remove_member(family, login) takes that login out of the family and changes the code,
--                                so they can't just join again with the code they know, and
--                                the live-update key, so their open connections go quiet
--   leave_household(family)      takes yourself out (not if you're the last one: the family's
--                                data would have nobody left; deleting a family is REV-39).
--                                Also changes the code and the live-update key.
-- Once someone is out, row level security stops them reading or changing anything of the
-- family's, the server functions stop treating them as a member (family Google accounts,
-- AI reading), and the live-update channel (live_updates.sql) won't let them listen.
-- Members can still rename the family and edit the people list, but not the invite code.
--
-- Undo: supabase/membership_rollback.sql

create extension if not exists pgcrypto;

-- A random 8-character code without look-alike letters (no 0/O, 1/I/L).
create or replace function public.new_invite_code() returns text
language plpgsql volatile set search_path = public, extensions as $$
declare
  abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  b bytea := gen_random_bytes(8);
  out text := '';
begin
  for i in 0..7 loop out := out || substr(abc, 1 + (get_byte(b, i) % length(abc)), 1); end loop;
  return out;
end $$;
revoke execute on function public.new_invite_code() from public, anon, authenticated;

-- Members can't write the invite code, live key (or the id) directly any more.
revoke update on public.households from authenticated;
grant update (name, members) on public.households to authenticated;

create or replace function public.family_logins(p_household uuid)
returns table (user_id uuid, email text, joined_at timestamptz, is_me boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'You''re not in that family.'; end if;
  return query
    select hu.user_id, u.email::text, hu.joined_at, hu.user_id = auth.uid()
    from household_users hu join auth.users u on u.id = hu.user_id
    where hu.household_id = p_household
    order by hu.joined_at;
end $$;

-- New invite code, and (after someone is removed or leaves) a new live-update key.
-- Only called by the functions below. The new live key moves the family to a fresh private
-- channel, so whoever went stops hearing live updates at once, even on an open connection.
drop function if exists public.renew_family_codes(uuid);
create or replace function public.renew_family_codes(p_household uuid, p_new_live_key boolean)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare code text;
begin
  loop
    code := public.new_invite_code();
    begin
      update households set invite_code = code,
        live_key = case when p_new_live_key then replace(gen_random_uuid()::text, '-', '') else live_key end
        where id = p_household;
      exit;
    exception when unique_violation then -- try another code
    end;
  end loop;
  return code;
end $$;
revoke execute on function public.renew_family_codes(uuid, boolean) from public, anon, authenticated;

create or replace function public.rotate_invite_code(p_household uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'You''re not in that family.'; end if;
  return public.renew_family_codes(p_household, false);
end $$;

create or replace function public.remove_member(p_household uuid, p_user uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'You''re not in that family.'; end if;
  if p_user = auth.uid() then raise exception 'To take yourself out, use Leave this family.'; end if;
  delete from household_users where household_id = p_household and user_id = p_user;
  if not found then raise exception 'That person isn''t in this family any more.'; end if;
  return public.renew_family_codes(p_household, true); -- the new code, so the family can share it
end $$;

create or replace function public.leave_household(p_household uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'You''re not in that family.'; end if;
  if (select count(*) from household_users where household_id = p_household) <= 1 then
    raise exception 'You''re the only one in this family, so you can''t leave it. Invite someone else first.';
  end if;
  delete from household_users where household_id = p_household and user_id = auth.uid();
  perform public.renew_family_codes(p_household, true); -- the code you know stops working
end $$;

revoke execute on function public.family_logins(uuid) from public, anon;
revoke execute on function public.rotate_invite_code(uuid) from public, anon;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
revoke execute on function public.leave_household(uuid) from public, anon;
grant execute on function public.family_logins(uuid) to authenticated;
grant execute on function public.rotate_invite_code(uuid) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.leave_household(uuid) to authenticated;

-- Tell the family's live channel when someone joins, leaves or is removed, so screens update
-- (and a removed person's app notices straight away). Needs live_updates.sql (REV-18) first.
do $$ begin
  if to_regproc('public.tell_family') is not null then
    drop trigger if exists tell_family on public.household_users;
    create trigger tell_family after insert or delete on public.household_users
      for each row execute function public.tell_family();
  end if;
end $$;
