-- update_expense: a call with no version (null) is now a conflict (PT409).
-- `version <> null` is null, which `if` treats as false, so such a call used to
-- skip the check and overwrite someone else's edit. The app always sends one.
--
-- Only the version comparison changes. `create or replace` with the same
-- arguments keeps the function's grants.
create or replace function public.update_expense(
  expense_id uuid, expected_version integer,
  description text, payer_member_id uuid, total_paise bigint, split_type text, shares jsonb,
  expense_date date default null
)
returns public.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.expenses;
  d text;
begin
  perform private.require_user();
  e := private.expense_for_change(update_expense.expense_id);
  if e.version is distinct from expected_version then
    raise exception 'This was changed by someone else.'
      using errcode = 'PT409', detail = format('current version %s', e.version);
  end if;
  d := private.check_expense_fields(description, total_paise, split_type);
  if update_expense.expense_date is not null then
    perform private.check_expense_date(update_expense.expense_date);
  end if;

  update public.expenses x
  set description = d,
      payer_member_id = update_expense.payer_member_id,
      total_paise = update_expense.total_paise,
      split_type = update_expense.split_type,
      expense_date = coalesce(update_expense.expense_date, x.expense_date),
      version = x.version + 1,
      updated_at = now()
  where x.id = e.id
  returning * into e;

  perform private.write_shares(e.id, e.group_id, e.payer_member_id, e.total_paise, shares);
  return e;
end;
$$;
