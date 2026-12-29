# PROGRESS

Owner-facing status for Owezy. Updated at the end of every Claude session (see "Autonomous cloud sessions" in CLAUDE.md). The detailed plan and checklists stay in [ROADMAP.md](ROADMAP.md) and [REVIEW.md](REVIEW.md).

_Last updated: 2026-12-29_

## Goals

- Turn the original Python CLI expense splitter into a proper multi-user app: an installable, mobile-first web app (PWA) with Google / email-link sign-in, groups, expenses and balances, with as few taps as possible.
- v1 (M1-M7): the basics, live on Vercel + Supabase (Mumbai). Done.
- v2 (M8-M15), one milestone at a time after the owner's go-ahead: a better UI (done), settle up with UPI, open sign-in, live updates, categories/receipts, activity and notifications, offline mode, and possibly app-store builds.
- TODO(Parth): confirm whether the v2 order in ROADMAP.md (M9 -> M15) still stands, and whether M15 (app stores) is in or out.

## Status

v1 is live on prod and the M8 redesign is finished and checked on the owner's phone (last commit 2026-11-24, "M8 follow-up: choose light or dark"). M9 (settle up / UPI) has started: the payments table and its functions are on `owezy-dev` (not on prod), and the 295 pgTAP checks up to `update_expense_requires_version` pass there (later ones: see `cap_amounts` below). Payments can be recorded from Balances (Settle up), or paid with a UPI app first, and count in every balance. Lint, typecheck, build, 337 Vitest tests and 32 Python tests pass. The e2e tests have only run in Chromium since M8, not on the iphone project. Two small follow-ups from v1/M8 are left to the owner: an iPhone home-screen check and Lighthouse on the live site.

## Percent complete

**55%**: 8 of the 15 planned milestones (M1-M8) are done, including all of v1; M9 is about 85% done, M10-M14 are untouched and M15 is undecided.

## Done

- M1 Setup; M2 core logic port + tests; M3 database schema, RLS and RPCs; M4 auth and groups; M5 expenses (mobile-first); M6 balances view; M7 polish and deploy (live on prod, Lighthouse 99/100, Android install verified).
- M8 A better UI: design tokens (cobalt / burnt orange, Plus Jakarta Sans), avatars, frecency default group, whole rupees, redesigned group / balances / add screens, unequal auto-fill, minimise and resume an expense, light motion, screenshot tests, light/dark/system switch.
- M9, in progress: `payments` table, row-level security and create/edit/delete/restore RPCs, with 122 pgTAP checks and 11 two-phone race tests; regenerated types; `npm run db:test:local`, which runs all database tests without the dev project. Balances and debts in `core/` count payments. Settle up: tap any debt (or Pay), change the amount or date, Save, with Undo and a warning for a payment that looks already recorded. Pay with UPI opens the payer's UPI app filled in, then asks whether it went through. Payments show in the expense list; tap one to change its amount or date, or delete it with Undo.

## Next steps

Each item is sized for one cloud session and one small PR on a `claude/...` branch. M9 is approved (2026-12-23). Start at item 7.

1. ~~M9: payments migration + RPCs + RLS + pgTAP tests + types.~~ Done, 2026-12-26.
2. ~~M9: `core/` balances, pairwise debts and simplify include payments, with unit tests.~~ Done, 2026-12-26.
3. ~~M9: optional UPI ID on the user's profile, editable in settings.~~ Done, 2026-12-26. It is copied to `members.upi_id`, which the Pay button (item 5) can read. The box stays hidden while the database has no `upi_id` column, so it appears on the live site only after the prod migrations.
4. ~~M9: Settle up sheet from Balances, with the duplicate warning and Undo.~~ Done, 2026-12-26. Merged and deployed on 2026-12-26, before the prod migrations. Until they are applied, the live group screen still works, but rows can't be tapped and Pay says "coming soon" until the migrations are applied (checked against a copy of prod's schema).
5. ~~M9: Pay with UPI deep link + "Did the payment go through?" confirm step.~~ Done, 2026-12-28, except trying the link on a real phone (see Blockers). It shows only to the person paying, and only if the other person has added a UPI ID. The question stays on the phone until answered, since the phone may close Owezy meanwhile.
6. ~~M9: payment rows in the expense list (tap to edit/delete), summary and balances update at once.~~ Done, 2026-12-29. Only the amount and date can be changed; if the people are wrong, delete it and record it again.
7. M9: Playwright on both engines (settle in full, partly, Undo, two people at once); then the M9 review in REVIEW.md.

