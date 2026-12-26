-- UPI IDs: set_upi_id, the copy on each member row, and who can see it.
begin;
select plan(42);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'asha@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'bilal@example.com'),
  ('00000000-0000-0000-0000-00000000000e', 'eve@example.com');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.asha() returns void language sql as $$ select pg_temp.login('00000000-0000-0000-0000-00000000000a') $$;
create function pg_temp.bilal() returns void language sql as $$ select pg_temp.login('00000000-0000-0000-0000-00000000000b') $$;
create function pg_temp.eve() returns void language sql as $$ select pg_temp.login('00000000-0000-0000-0000-00000000000e') $$;
create function pg_temp.upi(gid uuid, name text) returns text language sql as $$
  select upi_id from public.members where group_id = gid and display_name = name
$$;
create function pg_temp.mine() returns text language sql as $$ select upi_id from public.profiles $$;

set local role authenticated;

-- ------------------------------------------------------------ setting it
select pg_temp.asha();
create temporary table g on commit drop as
  select public.create_group('Goa trip', 'Asha', array['Rahul', 'Neha']) as goa, public.create_group('Flat', 'Asha', array['Zoya']) as flat;
alter table g add column code text, add column rahul uuid;
update g set code = (select invite_code from public.groups where id = goa),
             rahul = (select id from public.members where group_id = goa and display_name = 'Rahul');

select is(pg_temp.mine(), null, 'nobody has a UPI ID to start with');
select is(public.set_upi_id('asha@okaxis'), 'asha@okaxis', 'it returns what was saved');
select is(pg_temp.mine(), 'asha@okaxis', 'it is saved on the profile');
select is(pg_temp.upi((select goa from g), 'Asha'), 'asha@okaxis', 'and shows in the first group');
select is(pg_temp.upi((select flat from g), 'Asha'), 'asha@okaxis', 'and in the second');
select is((select count(*)::int from public.members where upi_id is not null), 2, 'but on nobody else');
select is(public.set_upi_id('  Asha.K@OkHDFCbank '), 'asha.k@okhdfcbank', 'spaces around it and capitals are tidied');
select is(pg_temp.upi((select flat from g), 'Asha'), 'asha.k@okhdfcbank', 'a change reaches the groups');

-- ------------------------------------------------------------ the format
select is(public.set_upi_id('9876543210@ybl'), '9876543210@ybl', 'a phone number before the @ is fine');
select is(public.set_upi_id('a_b-c.9@kotak811'), 'a_b-c.9@kotak811', 'so are . _ - and digits in the bank part');
select is(public.set_upi_id('ab@xy'), 'ab@xy', 'and the shortest one');
select is(char_length(public.set_upi_id(repeat('a', 248) || '@okaxis')), 255, 'and the longest one');
select throws_ok(format('select public.set_upi_id(%L)', bad), '22023', 'Enter a UPI ID like asha@okaxis.', 'rejected: ' || left(bad, 30))
from unnest(array['asha', '9876543210', '@okaxis', 'asha@', 'a@okaxis', 'asha@o', 'asha@@okaxis', 'asha@ok@axis', 'as ha@okaxis',
  'asha@gmail.com', 'asha@9bank', 'asha&am=1@okaxis', E'asha@okaxis\nx', repeat('a', 249) || '@okaxis']) bad;
select is(char_length(pg_temp.mine()), 255, 'a rejected one leaves the saved one alone');

-- ------------------------------------------------------------ who can see it
select public.set_upi_id('asha@okaxis');
select pg_temp.eve();
select is((select count(*)::int from public.members), 0, 'someone in no shared group sees no member rows');
select is(pg_temp.mine(), null, 'and only their own profile');
select ok(public.invite_preview((select code from g))::text not like '%okaxis%', 'the invite link does not show it before joining');

select pg_temp.bilal();
select public.set_upi_id('bilal@ybl');
select public.join_group((select code from g), (select rahul from g));
select is(pg_temp.upi((select goa from g), 'Rahul'), 'bilal@ybl', 'claiming a name brings your UPI ID');
select is(pg_temp.upi((select goa from g), 'Asha'), 'asha@okaxis', 'a fellow member can see it');
select is((select count(*)::int from public.profiles), 1, 'but not the profile it comes from');
select pg_temp.asha();
select is(pg_temp.upi((select goa from g), 'Rahul'), 'bilal@ybl', 'and the other way round');

-- ------------------------------------------------------------ nobody can write it directly
select throws_ok($$update public.profiles set upi_id = 'x@evil'$$, '42501', null, 'not on the profile');
select throws_ok($$update public.members set upi_id = 'x@evil'$$, '42501', null, 'not on a member row');
select throws_ok(format($$insert into public.members (group_id, display_name, upi_id) values (%L, 'Mallory', 'x@evil')$$, (select goa from g)),
  '42501', null, 'not on a new member');

-- ------------------------------------------------------------ removing it, and leaving
select pg_temp.bilal();
update public.members set user_id = null where user_id = '00000000-0000-0000-0000-00000000000b';
select is(pg_temp.mine(), 'bilal@ybl', 'leaving a group keeps it on your profile');
select is(public.set_upi_id('bilal@oksbi'), 'bilal@oksbi', 'and you can still change it');
select pg_temp.asha();
select is(pg_temp.upi((select goa from g), 'Rahul'), null, 'but takes it out of that group');

select is(public.set_upi_id('   '), null, 'blank text removes it');
select is((select count(*)::int from public.members where upi_id is not null) + (select count(upi_id)::int from public.profiles), 0, 'everywhere');

select * from finish();
rollback;
