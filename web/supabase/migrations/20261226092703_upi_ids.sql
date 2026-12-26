-- M9: an optional UPI ID per user, so the people they split with can pay them.
--
-- Who can see it (owner's decision, 2026-12-26): only people who share a group
-- with you. Like the photo (members.avatar_url), it is copied by trigger to
-- your row in each group, which only that group's members can read, and is
-- cleared from it when you leave. The invite preview doesn't show it.
--
-- Written only through set_upi_id: users have no column grant on either copy.

alter table public.profiles
  add column upi_id text
    check (upi_id is null or (upi_id ~ '^[a-z0-9._-]{2,}@[a-z][a-z0-9]{1,63}$' and char_length(upi_id) <= 255));
comment on column public.profiles.upi_id is
  'The user''s UPI ID (name@bank, lower case), or null. Set with set_upi_id. Same format as core/upi.ts.';

alter table public.members add column upi_id text;
comment on column public.members.upi_id is
  'UPI ID of the signed-in user behind this member, or null. Copied from profiles by triggers only.';

-- Whenever a member row gains, changes or loses its user (create group, join
-- as new, claim a name, leave), its UPI ID follows. "for no key update" makes
-- a join wait for a set_upi_id by the same user that is still running, and the
-- other way round, so the copy can't end up out of date.
create function private.sync_member_upi_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.upi_id := null;
  if new.user_id is not null then
    select p.upi_id into new.upi_id from public.profiles p where p.id = new.user_id for no key update;
  end if;
  return new;
end;
$$;
revoke execute on function private.sync_member_upi_id() from public, anon, authenticated;

create trigger members_sync_upi_id
  before insert or update of user_id on public.members
  for each row execute function private.sync_member_upi_id();

-- Set the caller's UPI ID, or remove it with null or blank text. Returns it as
-- stored. An RPC and not a column grant because the policy for updating a
-- profile also checks last_group_id, which fails for someone who has left
-- that group.
create function public.set_upi_id(new_upi_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  cleaned text := nullif(lower(btrim(coalesce(new_upi_id, ''))), '');
begin
  if cleaned is not null and (cleaned !~ '^[a-z0-9._-]{2,}@[a-z][a-z0-9]{1,63}$' or char_length(cleaned) > 255) then
    raise exception 'Enter a UPI ID like asha@okaxis.' using errcode = '22023';
  end if;
  update public.profiles set upi_id = cleaned where id = uid;
  if not found then
    raise exception 'Your profile was not found.' using errcode = 'P0002';
  end if;
  update public.members set upi_id = cleaned where user_id = uid;
  return cleaned;
end;
$$;
revoke execute on function public.set_upi_id(text) from public, anon;
grant execute on function public.set_upi_id(text) to authenticated;
