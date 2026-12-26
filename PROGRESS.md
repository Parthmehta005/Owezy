# PROGRESS

Owner-facing status for Owezy. Updated at the end of every Claude session (see "Autonomous cloud sessions" in CLAUDE.md). The detailed plan and checklists stay in [ROADMAP.md](ROADMAP.md) and [REVIEW.md](REVIEW.md).

_Last updated: 2026-12-26_

## Goals

- Turn the original Python CLI expense splitter into a proper multi-user app: an installable, mobile-first web app (PWA) with Google / email-link sign-in, groups, expenses and balances, with as few taps as possible.
- v1 (M1-M7): the basics, live on Vercel + Supabase (Mumbai). Done.
- v2 (M8-M15), one milestone at a time after the owner's go-ahead: a better UI (done), settle up with UPI, open sign-in, live updates, categories/receipts, activity and notifications, offline mode, and possibly app-store builds.
- TODO(Parth): confirm whether the v2 order in ROADMAP.md (M9 -> M15) still stands, and whether M15 (app stores) is in or out.

## Status

v1 is live on prod and the M8 redesign is finished and checked on the owner's phone (last commit 2026-11-24, "M8 follow-up: choose light or dark"). M9 (settle up / UPI) has started: the payments database work is written and passes on a local Postgres, but it is **not on `owezy-dev` yet** (see Blockers). Nothing in the app uses payments yet. Lint, typecheck, build, 199 Vitest tests, 32 Python tests and all local database tests pass. Two small follow-ups from v1/M8 are left to the owner: an iPhone home-screen check and Lighthouse on the live site.

## Percent complete

**55%**: 8 of the 15 planned milestones (M1-M8) are done, including all of v1; M9 has just started, M10-M14 are untouched and M15 is undecided.

## Done

- M1 Setup; M2 core logic port + tests; M3 database schema, RLS and RPCs; M4 auth and groups; M5 expenses (mobile-first); M6 balances view; M7 polish and deploy (live on prod, Lighthouse 99/100, Android install verified).
- M8 A better UI: design tokens (cobalt / burnt orange, Plus Jakarta Sans), avatars, frecency default group, whole rupees, redesigned group / balances / add screens, unequal auto-fill, minimise and resume an expense, light motion, screenshot tests, light/dark/system switch.
- M9, in progress: `payments` table, row-level security and create/edit/delete/restore RPCs, with 122 pgTAP checks and 11 two-phone race tests; regenerated types; `npm run db:test:local`, which runs all database tests without the dev project.

## Next steps

Each item is sized for one cloud session and one small PR on a `claude/...` branch. M9 is approved (2026-12-23). Item 1 only needs the owner's steps; the next one to build is item 2.

1. M9: payments migration. Written and tested locally. **Left for the owner, from their computer:** in `web/`, run `npm run db:push`, `npm run db:test`, then `npm run db:types` (it should change nothing). Then tick the task in ROADMAP.md. Do this before running e2e, whose cleanup now deletes from `payments`.
2. M9: `core/` balances, pairwise debts and simplify include payments, with unit tests (including "settling everything brings all to zero"). Fully testable in the cloud.
3. M9: optional UPI ID on the user's profile (validated `name@bank`), editable in settings.
4. M9: Settle up sheet from Balances (who pays whom, prefilled editable amount, date; optimistic with Undo). Also change the "is part of an expense, so they can't be removed" message in group settings, since a payment now blocks removal too.
5. M9: Pay with UPI deep link (`upi://pay` with payee, name, amount, note) + "Did the payment go through?" confirm step.
6. M9: payment rows in the expense list (tap to edit/delete), summary and balances update at once.
7. M9: Playwright on both engines (settle in full, partly, Undo, two people at once); then the M9 review in REVIEW.md.

## Blockers / needs owner

- ~~Go-ahead for M9~~ **M9 approved by Parth, 2026-12-23.** Cloud sessions may build M9 in small PRs on claude/ branches. Parth merges. No prod migrations or prod deploys.
- **The payments migration is not on dev.** The owner chose to apply it from their own computer (Next steps, item 1).
- **Cloud sessions can't reach `owezy-dev`.** The three dev values are now set in the cloud environment, so `build` works there, but its network settings block both the project's `supabase.co` address and the database pooler, so `db:push`, `db:test`, `db:types` and e2e can't run. The db scripts and e2e also expect `web/.env.test.local` to exist, even when the variables are set. Until then, cloud sessions use `npm run db:test:local`. TODO(Parth): decide whether to allow those two hosts.
- **Question for Parth, before M9 items 4 and 7:** if Rahul and Asha both record the same ₹700 at the same moment, both payments are saved and the balance goes ₹700 too far the other way. The database can't tell that from two real payments. Should the app warn when a similar payment was just recorded, or is seeing both in the list and deleting one enough?
- **Small gap in expenses, found while writing payments (not changed):** `update_expense` skips its "changed by someone else" check if it is called with no version. The app always sends one, so users aren't affected. TODO(Parth): OK to fix in its own small migration?
- **Owner-only checks (from ROADMAP "Open follow-ups"):** iPhone home-screen check; Lighthouse mobile on the live site after M8.
- **Prod.** Any prod migration (`db:push:prod`) or Vercel production change waits for the owner.
- **M9 real-phone check:** the UPI link must be checked on a real Android phone (REVIEW.md M9).
