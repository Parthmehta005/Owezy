-- The payments table: constraints, keys, and who can read or write it directly.
begin;
select plan(35);

-- Asha and Dev are in group 1 (with placeholders Rahul and Neha); Bilal is in group 2; Chitra is in no group.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'asha@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'bilal@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'chitra@example.com'),
  ('00000000-0000-0000-0000-00000000000d', 'dev@example.com');
insert into public.groups (id, name) values
  ('10000000-0000-0000-0000-000000000001', 'Goa trip'),
  ('10000000-0000-0000-0000-000000000002', 'Flatmates');
insert into public.members (id, group_id, display_name, user_id) values
  ('20000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'Asha', '00000000-0000-0000-0000-00000000000a'),
  ('20000000-0000-0000-0000-00000000000d', '10000000-0000-0000-0000-000000000001', 'Dev', '00000000-0000-0000-0000-00000000000d'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Rahul', null),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Neha', null),
  ('20000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000002', 'Bilal', '00000000-0000-0000-0000-00000000000b'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 'Zoya', null);

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.g1() returns uuid language sql as $$ select '10000000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.g2() returns uuid language sql as $$ select '10000000-0000-0000-0000-000000000002'::uuid $$;
create function pg_temp.asha() returns uuid language sql as $$ select '20000000-0000-0000-0000-00000000000a'::uuid $$;
create function pg_temp.rahul() returns uuid language sql as $$ select '20000000-0000-0000-0000-000000000001'::uuid $$;
create function pg_temp.neha() returns uuid language sql as $$ select '20000000-0000-0000-0000-000000000002'::uuid $$;
create function pg_temp.bilal() returns uuid language sql as $$ select '20000000-0000-0000-0000-00000000000b'::uuid $$;
create function pg_temp.zoya() returns uuid language sql as $$ select '20000000-0000-0000-0000-000000000003'::uuid $$;

-- ------------------------------------------------ constraints, as the owner
insert into public.payments (id, group_id, from_member_id, to_member_id, amount_paise, created_by) values
  ('40000000-0000-0000-0000-000000000001', pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 70000, '00000000-0000-0000-0000-00000000000d'),
  ('40000000-0000-0000-0000-000000000002', pg_temp.g2(), pg_temp.zoya(), pg_temp.bilal(), 5000, null);

select results_eq(
  $$select payment_date, version, deleted_at is null, created_at = updated_at from public.payments where id = '40000000-0000-0000-0000-000000000001'$$,
  $$values ((now() at time zone 'Asia/Kolkata')::date, 1, true, true)$$,
  'a payment starts live, at version 1, dated today in India');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 0)$$,
  '23514', null, 'a zero amount is rejected');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), -1)$$,
  '23514', null, 'a negative amount is rejected');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 9007199254740992)$$,
  '23514', null, 'an amount JavaScript cannot hold exactly is rejected');
select lives_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.neha(), pg_temp.asha(), 1), (pg_temp.g1(), pg_temp.neha(), pg_temp.asha(), 9007199254740991)$$,
  'the smallest and largest amounts are allowed');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.asha(), pg_temp.asha(), 100)$$,
  '23514', null, 'paying yourself is rejected');
select throws_ok($$update public.payments set version = 0 where id = '40000000-0000-0000-0000-000000000001'$$,
  '23514', null, 'a version below 1 is rejected');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.bilal(), pg_temp.asha(), 100)$$,
  '23503', null, 'a payer from another group is rejected');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.asha(), pg_temp.bilal(), 100)$$,
  '23503', null, 'a receiver from another group is rejected');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (null, pg_temp.rahul(), pg_temp.asha(), 100)$$,
  '23502', null, 'a payment needs a group');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), null, pg_temp.asha(), 100)$$,
  '23502', null, 'a payment needs a payer');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.rahul(), null, 100)$$,
  '23502', null, 'a payment needs a receiver');

-- History stays whole when people or users go away.
select throws_ok($$delete from public.members where id = pg_temp.rahul()$$, '23503', null, 'a member who made a payment cannot be deleted');
select throws_ok($$delete from public.members where id = pg_temp.bilal()$$, '23503', null, 'a member who received a payment cannot be deleted');
update public.payments set deleted_at = now() where id = '40000000-0000-0000-0000-000000000002';
select throws_ok($$delete from public.members where id = pg_temp.zoya()$$, '23503', null, 'nor while the payment is only soft-deleted (Undo needs them)');
update public.payments set deleted_at = null where id = '40000000-0000-0000-0000-000000000002';
delete from auth.users where id = '00000000-0000-0000-0000-00000000000d';
select results_eq($$select amount_paise, created_by from public.payments where id = '40000000-0000-0000-0000-000000000001'$$,
  $$values (70000::bigint, null::uuid)$$, 'deleting the user who recorded a payment keeps the payment');

-- ------------------------------------------------ reading
set local role authenticated;
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select is((select count(*)::int from public.payments), 3, 'a member sees every payment in their group, and only those');
select is((select count(*)::int from public.payments where id = '40000000-0000-0000-0000-000000000002'), 0, 'not another group''s payment, even by id');
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select results_eq('select id from public.payments', $$values ('40000000-0000-0000-0000-000000000002'::uuid)$$, 'the other group''s member sees only theirs');
select pg_temp.login('00000000-0000-0000-0000-00000000000c');
select is((select count(*)::int from public.payments), 0, 'someone in no group sees no payments');
select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from public.payments), 0, 'a session with no user sees no payments');

-- ------------------------------------------------ no direct writes, even for a member
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100)$$,
  '42501', null, 'a member cannot insert a payment directly');
select throws_ok($$update public.payments set amount_paise = 1$$, '42501', null, 'a member cannot update a payment directly');
select throws_ok($$update public.payments set deleted_at = now()$$, '42501', null, 'a member cannot soft-delete a payment directly');
select throws_ok($$delete from public.payments$$, '42501', null, 'a member cannot delete a payment directly');
select throws_ok($$truncate public.payments$$, '42501', null, 'a member cannot truncate payments');

-- ------------------------------------------------ leaving and removing people, as the settings screen does
select throws_ok($$delete from public.members where id = pg_temp.rahul()$$, '23503', null, 'removing a name used by a payment is blocked for members too');
update public.members set user_id = null where user_id = '00000000-0000-0000-0000-00000000000a';
select is((select count(*)::int from public.payments), 0, 'after leaving the group, its payments are no longer visible');

-- ------------------------------------------------ signed-out visitors
reset role;
set local role anon;
select throws_ok('select count(*) from public.payments', '42501', null, 'signed-out visitors cannot read payments');
select throws_ok($$insert into public.payments (group_id, from_member_id, to_member_id, amount_paise) values (pg_temp.g1(), pg_temp.rahul(), pg_temp.asha(), 100)$$,
  '42501', null, 'signed-out visitors cannot insert payments');
select throws_ok($$update public.payments set amount_paise = 1$$, '42501', null, 'signed-out visitors cannot update payments');
select throws_ok($$delete from public.payments$$, '42501', null, 'signed-out visitors cannot delete payments');
reset role;

-- ------------------------------------------------ lookups the app and the keys rely on are indexed
select has_index('public', 'payments', 'payments_group_id_payment_date_idx', 'list order is indexed');
select has_index('public', 'payments', 'payments_from_idx', array['group_id', 'from_member_id'], 'the payer key is indexed');
select has_index('public', 'payments', 'payments_to_idx', array['group_id', 'to_member_id'], 'the receiver key is indexed');

select * from finish();
rollback;
