-- create_payment, update_payment, delete_payment, restore_payment.
begin;
select plan(87);

-- Asha and Dev are in group 1 (with placeholders Rahul and Neha), and Asha is
-- also in group 3; Bilal is in group 2.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'asha@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'bilal@example.com'),
  ('00000000-0000-0000-0000-00000000000d', 'dev@example.com');
insert into public.groups (id, name) values
  ('10000000-0000-0000-0000-000000000001', 'Goa trip'),
  ('10000000-0000-0000-0000-000000000002', 'Flatmates'),
  ('10000000-0000-0000-0000-000000000003', 'Office');
insert into public.members (id, group_id, display_name, user_id) values
  ('20000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'Asha', '00000000-0000-0000-0000-00000000000a'),
  ('20000000-0000-0000-0000-00000000000d', '10000000-0000-0000-0000-000000000001', 'Dev', '00000000-0000-0000-0000-00000000000d'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Rahul', null),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Neha', null),
  ('20000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000002', 'Bilal', '00000000-0000-0000-0000-00000000000b'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 'Zoya', null),
  ('20000000-0000-0000-0000-0000000000a3', '10000000-0000-0000-0000-000000000003', 'Asha', '00000000-0000-0000-0000-00000000000a'),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000003', 'Omar', null);

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.as_asha() returns void language sql as $$ select pg_temp.login('00000000-0000-0000-0000-00000000000a') $$;
create function pg_temp.as_bilal() returns void language sql as $$ select pg_temp.login('00000000-0000-0000-0000-00000000000b') $$;
create function pg_temp.as_dev() returns void language sql as $$ select pg_temp.login('00000000-0000-0000-0000-00000000000d') $$;
create function pg_temp.g1() returns uuid language sql as $$ select '10000000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.g2() returns uuid language sql as $$ select '10000000-0000-0000-0000-000000000002'::uuid $$;
create function pg_temp.g3() returns uuid language sql as $$ select '10000000-0000-0000-0000-000000000003'::uuid $$;
create function pg_temp.asha() returns uuid language sql as $$ select '20000000-0000-0000-0000-00000000000a'::uuid $$;
create function pg_temp.dev() returns uuid language sql as $$ select '20000000-0000-0000-0000-00000000000d'::uuid $$;
create function pg_temp.rahul() returns uuid language sql as $$ select '20000000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.neha() returns uuid language sql as $$ select '20000000-0000-0000-0000-000000000002'::uuid $$;
create function pg_temp.bilal() returns uuid language sql as $$ select '20000000-0000-0000-0000-00000000000b'::uuid $$;
create function pg_temp.zoya() returns uuid language sql as $$ select '20000000-0000-0000-0000-000000000003'::uuid $$;
create function pg_temp.india_today() returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
-- Ids the "phone" generated.
create function pg_temp.pid() returns uuid language sql as $$ select '40000000-0000-0000-0000-0000000000e1'::uuid $$;
create function pg_temp.unused() returns uuid language sql as $$ select '40000000-0000-0000-0000-0000000000ff'::uuid $$;

set local role authenticated;
select pg_temp.as_asha();

-- ------------------------------------------------ create: what gets stored
select lives_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 70000, pg_temp.pid())$$, 'create_payment succeeds');
select results_eq(
  $$select group_id, from_member_id, to_member_id, amount_paise, payment_date, version, created_by, deleted_at is null from public.payments where id = pg_temp.pid()$$,
  $$values (pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 70000::bigint, pg_temp.india_today(), 1, '00000000-0000-0000-0000-00000000000a'::uuid, true)$$,
  'it stores who paid whom, the amount, today in India, version 1 and who recorded it');
select ok((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100)).id is not null, 'without an id from the phone, one is generated');
select is((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 1)).amount_paise, 1::bigint, 'one paisa can be paid');
select is((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 9007199254740991)).amount_paise, 9007199254740991, 'the largest exact amount can be paid');

-- ------------------------------------------------ create: who may record what
select is((public.create_payment(pg_temp.g1(), pg_temp.asha(), pg_temp.rahul(), 100)).from_member_id, pg_temp.asha(), 'the payer can record it');
select is((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.neha(), 100)).to_member_id, pg_temp.neha(), 'a third member can record one between two people who have not joined');
select is((public.create_payment(pg_temp.g1(), pg_temp.dev(), pg_temp.rahul(), 100)).from_member_id, pg_temp.dev(), 'a third member can record one made by someone who has joined');
select is((public.create_payment(pg_temp.g3(), '20000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-0000000000a3', 100)).group_id, pg_temp.g3(), 'someone in two groups can record in either');

