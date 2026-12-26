-- M9: create_payment, update_payment, delete_payment, restore_payment.
--
-- The only way to write payments. They follow the expense RPCs:
-- * Any member of the group may record, edit, delete or restore a payment
--   between any two of its members (owner's decision, 2026-12-26). People who
--   haven't joined can't do it themselves, so the two people named on it are
--   not the only ones allowed.
-- * create_payment takes the id the phone generated. A retry of the caller's
--   own save returns the saved payment unchanged, even when two copies arrive
--   together or it has been deleted since. Any other reuse is 23505.
-- * update_payment needs the version the client last saw, and fails with
--   PT409 (HTTP 409) if it changed since. A missing version counts as stale.
-- * Deleting a deleted payment, or restoring a live one, changes nothing.

-- ------------------------------------------------------------ helpers
-- Check who paid whom and how much, for a payment in target_group.
create function private.check_payment_fields(target_group uuid, payer uuid, receiver uuid, amount_paise bigint)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if amount_paise is null or amount_paise <= 0 then
    raise exception 'Amount must be greater than 0.' using errcode = '22023';
  end if;
  if amount_paise > 9007199254740991 then
    raise exception 'That amount is too large.' using errcode = '22023';
  end if;
  -- "for key share" waits for anyone removing this member right now, so the
  -- caller gets these messages rather than a foreign key error.
  perform 1 from public.members where id = payer and group_id = target_group for key share;
  if not found then
    raise exception 'The person paying is not in this group.' using errcode = '22023';
  end if;
  perform 1 from public.members where id = receiver and group_id = target_group for key share;
  if not found then
    raise exception 'The person being paid is not in this group.' using errcode = '22023';
  end if;
  if payer = receiver then
    raise exception 'Choose two different people.' using errcode = '22023';
  end if;
end;
$$;

-- Lock and return a payment the caller may change.
create function private.payment_for_change(target_payment uuid, include_deleted boolean default false)
returns public.payments
language plpgsql
set search_path = ''
as $$
declare
  p public.payments;
begin
  select * into p from public.payments where id = target_payment for update;
  if not found or (p.deleted_at is not null and not include_deleted) then
    raise exception 'This payment no longer exists.' using errcode = 'P0002';
  end if;
  if not private.is_group_member(p.group_id) then
    raise exception 'You are not a member of this group.' using errcode = '42501';
  end if;
  return p;
end;
$$;

revoke execute on function private.check_payment_fields(uuid, uuid, uuid, bigint) from public, anon, authenticated;
revoke execute on function private.payment_for_change(uuid, boolean) from public, anon, authenticated;

-- ------------------------------------------------------------ create_payment
create function public.create_payment(
  group_id uuid, from_member_id uuid, to_member_id uuid, amount_paise bigint,
  payment_id uuid default null, payment_date date default null
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  day date := coalesce(create_payment.payment_date, private.today_in_india());
  p public.payments;
begin
  if not private.is_group_member(create_payment.group_id) then
    raise exception 'You are not a member of this group.' using errcode = '42501';
  end if;
  perform private.check_payment_fields(create_payment.group_id, from_member_id, to_member_id, amount_paise);
  perform private.check_expense_date(day);

  insert into public.payments (id, group_id, from_member_id, to_member_id, amount_paise, payment_date, created_by)
  values (coalesce(create_payment.payment_id, gen_random_uuid()), create_payment.group_id,
          create_payment.from_member_id, create_payment.to_member_id, create_payment.amount_paise, day, uid)
  on conflict (id) do nothing
  returning * into p;

  if p.id is null then
    -- That id exists already: a retry of the caller's own save, or misuse.
    select * into p from public.payments x where x.id = create_payment.payment_id;
    if p.created_by is distinct from uid or p.group_id <> create_payment.group_id then
      raise exception 'That payment id is already in use.' using errcode = '23505';
    end if;
  end if;
  return p;
end;
$$;

-- ------------------------------------------------------------ update_payment
create function public.update_payment(
  payment_id uuid, expected_version integer,
  from_member_id uuid, to_member_id uuid, amount_paise bigint,
  payment_date date default null  -- null keeps the date
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.payments;
begin
  perform private.require_user();
  p := private.payment_for_change(update_payment.payment_id);
  if p.version is distinct from expected_version then
    raise exception 'This was changed by someone else.'
      using errcode = 'PT409', detail = format('current version %s', p.version);
  end if;
  perform private.check_payment_fields(p.group_id, from_member_id, to_member_id, amount_paise);
  if update_payment.payment_date is not null then
    perform private.check_expense_date(update_payment.payment_date);
  end if;

  update public.payments x
  set from_member_id = update_payment.from_member_id,
      to_member_id = update_payment.to_member_id,
      amount_paise = update_payment.amount_paise,
      payment_date = coalesce(update_payment.payment_date, x.payment_date),
      version = x.version + 1,
      updated_at = now()
  where x.id = p.id
  returning * into p;
  return p;
end;
$$;

-- ------------------------------------------------------------ delete / restore (soft)
create function public.delete_payment(payment_id uuid)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.payments;
begin
  perform private.require_user();
  p := private.payment_for_change(delete_payment.payment_id, include_deleted => true);
  if p.deleted_at is null then
    update public.payments x set deleted_at = now(), version = x.version + 1
    where x.id = p.id returning * into p;
  end if;
  return p;
end;
$$;

create function public.restore_payment(payment_id uuid)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.payments;
begin
  perform private.require_user();
  p := private.payment_for_change(restore_payment.payment_id, include_deleted => true);
  if p.deleted_at is not null then
    update public.payments x set deleted_at = null, version = x.version + 1
    where x.id = p.id returning * into p;
  end if;
  return p;
end;
$$;

-- ------------------------------------------------------------ who may call them
revoke execute on function public.create_payment(uuid, uuid, uuid, bigint, uuid, date) from public, anon;
revoke execute on function public.update_payment(uuid, integer, uuid, uuid, bigint, date) from public, anon;
revoke execute on function public.delete_payment(uuid) from public, anon;
revoke execute on function public.restore_payment(uuid) from public, anon;
grant execute on function public.create_payment(uuid, uuid, uuid, bigint, uuid, date) to authenticated;
grant execute on function public.update_payment(uuid, integer, uuid, uuid, bigint, date) to authenticated;
grant execute on function public.delete_payment(uuid) to authenticated;
grant execute on function public.restore_payment(uuid) to authenticated;