## Blockers / needs owner

- ~~Go-ahead for M9~~ **M9 approved by Parth, 2026-12-23.** Cloud sessions may build M9 in small PRs on claude/ branches. Parth merges. No prod migrations or prod deploys.
- **Cloud sessions can't run `db:push`, `db:test`, `db:types` or e2e**, because those open a direct Postgres connection, which cloud sessions don't support. Allowing the `owezy-dev` addresses in the network settings would not change that. Use `npm run db:test:local`. On 2026-12-26 the five new migrations were applied to `owezy-dev` through the Supabase connector, recorded under their file versions, so `db:push` will find nothing to do. e2e still needs the owner's computer.
- ~~Duplicate payments~~ **Decided by Parth, 2026-12-26:** if a payment looks like one already recorded (same two people, amount and date), the Settle up sheet warns, for example "Asha already recorded ₹700 today", and still lets you save it.
- ~~`update_expense` with no version~~ **Fixed, 2026-12-26** (approved by Parth): a new migration makes an edit with no version a conflict. The app always sends one, so users weren't affected.
- **Prod is five migrations behind dev** (`payments`, `payment_rpcs`, `update_expense_requires_version`, `cap_amounts`, `upi_ids`). The live app doesn't need them yet, but Settle up (item 4) does. Apply them with `npm run db:push:prod` before any payment screen goes live. Parth's step.
- ~~Amount limit~~ **Decided by Parth, 2026-12-26:** one expense or payment can be at most ₹10 crore, checked in the app and in the database (`cap_amounts` migration). The migration is applied to `owezy-dev`, where 18 checks of the limit pass; all pgTAP checks pass locally.
- **e2e:** run in the cloud against a throwaway local backend (Postgres, PostgREST and a stand-in for sign-in; not in the repo). Android project in Chromium: all 78 behaviour tests pass (2026-12-29), 12 of them for Settle up, 8 for UPI and 15 for payments in the list; the other 2 compare screenshots, which only works on Windows, where their pictures were taken. The iphone project hasn't run since M8. Parth still needs to run `npm run test:e2e` on their computer.
- ~~Two older bugs in adding expenses~~ **Fixed, 2026-12-26** (approved by Parth): a failed add or edit is no longer lost when another one follows it, and a correction made after a lost reply is saved. Messages with a button (Undo, Open) can now be tapped while a sheet is open.
- **Expenses on a dead connection** (found 2026-12-29, not fixed, waiting for Parth): with the phone offline, a new expense shows "Saving…" until the connection returns, and is lost if the app is closed first. If requests fail without the phone noticing, "Not saved" takes about 7 seconds. Payments say so within about 2 seconds; the same fix would suit expenses (`usePaymentCache` and `networkMode` in `payment-mutations.ts`).
- **Owner-only checks (from ROADMAP "Open follow-ups"):** iPhone home-screen check; Lighthouse mobile on the live site after M8.
- **Prod.** Any prod migration (`db:push:prod`) or Vercel production change waits for the owner.
- **M9 real-phone check:** the UPI link must be checked on a real Android phone (REVIEW.md M9), and is worth trying on an iPhone, after the prod migrations. Pay a friend ₹1: check that the UPI app opens with the right person, amount and note, that the payment goes through, and that Owezy still asks when you come back. Some UPI apps are reported to refuse payments to personal UPI IDs that start from a link ("for security reasons"); the sheet therefore also lets you copy the UPI ID. If yours refuses, note which app.