-- Everything from here on is compared with this count.
reset role;
create temp table counted as select count(*)::int as n from public.payments;
grant select on counted to authenticated;
set local role authenticated;
select pg_temp.as_asha();

-- ------------------------------------------------ create: every rejection
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 0)$$, '22023', 'Amount must be greater than 0.', 'zero is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), -100)$$, '22023', 'Amount must be greater than 0.', 'a negative amount is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), null)$$, '22023', 'Amount must be greater than 0.', 'a missing amount is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 9007199254740992)$$, '22023', 'That amount is too large.', 'an amount JavaScript cannot hold exactly is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100.5)$$, '42883', null, 'fractional paise never reach the function');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.asha(), pg_temp.asha(), 100)$$, '22023', 'Choose two different people.', 'paying yourself is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.bilal(), pg_temp.asha(), 100)$$, '22023', 'The person paying is not in this group.', 'a payer from another group is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.asha(), pg_temp.bilal(), 100)$$, '22023', 'The person being paid is not in this group.', 'a receiver from another group is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), null, pg_temp.asha(), 100)$$, '22023', 'The person paying is not in this group.', 'a missing payer is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.asha(), null, 100)$$, '22023', 'The person being paid is not in this group.', 'a missing receiver is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.unused(), pg_temp.asha(), 100)$$, '22023', 'The person paying is not in this group.', 'an unknown member is rejected');
select throws_ok($$select public.create_payment(null, pg_temp.rahul(), pg_temp.asha(), 100)$$, '42501', 'You are not a member of this group.', 'a missing group is rejected');
select throws_ok($$select public.create_payment(pg_temp.unused(), pg_temp.rahul(), pg_temp.asha(), 100)$$, '42501', 'You are not a member of this group.', 'an unknown group is rejected the same way as one you are not in');

-- ------------------------------------------------ dates
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100, null, date '1999-12-31')$$, '22023', 'Choose a date between 2000 and one year from today.', 'a date before 2000 is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100, null, pg_temp.india_today() + 367)$$, '22023', 'Choose a date between 2000 and one year from today.', 'a date more than a year ahead is rejected');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100, null, 'infinity')$$, '22023', null, 'an endless date is rejected');
select is((select count(*)::int from public.payments), (select n from counted), 'no rejected create left a payment behind');
select is((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100, null, date '2000-01-01')).payment_date, date '2000-01-01', 'the earliest date is allowed');
select is((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100, null, pg_temp.india_today() + 366)).payment_date, pg_temp.india_today() + 366, 'the latest date is allowed');
select is((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100, null, date '2024-02-29')).payment_date, date '2024-02-29', 'a leap day is stored as given');

-- ------------------------------------------------ retries with the phone's id
select is((public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 70000, pg_temp.pid())).id, pg_temp.pid(), 'a retry returns the same payment');
select results_eq(
  $$select amount_paise, to_member_id, version from public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.neha(), 5, pg_temp.pid())$$,
  $$values (70000::bigint, pg_temp.asha(), 1)$$, 'a retry with other values never overwrites what was saved');
select is((select count(*)::int from public.payments where id = pg_temp.pid()), 1, 'retries did not add a second payment');
select throws_ok($$select public.create_payment(pg_temp.g3(), '20000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-0000000000a3', 100, pg_temp.pid())$$,
  '23505', 'That payment id is already in use.', 'your own id cannot be reused in another of your groups');
select pg_temp.as_dev();
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 70000, pg_temp.pid())$$,
  '23505', 'That payment id is already in use.', 'another member cannot reuse the id');
select pg_temp.as_bilal();
select throws_ok($$select public.create_payment(pg_temp.g2(), pg_temp.zoya(), pg_temp.bilal(), 100, pg_temp.pid())$$,
  '23505', 'That payment id is already in use.', 'nor can someone in another group');
select pg_temp.as_asha();
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 0, pg_temp.unused())$$, '22023', null, 'a new id still goes through every check');
select is((select count(*)::int from public.payments where id = pg_temp.unused()), 0, 'and leaves nothing behind when rejected');

