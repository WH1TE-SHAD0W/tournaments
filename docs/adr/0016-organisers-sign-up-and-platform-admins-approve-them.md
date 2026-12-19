# 0016. Organisers sign up and platform admins approve them; each tournament has its own referee PIN

- **Status:** Accepted
- **Date:** 2026-12-18
- **Source:** owner's decision of 18 December 2026 (multi-tournament platform), epic
  WH1TE-SHAD0W/tournaments#1018, recorded in the specs by WH1TE-SHAD0W/tournaments#1019 and #1022:
  ADM-001, ADM-002 item 3, ADM-009, ADM-010, ADM-011, SCO-001 item 6, PLT-004 item 4, PRV-001 item 4.
  This record: WH1TE-SHAD0W/tournaments#1023. Supersedes the admin part of ADR 0007.

## Context
ADR 0007 gave the app exactly two admin accounts, defined in each VM's `.env`, with no public
sign-up, because one tournament was run by two people. The owner has since decided that the app
becomes a platform: other organisers run their own tournaments on it, many tournaments exist at
once, and the first event (29 December 2026) is one of them. Two `.env` accounts cannot serve
strangers: every new organiser would need a redeploy and full access to every other organiser's
tournament and players' data, some of them minors'. An open sign-up with no gate would let anyone
create tournaments and public pages on our domain. All of it lands before the 27 December freeze,
because the schema change (WH1TE-SHAD0W/tournaments#1024) cannot come after it (ADR 0010).

## Decision
Every user record has one of two roles: **organiser** or **platform admin**. Anyone can sign up as an
organiser through Better Auth (email, password, name), must verify the email, and then waits as
**pending** until a platform admin approves or rejects the account; a pending or rejected account can
sign in but cannot create a tournament (`403`), and a rejected email cannot sign up again. Sign-ups
are rate-limited per IP address in Postgres and never reveal whether an email is registered. The
accounts in the `.env` become **platform admins**: the server creates or promotes them at start-up,
and they see, manage and approve everything, including every tournament. Each tournament is owned by
exactly one account (no co-organisers; helpers share that login), and an organiser's request about a
tournament they do not own answers `404`, revealing nothing. Sign-up, approval, rejection, archiving
and unarchiving are audited, never with a password or token. Referees keep ADR 0007's model (a shared
PIN, no accounts, no records, a name typed per match), but the PIN, its version and the referee cookie
now belong to **one tournament**; a PIN change signs out only that tournament's referees.

## Consequences
- New organisers need no redeploy and no `.env` change; the owner only approves them in the console.
- Every console query is scoped by tournament and owner. This is the main risk: one missing check
  leaks another organiser's players. The per-tournament access check (WH1TE-SHAD0W/tournaments#1025)
  is one place every console route goes through, and an end-to-end test proves two tournaments stay
  apart (WH1TE-SHAD0W/tournaments#1034). A new console route must use that check; do not add one
  that reads by ID alone.
- Organiser accounts are new personal data (email, name). They are never public (PRV-001 item 4) and
  stay out of logs, fixtures and issues like player data.
- The platform admins carry a manual duty: pending accounts wait in the console with no email alert
  (ADM-009 item 6). A slow approver delays an organiser, nothing worse.
- Public sign-up is a new public route and an abuse surface; it is rate-limited, verified by email
  and gated by approval, so an unapproved account can create nothing public.
- The existing tournament moves to a generated ID owned by the first `.env` account (ADM-013), and the
  old tournament-less routes become not-found.
- Anything that loosens the approval gate (auto-approval, co-organisers, organisers seeing other
  accounts, paid sign-in in phase 7) changes this decision: revisit this record first.
- `context.md` §1, §2 and §4 still describe one tournament and two `.env` admins until the owner
  updates them; where they disagree, the specs decide (AGENTS.md).

## Verification
No test result was provided; this record changes no code. The behaviour is tested by the issues that
build it (WH1TE-SHAD0W/tournaments#1025, #1029, #1032, #1034).

## Amendment (2026-12-18)
Asked by the owner: an organiser's request about a tournament they do not own answers `403 FORBIDDEN`,
not `404`. Tournaments are publicly findable (`/turnaje`, the public pages), so hiding that one exists
protects nothing. A tournament id that does not exist still answers `404`, and a row of another
tournament under a tournament's own routes (a table, match, division or flag) stays `404`. Nothing about
the other tournament is ever in the answer. Implemented in `lib/tournament-access.ts` (#1067).

## Alternatives considered
- **Keep two `.env` admins and add accounts by hand:** every new organiser needs a redeploy and gets
  every other organiser's data, which the privacy rules (minors, GDPR) do not allow.
- **Open sign-up without approval:** anyone could create tournaments and public pages under our domain
  with no human check; the owner wants to choose who runs events on the platform.
- **Invitation-only accounts created by a platform admin:** keeps a human gate but puts the typing on
  the platform admins and needs an invitation email flow; sign-up with approval reuses Better Auth's
  verification and puts the work on the organiser.
- **Co-organisers per tournament (memberships):** more tables, roles and access checks a week before
  the freeze; helpers share the one login instead (ADM-002 item 3).
- **One referee PIN for the whole platform (ADR 0007 as written):** a referee at one event could score
  another organiser's matches, and a PIN change would sign out every event's referees.
- **Separate deployments per organiser:** one stack per event multiplies the self-hosting work
  (ADR 0004) and the database migrations, for no benefit over scoping rows by tournament.
