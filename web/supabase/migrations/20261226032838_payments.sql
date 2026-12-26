-- M9: payments ("Rahul paid Asha 700"), recorded to settle up.
--
-- * A table of its own, not a kind of expense: a payment has exactly two
--   people, no shares and no description.
-- * Same rules as expenses: integer paise, members tied to the group by
--   composite foreign keys, soft delete (Undo), an integer version for
--   edits made at the same time, and a date that defaults to today in India.
-- * No upper limit tied to what is owed. Balances are computed on the phone,
--   and a simplified payment can be between two people with no direct debt,
--   so the database can't tell what "too much" would be.
-- * Members of the group read payments; nobody writes them directly. That
--   goes through the RPCs in the next migration.
-- * A member used by a payment can't be deleted, as with expenses. A future
--   delete_group RPC must delete payments before members.

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id),
  from_member_id uuid not null,  -- who paid
  to_member_id uuid not null,    -- who received it
  amount_paise bigint not null
    check (amount_paise > 0 and amount_paise <= 9007199254740991),
  payment_date date not null default private.today_in_india(),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  version integer not null default 1 check (version >= 1),
  constraint payments_two_people check (from_member_id <> to_member_id),
  foreign key (group_id, from_member_id) references public.members (group_id, id),
  foreign key (group_id, to_member_id) references public.members (group_id, id)
);
comment on table public.payments is 'Money one member paid another to settle up. Written only by the payment RPCs.';

create index payments_group_id_payment_date_idx on public.payments (group_id, payment_date desc, created_at desc);
create index payments_from_idx on public.payments (group_id, from_member_id);
create index payments_to_idx on public.payments (group_id, to_member_id);

alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;

create policy "members read payments" on public.payments
  for select to authenticated
  using (private.is_group_member(group_id));
