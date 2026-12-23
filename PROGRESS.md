# PROGRESS

Owner-facing status for Owezy. Updated at the end of every Claude session (see "Autonomous cloud sessions" in CLAUDE.md). The detailed plan and checklists stay in [ROADMAP.md](ROADMAP.md) and [REVIEW.md](REVIEW.md).

_Last updated: 2026-12-23_

## Goals

- Turn the original Python CLI expense splitter into a proper multi-user app: an installable, mobile-first web app (PWA) with Google / email-link sign-in, groups, expenses and balances, with as few taps as possible.
- v1 (M1-M7): the basics, live on Vercel + Supabase (Mumbai). Done.
- v2 (M8-M15), one milestone at a time after the owner's go-ahead: a better UI (done), settle up with UPI, open sign-in, live updates, categories/receipts, activity and notifications, offline mode, and possibly app-store builds.
- TODO(Parth): confirm whether the v2 order in ROADMAP.md (M9 -> M15) still stands, and whether M15 (app stores) is in or out.

## Status

v1 is live on prod and the M8 redesign is finished and checked on the owner's phone (last commit 2026-11-24, "M8 follow-up: choose light or dark"). The working tree is clean and `main` is the only branch. Locally, lint, typecheck, 199 Vitest tests and 32 Python tests pass. Nothing has been started on M9 (settle up / UPI) yet. Two small follow-ups from v1/M8 are left to the owner: an iPhone home-screen check and Lighthouse on the live site.

## Percent complete

**55%**: 8 of the 15 planned milestones (M1-M8) are done, including all of v1; M9-M14 are untouched and M15 is undecided.

## Done

- M1 Setup; M2 core logic port + tests; M3 database schema, RLS and RPCs; M4 auth and groups; M5 expenses (mobile-first); M6 balances view; M7 polish and deploy (live on prod, Lighthouse 99/100, Android install verified).
- M8 A better UI: design tokens (cobalt / burnt orange, Plus Jakarta Sans), avatars, frecency default group, whole rupees, redesigned group / balances / add screens, unequal auto-fill, minimise and resume an expense, light motion, screenshot tests, light/dark/system switch.

## Next steps

Each item is sized for one cloud session and one small PR on a `claude/...` branch. M9 needs the owner's go-ahead first (see Blockers).

1. M9: migration for payments (table or payment kind of expense) + RPCs + RLS + pgTAP tests + regenerated types. Writing is possible without secrets; running `db:push`/`db:test` needs `SUPABASE_DEV_DB_URL`.
2. M9: `core/` balances, pairwise debts and simplify include payments, with unit tests (including "settling everything brings all to zero"). Fully testable in the cloud.
3. M9: optional UPI ID on the user's profile (validated `name@bank`), editable in settings.
4. M9: Settle up sheet from Balances (who pays whom, prefilled editable amount, date; optimistic with Undo).
5. M9: Pay with UPI deep link (`upi://pay` with payee, name, amount, note) + "Did the payment go through?" confirm step.
6. M9: payment rows in the expense list (tap to edit/delete), summary and balances update at once.
7. M9: Playwright on both engines (settle in full, partly, Undo, two people at once); then the M9 review in REVIEW.md.

## Blockers / needs owner

- **Go-ahead for M9.** ROADMAP.md says each v2 milestone starts only after the owner's go-ahead. TODO(Parth): write "M9 approved" here (or pick a different milestone) so cloud sessions can start.
- **Cloud environment secrets.** Cloud sessions have no `web/.env*.local`. Without `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_DEV_DB_URL` (dev project only, never prod) they can't run `build`, `db:test` or e2e. TODO(Parth): decide whether to add the dev-project values to the cloud environment config.
- **Owner-only checks (from ROADMAP "Open follow-ups"):** iPhone home-screen check; Lighthouse mobile on the live site after M8.
- **Prod.** Any prod migration (`db:push:prod`) or Vercel production change waits for the owner.
- **M9 real-phone check:** the UPI link must be checked on a real Android phone (REVIEW.md M9).
