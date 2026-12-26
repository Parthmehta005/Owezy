-- M9: one expense or payment can be at most ₹10 crore (10,000,000,000 paise).
--
-- Before, the only limit was the largest whole number JavaScript holds exactly,
-- so two amounts near it made a group's balances fail to add up on the phone.
-- core/money.ts has the same limit (MAX_AMOUNT_PAISE); keep the two in step.
--
-- Checked here and not on the tables, so an older, larger expense can still be
-- read, deleted and restored. Shares need no check of their own: they are never
-- negative and must add up to the total. "create or replace" keeps the
-- functions' permissions (nobody can call them directly).

create or replace function private.check_expense_fields(description text, total_paise bigint, split_type text)
returns text  -- the trimmed description
language plpgsql
immutable
set search_path = ''
as $$
declare
  d text := btrim(coalesce(description, ''));
begin
  if d = '' then
    raise exception 'Enter a description.' using errcode = '22023';
  end if;
  if char_length(d) > 100 then
    raise exception 'Descriptions can be at most 100 characters.' using errcode = '22023';
  end if;
  if total_paise is null or total_paise <= 0 then
    raise exception 'Amount must be greater than 0.' using errcode = '22023';
  end if;
  if total_paise > 10000000000 then
    raise exception 'The most you can enter is ₹10 crore.' using errcode = '22023';
  end if;
  if split_type is null or split_type not in ('equal', 'unequal') then
    raise exception 'Split type must be equal or unequal.' using errcode = '22023';
  end if;
  return d;
end;
$$;

create or replace function private.check_payment_fields(target_group uuid, payer uuid, receiver uuid, amount_paise bigint)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if amount_paise is null or amount_paise <= 0 then
    raise exception 'Amount must be greater than 0.' using errcode = '22023';
  end if;
  if amount_paise > 10000000000 then
    raise exception 'The most you can enter is ₹10 crore.' using errcode = '22023';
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
