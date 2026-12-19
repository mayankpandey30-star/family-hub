-- Undo supabase/membership.sql (REV-20). People already removed stay removed.
drop trigger if exists tell_family on public.household_users;
drop function if exists public.leave_household(uuid);
drop function if exists public.remove_member(uuid, uuid);
drop function if exists public.rotate_invite_code(uuid);
drop function if exists public.renew_family_codes(uuid, boolean);
drop function if exists public.family_logins(uuid);
drop function if exists public.new_invite_code();
grant update on public.households to authenticated;