-- ------------------------------------------------ update
select results_eq(
  $$select from_member_id, to_member_id, amount_paise, payment_date, version, created_by from public.update_payment(pg_temp.pid(), 1, pg_temp.neha(), pg_temp.dev(), 30000, pg_temp.india_today() - 3)$$,
  $$values (pg_temp.neha(), pg_temp.dev(), 30000::bigint, pg_temp.india_today() - 3, 2, '00000000-0000-0000-0000-00000000000a'::uuid)$$,
  'update changes the people, amount and date, and bumps the version');
select is((public.update_payment(pg_temp.pid(), 2, pg_temp.neha(), pg_temp.dev(), 25000)).payment_date, pg_temp.india_today() - 3, 'update without a date keeps it');
select is((public.update_payment(pg_temp.pid(), 3, pg_temp.dev(), pg_temp.neha(), 25000)).from_member_id, pg_temp.dev(), 'payer and receiver can be swapped');
select pg_temp.as_dev();
select is((public.update_payment(pg_temp.pid(), 4, pg_temp.dev(), pg_temp.neha(), 26000)).version, 5, 'a member who did not record it can edit it');
select is((select created_by from public.payments where id = pg_temp.pid()), '00000000-0000-0000-0000-00000000000a'::uuid, 'which does not change who recorded it');
select pg_temp.as_asha();

select throws_ok($$select public.update_payment(pg_temp.pid(), 4, pg_temp.dev(), pg_temp.neha(), 1)$$, 'PT409', 'This was changed by someone else.', 'an edit based on an old version is rejected');
select throws_ok($$select public.update_payment(pg_temp.pid(), 6, pg_temp.dev(), pg_temp.neha(), 1)$$, 'PT409', null, 'so is one from a version that does not exist yet');
select throws_ok($$select public.update_payment(pg_temp.pid(), null, pg_temp.dev(), pg_temp.neha(), 1)$$, 'PT409', null, 'and one with no version: it cannot skip the check');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.dev(), pg_temp.neha(), 0)$$, '22023', 'Amount must be greater than 0.', 'update rejects zero');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.dev(), pg_temp.neha(), null)$$, '22023', 'Amount must be greater than 0.', 'update rejects a missing amount');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.dev(), pg_temp.neha(), 9007199254740992)$$, '22023', 'That amount is too large.', 'update rejects an amount that is too large');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.dev(), pg_temp.dev(), 100)$$, '22023', 'Choose two different people.', 'update rejects paying yourself');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.bilal(), pg_temp.neha(), 100)$$, '22023', 'The person paying is not in this group.', 'update rejects a payer from another group');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.dev(), pg_temp.bilal(), 100)$$, '22023', 'The person being paid is not in this group.', 'update rejects a receiver from another group');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.dev(), pg_temp.neha(), 100, date '1999-12-31')$$, '22023', 'Choose a date between 2000 and one year from today.', 'update rejects a bad date');
select throws_ok($$select public.update_payment(pg_temp.unused(), 1, pg_temp.dev(), pg_temp.neha(), 100)$$, 'P0002', 'This payment no longer exists.', 'updating an unknown payment is rejected');
select throws_ok($$select public.update_payment(null, 1, pg_temp.dev(), pg_temp.neha(), 100)$$, 'P0002', null, 'so is updating with no id');
select results_eq($$select from_member_id, to_member_id, amount_paise, version from public.payments where id = pg_temp.pid()$$,
  $$values (pg_temp.dev(), pg_temp.neha(), 26000::bigint, 5)$$, 'rejected updates changed nothing');

-- ------------------------------------------------ delete and Undo
select results_eq($$select deleted_at is not null, version, amount_paise from public.delete_payment(pg_temp.pid())$$, $$values (true, 6, 26000::bigint)$$, 'delete marks the payment deleted and bumps the version');
select is((public.delete_payment(pg_temp.pid())).version, 6, 'deleting again changes nothing');
select throws_ok($$select public.update_payment(pg_temp.pid(), 6, pg_temp.dev(), pg_temp.neha(), 100)$$, 'P0002', 'This payment no longer exists.', 'a deleted payment cannot be edited');
select results_eq($$select deleted_at is not null, version from public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 70000, pg_temp.pid())$$,
  $$values (true, 6)$$, 'a late retry of the first save does not bring a deleted payment back');
select results_eq($$select deleted_at is null, version, from_member_id, to_member_id, amount_paise, payment_date from public.restore_payment(pg_temp.pid())$$,
  $$values (true, 7, pg_temp.dev(), pg_temp.neha(), 26000::bigint, pg_temp.india_today() - 3)$$, 'Undo brings it back exactly as it was');
