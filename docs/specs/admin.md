# Spec: admin console

- **Module:** admin sign-in and the console; `apps/server/src/modules/admin`, `apps/server/src/lib/auth`, `apps/server/src/lib/audit`, `apps/web/src/features/admin` · **Prefix:** ADM · **Epic:** #15, #16, #31, #32
- **Intent:** `context.md` §2, §4 items 1, 9 · **ADRs:** 0007, 0009 · **Design:** `docs/02-flows.md` (Admin console)

## Purpose
Everything needed to set up, run and close the event, for two admin accounts.

## Requirements

### ADM-001 Admins sign in with email and password
- **Status:** implemented
- **Delivered by:** `apps/server/src/modules/auth/auth.ts`, `apps/server/src/modules/auth/schema.ts`, `apps/server/src/modules/auth/seed.ts`, `apps/server/src/modules/auth/credentials.ts`, `apps/server/src/modules/auth/create-admin.ts`, `apps/server/src/modules/auth/routes.ts` (mounted under `/api/auth` in `apps/server/src/app.ts`, started from `apps/server/src/index.ts`), `apps/server/src/modules/auth/__tests__/auth-flow.test.ts` (#149, #697); screens: `apps/web/src/features/admin/` and `apps/web/src/routes/admin*.tsx` (#173 sign-in, #194 password reset and email verification, #195 session guard)
- **Acceptance:**
  1. Admins sign in with Better Auth (email + password), with email verification and password reset
     by email (SMTP through a mailbox on our domain); sessions are stored in Postgres.
  2. Every user record has a `role`; all accounts are `admin`. Every admin route refuses a request
     without a valid admin session (`401`).
  3. There is no public sign-up: the admin accounts (email and initial password) are defined in the
     `.env` on each VM, and the server creates any of them that does not exist yet when it starts.
     The values are never logged and never committed (FAC-016).
  4. Default: passwords are 12 to 128 characters. A wrong password is limited per browser, not per address: a browser that signed in before (a signed device cookie) is refused for the rest of 5 minutes after 10 wrong tries, and only that browser; a browser without the cookie is never locked: after 10 failures from its address such tries wait in a line, one at a time (1.5 to 2 seconds each), and a full line or 10 seconds of waiting gives "server busy" (`503`, `SERVER_BUSY`, `Retry-After`) and never a lock; the next try may work. Reset and verification mails: 3 per account and hour, the same answer every time. Sessions last 7 days.
- **History:** 2026-12-14: imported from Product Spec v0.3 §2, §17.5. Item 3 settled by default
  (two accounts do not need a sign-up page). 2026-12-14: owner's answer to `context.md` §8 item 10
  (#51): the admin accounts are defined in the `.env`; item 3 changed. Paid sign-in for other users
  is a later phase (Stripe subscriptions, phase 7), not part of this requirement. 2026-12-17: the numbers in the Default line settled by default (#697);
  nobody is locked out through the shared venue address (owner's decision on #708).

### ADM-002 Tournament setup and lifecycle
- **Status:** accepted
- **Delivered by:** #242 (item 1 in part: the name, venue and date form, `apps/server/src/modules/tournament/routes.ts` behind `/api/admin/tournament`, `apps/web/src/features/setup/`, `apps/web/src/routes/admin.setup.tsx`, `apps/server/src/modules/tournament/__tests__/tournament-setup-route.test.ts`); divisions, match formats, tables, tiebreakers and registration settings wait for their issues; item 2 (start and complete, each with its confirmation) by #243 (`apps/web/src/features/setup/LifecyclePanel.tsx`, `lifecycle-api.ts`, `lifecycle-model.ts`, `SetupConfirmDialog.tsx`; server unchanged: `apps/server/src/modules/tournament/routes.ts` `/start` and `/complete`); item 1 for the registration settings (cap, waitlist, approval mode, contact fields): #245 (`RegistrationSettingsPanel.tsx`)
- **Acceptance:**
  1. The admin sets the tournament's name, date, venue, divisions (DIV-001), match formats (DIV-010),
     tables (TAB-001), tiebreaker order and standings points (RUL-007, RUL-008), and registration
     settings (REG-001, REG-005, optional phone or email fields).
  2. The tournament moves Draft → Running → Completed, each by an explicit admin action with a
     confirmation screen.
  3. One tournament exists at a time.
- **History:** 2026-12-14: imported from Product Spec v0.3 §5, §10.

### ADM-003 Players list
- **Status:** accepted
- **Delivered by:** #246 (items 1 and 2); item 3 waits for its issues
- **Acceptance:**
  1. The admin sees all players with name, age, sex, status, source and division, sorted with Slovak
     collation (I18N-005).
  2. Search by name ignores diacritics (I18N-006).
  3. From the list the admin can edit, withdraw, merge duplicates (REG-004), move between divisions
     (DIV-003), import (REG-007), export (ADM-007) and delete a player's data (PRV-004).
- **History:** 2026-12-14: imported from Product Spec v0.3 §10 and `docs/02-flows.md`.

### ADM-004 Referee PIN
- **Status:** implemented
- **Delivered by:** #268 (items 1 to 3: the PIN field, the warning and confirmation, and the audit entry without the PIN on the setup screen; the server's change, version and audit in `apps/server/src/modules/tournament/`)
- **Acceptance:**
  1. The admin sets and changes the shared referee PIN (4 to 8 digits); only its hash is stored.
  2. Changing it increases the PIN version and signs every referee out (SCO-001).
  3. Each change writes an audit entry without the PIN.
- **History:** 2026-12-14: imported from Product Spec v0.3 §9, §10. Length settled by default.

### ADM-005 Audit log
- **Status:** accepted
- **Delivered by:** #192 (item 2: the list endpoint `GET /api/admin/audit`); #248 (item 2: the screen at `/admin/audit`, filtered by match, player and kind, without the prototype's text search); #237 and #315 (item 3: no secret or hash in the audit log); item 1 remains
- **Acceptance:**
  1. Every admin action, takeover, undo, score change and queue change writes an entry: who (admin
     email, or "referee" with the name typed on the match and the device id), what, before, after,
     when.
  2. The admin can view the log, newest first, filtered by match, player or kind.
  3. The log never holds tokens, the PIN or the registration key.
- **History:** 2026-12-14: imported from `docs/03-data-and-api.md` and `CLAUDE.md`.

### ADM-006 The admin can edit any match
- **Status:** accepted
- **Delivered by:** waits for its issue
- **Acceptance:**
  1. The admin can edit any match's set scores, status and winner at any time, within RUL-001.
  2. A change that alters who advances shows its knock-on effect first (SCO-012 item 3).
  3. Every edit is audited with the old and new values.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7, §10.

### ADM-007 Exports
- **Status:** implemented
- **Delivered by:** #193 (item 1 in part: the all-matches CSV `GET /api/admin/export/matches.csv`; item 3 for that export); #435 (item 1: the final-placings CSV per division `GET /api/admin/export/divisions/:divisionId/placings.csv`; item 3 for it); #436 (item 2: the results PDF per division `GET /api/admin/export/divisions/:divisionId/results.pdf`; item 3 for it), in `apps/server/src/modules/exports/`; #442 (the console's Export screen that downloads them, `apps/web/src/features/exports/`)
- **Acceptance:**
  1. CSV of the final placings per division, and CSV of all matches with players, set scores, status
     and winner; headers and values in Slovak, UTF-8 with diacritics intact.
  2. A PDF of the results per division, in Slovak.
  3. Exports hold names and results only; never age, sex, phone or email.
- **History:** 2026-12-14: imported from `docs/03-data-and-api.md`. Item 3 settled by default
  (PRV-001).

### ADM-008 Printable diplomas
- **Status:** implemented
- **Delivered by:** #437 (items 1 and 2 on the server: the diplomas PDF of a division's top three, A4 portrait, `GET /api/admin/export/divisions/:divisionId/diplomas.pdf` in `apps/server/src/modules/exports/`); #444 (item 1: printing from the console, which opens that PDF in a new tab, `apps/web/src/features/exports/`)
- **Acceptance:**
  1. The admin prints diplomas for a division's placed players, in Slovak, with the tournament name,
     date, division, placing and player name.
  2. Default: the top three per division get one; A4 portrait.
- **History:** 2026-12-14: imported from Product Spec v0.3 §10 and `docs/02-flows.md`. Item 2 is the
  spec's stated assumption. 2026-12-14: owner's answer to `context.md` §8 item 4 (#42, option a):
  items 1 and 2 confirmed; the layout comes from a v0 design.
