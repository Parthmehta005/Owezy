# PROGRESS

Owner-facing status for Owezy. Updated at the end of every Claude session (see "Autonomous cloud sessions" in CLAUDE.md). The detailed plan and checklists stay in [ROADMAP.md](ROADMAP.md) and [REVIEW.md](REVIEW.md).

_Last updated: 2026-12-26_

## Goals

- Turn the original Python CLI expense splitter into a proper multi-user app: an installable, mobile-first web app (PWA) with Google / email-link sign-in, groups, expenses and balances, with as few taps as possible.
- v1 (M1-M7): the basics, live on Vercel + Supabase (Mumbai). Done.
- v2 (M8-M15), one milestone at a time after the owner's go-ahead: a better UI (done), settle up with UPI, open sign-in, live updates, categories/receipts, activity and notifications, offline mode, and possibly app-store builds.
- TODO(Parth): confirm whether the v2 order in ROADMAP.md (M9 -> M15) still stands, and whether M15 (app stores) is in or out.

## Status

v1 is live on prod and the M8 redesign is finished and checked on the owner's phone (last commit 2026-11-24, "M8 follow-up: choose light or dark"). M9 (settle up / UPI) has started: the payments table and its functions are on `owezy-dev` (not on prod), and all 291 pgTAP checks pass there. Nothing in the app uses payments yet. Lint, typecheck, build, 199 Vitest tests and 32 Python tests pass. The e2e tests have not been run since M8. Two small follow-ups from v1/M8 are left to the owner: an iPhone home-screen check and Lighthouse on the live site.

## Percent complete

**55%**: 8 of the 15 planned milestones (M1-M8) are done, including all of v1; M9 has just started, M10-M14 are untouched and M15 is undecided.

## Done

- M1 Setup; M2 core logic port + tests; M3 database schema, RLS and RPCs; M4 auth and groups; M5 expenses (mobile-first); M6 balances view; M7 polish and deploy (live on prod, Lighthouse 99/100, Android install verified).
- M8 A better UI: design tokens (cobalt / burnt orange, Plus Jakarta Sans), avatars, frecency default group, whole rupees, redesigned group / balances / add screens, unequal auto-fill, minimise and resume an expense, light motion, screenshot tests, light/dark/system switch.
- M9, in progress: `payments` table, row-level security and create/edit/delete/restore RPCs, with 122 pgTAP checks and 11 two-phone race tests; regenerated types; `npm run db:test:local`, which runs all database tests without the dev project.

## Next steps

Each item is sized for one cloud session and one small PR on a `claude/...` branch. M9 is approved (2026-12-23). Start at item 2.

1. ~~M9: payments migration + RPCs + RLS + pgTAP tests + types.~~ Done, 2026-12-26.
2. M9: `core/` balances, pairwise debts and simplify include payments, with unit tests (including "settling everything brings all to zero"). Fully testable in the cloud.
3. M9: optional UPI ID on the user's profile (validated `name@bank`), editable in settings.
4. M9: Settle up sheet from Balances (who pays whom, prefilled editable amount, date; a warning before saving a likely duplicate; optimistic with Undo). Also change the "is part of an expense, so they can't be removed" message in group settings, since a payment now blocks removal too.
5. M9: Pay with UPI deep link (`upi://pay` with payee, name, amount, note) + "Did the payment go through?" confirm step.
6. M9: payment rows in the expense list (tap to edit/delete), summary and balances update at once.
7. M9: Playwright on both engines (settle in full, partly, Undo, two people at once); then the M9 review in REVIEW.md.

## Blockers / needs owner

- ~~Go-ahead for M9~~ **M9 approved by Parth, 2026-12-23.** Cloud sessions may build M9 in small PRs on claude/ branches. Parth merges. No prod migrations or prod deploys.
- **Cloud sessions can't run `db:push`, `db:test`, `db:types` or e2e**, because those open a direct Postgres connection, which cloud sessions don't support. Allowing the `owezy-dev` addresses in the network settings would not change that. Use `npm run db:test:local`. On 2026-12-26 the owner approved applying the two payments migrations to `owezy-dev` through the Supabase connector, recorded under their file versions, so `db:push` will find nothing to do. e2e still needs the owner's computer.
- ~~Duplicate payments~~ **Decided by Parth, 2026-12-26:** if a payment looks like one already recorded (same two people, amount and date), the Settle up sheet warns, for example "Asha already recorded ₹700 today", and still lets you save it.
- ~~`update_expense` with no version~~ **Fixed, 2026-12-26** (approved by Parth): a new migration makes an edit with no version a conflict. The app always sends one, so users weren't affected.
- **That migration (`20261226035827_update_expense_requires_version`) is not on `owezy-dev` yet.** It passes on a local Postgres. It needs Parth's OK to apply through the Supabase connector, or `npm run db:push` then `npm run db:test` from Parth's computer.
- **Owner-only checks (from ROADMAP "Open follow-ups"):** iPhone home-screen check; Lighthouse mobile on the live site after M8.
- **Prod.** Any prod migration (`db:push:prod`) or Vercel production change waits for the owner.
- **M9 real-phone check:** the UPI link must be checked on a real Android phone (REVIEW.md M9).