select is((public.restore_payment(pg_temp.pid())).version, 7, 'restoring a live payment changes nothing');
select throws_ok($$select public.update_payment(pg_temp.pid(), 5, pg_temp.dev(), pg_temp.neha(), 100)$$, 'PT409', null, 'an edit opened before the delete and Undo is stale');
select is((public.update_payment(pg_temp.pid(), 7, pg_temp.dev(), pg_temp.neha(), 27000)).version, 8, 'a restored payment can be edited again');
select throws_ok($$select public.delete_payment(pg_temp.unused())$$, 'P0002', 'This payment no longer exists.', 'deleting an unknown payment is rejected');
select throws_ok($$select public.restore_payment(pg_temp.unused())$$, 'P0002', 'This payment no longer exists.', 'restoring an unknown payment is rejected');
select pg_temp.as_dev();
select ok((public.delete_payment(pg_temp.pid())).deleted_at is not null, 'a member who did not record it can delete it');
select ok((public.restore_payment(pg_temp.pid())).deleted_at is null, 'and restore it');

-- ------------------------------------------------ people outside the group
select pg_temp.as_bilal();
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100)$$, '42501', 'You are not a member of this group.', 'a non-member cannot record a payment');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.bilal(), pg_temp.asha(), 100)$$, '42501', null, 'not even one they made themselves');
select throws_ok($$select public.update_payment(pg_temp.pid(), 10, pg_temp.dev(), pg_temp.neha(), 100)$$, '42501', 'You are not a member of this group.', 'a non-member cannot edit a payment');
select throws_ok($$select public.delete_payment(pg_temp.pid())$$, '42501', 'You are not a member of this group.', 'a non-member cannot delete a payment');
select throws_ok($$select public.restore_payment(pg_temp.pid())$$, '42501', 'You are not a member of this group.', 'a non-member cannot restore a payment');
select is((select count(*)::int from public.payments), 0, 'a non-member sees none of these payments');

-- Dev leaves group 1: their access ends, the payment stays.
select pg_temp.as_dev();
update public.members set user_id = null where user_id = '00000000-0000-0000-0000-00000000000d';
select throws_ok($$select public.delete_payment(pg_temp.pid())$$, '42501', null, 'someone who has left cannot delete a payment');
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.dev(), pg_temp.asha(), 100)$$, '42501', null, 'nor record one');
select pg_temp.as_asha();
select results_eq($$select from_member_id, amount_paise, version, deleted_at is null from public.payments where id = pg_temp.pid()$$,
  $$values (pg_temp.dev(), 27000::bigint, 10, true)$$, 'the payment is still there for the others, unchanged');
select is((public.create_payment(pg_temp.g1(), pg_temp.dev(), pg_temp.asha(), 100)).from_member_id, pg_temp.dev(), 'and the others can still settle with the name left behind');

-- ------------------------------------------------ no user, signed out, and the private helpers
select set_config('request.jwt.claims', '', true);
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100)$$, '42501', 'You must be signed in.', 'create needs a signed-in user');
select throws_ok($$select public.update_payment(pg_temp.pid(), 10, pg_temp.dev(), pg_temp.neha(), 100)$$, '42501', 'You must be signed in.', 'update needs a signed-in user');
select throws_ok($$select public.delete_payment(pg_temp.pid())$$, '42501', 'You must be signed in.', 'delete needs a signed-in user');
select throws_ok($$select public.restore_payment(pg_temp.pid())$$, '42501', 'You must be signed in.', 'restore needs a signed-in user');
select pg_temp.as_asha();
select throws_ok($$select private.payment_for_change(pg_temp.pid())$$, '42501', null, 'payment_for_change cannot be called directly');
select throws_ok($$select private.check_payment_fields(pg_temp.g1(), pg_temp.dev(), pg_temp.neha(), 100)$$, '42501', null, 'check_payment_fields cannot be called directly');
reset role;
set local role anon;
select throws_ok($$select public.create_payment(pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100)$$, '42501', null, 'signed-out visitors cannot call create_payment');
select throws_ok($$select public.update_payment(pg_temp.pid(), 10, pg_temp.dev(), pg_temp.neha(), 100)$$, '42501', null, 'nor update_payment');
select throws_ok($$select public.delete_payment(pg_temp.pid())$$, '42501', null, 'nor delete_payment');
select throws_ok($$select public.restore_payment(pg_temp.pid())$$, '42501', null, 'nor restore_payment');
reset role;

select * from finish();
rollback;
