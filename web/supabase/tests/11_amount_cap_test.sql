-- Expenses are capped at ₹10 crore (10,000,000,000 paise). Payments: see 10_payment_rpcs_test.sql.
begin;
select plan(12);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'asha@example.com');
insert into public.groups (id, name) values ('10000000-0000-0000-0000-000000000001', 'Goa trip');
insert into public.members (id, group_id, display_name, user_id) values
  ('20000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'Asha', '00000000-0000-0000-0000-00000000000a'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Rahul', null);
-- Saved before there was a cap.
insert into public.expenses (id, group_id, description, payer_member_id, total_paise, split_type) values
  ('30000000-0000-0000-0000-0000000000e2', '10000000-0000-0000-0000-000000000001', 'Old', '20000000-0000-0000-0000-00000000000a', 20000000000, 'unequal');
insert into public.expense_shares (expense_id, group_id, member_id, share_paise) values
  ('30000000-0000-0000-0000-0000000000e2', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 20000000000);

create function pg_temp.g1() returns uuid language sql as $$ select '10000000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.asha() returns uuid language sql as $$ select '20000000-0000-0000-0000-00000000000a'::uuid $$;
create function pg_temp.rahul() returns uuid language sql as $$ select '20000000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.e1() returns uuid language sql as $$ select '30000000-0000-0000-0000-0000000000e1'::uuid $$;
create function pg_temp.old() returns uuid language sql as $$ select '30000000-0000-0000-0000-0000000000e2'::uuid $$;
create function pg_temp.all_on_rahul(paise bigint) returns jsonb language sql as $$ select jsonb_build_object(pg_temp.rahul(), paise) $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000a", "role": "authenticated"}', true);

-- ------------------------------------------------------------ new expenses
select is((public.create_expense(pg_temp.g1(), 'Villa', pg_temp.asha(), 10000000000, 'unequal', pg_temp.all_on_rahul(10000000000), pg_temp.e1())).total_paise,
  10000000000, 'exactly ₹10 crore can be added');
select throws_ok($$select public.create_expense(pg_temp.g1(), 'X', pg_temp.asha(), 10000000001, 'unequal', pg_temp.all_on_rahul(10000000001))$$,
  '22023', 'The most you can enter is ₹10 crore.', 'a paisa more is rejected');
select throws_ok($$select public.create_expense(pg_temp.g1(), 'X', pg_temp.asha(), 9223372036854775807, 'unequal', pg_temp.all_on_rahul(1))$$,
  '22023', 'The most you can enter is ₹10 crore.', 'so is the largest number the database can hold');
select throws_ok($$select public.create_expense(pg_temp.g1(), 'X', pg_temp.asha(), 0, 'unequal', pg_temp.all_on_rahul(0))$$,
  '22023', 'Amount must be greater than 0.', 'zero still has its own message');
select throws_ok($$select public.create_expense(pg_temp.g1(), 'X', pg_temp.asha(), null, 'unequal', pg_temp.all_on_rahul(0))$$,
  '22023', 'Amount must be greater than 0.', 'and so does a missing amount');

-- ------------------------------------------------------------ edits
select throws_ok($$select public.update_expense(pg_temp.e1(), 1, 'Villa', pg_temp.asha(), 10000000001, 'unequal', pg_temp.all_on_rahul(10000000001))$$,
  '22023', 'The most you can enter is ₹10 crore.', 'an edit cannot go over the cap');
select is((public.update_expense(pg_temp.e1(), 1, 'Villa', pg_temp.asha(), 9999999999, 'unequal', pg_temp.all_on_rahul(9999999999))).total_paise,
  9999999999, 'an edit under it is fine');

-- ------------------------------------------------------------ expenses from before the cap
select is((public.delete_expense(pg_temp.old())).total_paise, 20000000000, 'an older, larger expense can be deleted');
select ok((public.restore_expense(pg_temp.old())).deleted_at is null, 'and brought back');
select throws_ok($$select public.update_expense(pg_temp.old(), 3, 'Renamed', pg_temp.asha(), 20000000000, 'unequal', pg_temp.all_on_rahul(20000000000))$$,
  '22023', 'The most you can enter is ₹10 crore.', 'editing it means lowering the amount');
select is((public.update_expense(pg_temp.old(), 3, 'Old', pg_temp.asha(), 5000, 'unequal', pg_temp.all_on_rahul(5000))).total_paise,
  5000::bigint, 'which works');

reset role;
select ok(not has_function_privilege('authenticated', 'private.check_expense_fields(text, bigint, text)', 'execute')
  and not has_function_privilege('authenticated', 'private.check_payment_fields(uuid, uuid, uuid, bigint)', 'execute'),
  'the checks still cannot be called directly');

select * from finish();
rollback;
