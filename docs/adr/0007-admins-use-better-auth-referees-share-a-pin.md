# 0007. Admins sign in with Better Auth; referees share one PIN and have no records

- **Status:** Superseded in part by [0016](0016-organisers-sign-up-and-platform-admins-approve-them.md) (the two `.env` admins and the one PIN; referees still share a PIN and have no records)
- **Date:** 2026-12-14
- **Source:** Product Spec v0.3 §2, §9, §17.5

## Context
Two admins run the event; about ten volunteer referees score on their own phones for one day.
Referee accounts would mean collecting and storing more personal data and a sign-up step at the
venue.

## Decision
Admins sign in with Better Auth (email + password, verification, reset; email by SMTP through a
mailbox on our domain), sessions in Postgres, two accounts. Every user record has a `role` column;
all accounts are `admin` now, an Organiser role comes later. Referees enter one shared PIN set by the
admin (stored as a hash with a PIN version on the tournament) and get a signed cookie for 12 hours
carrying the PIN version, so changing the PIN signs every referee out. Wrong PINs are limited to 5
per device per 10 minutes, counted in Postgres. A referee types a name when starting a match; it is
saved on that match only. Referees have no records.

## Consequences
No referee sign-up and no referee personal data. Anyone with the PIN can score or edit any match, so
every score change, undo and takeover is audited, and the PIN is changed if it leaks. Authentication
changes are gated (AGENTS.md §1).

## Verification
No test result was provided.

## Alternatives considered
- **Referee accounts:** more personal data and a sign-up step on event day, for no stated benefit.
- **Hand-rolled admin auth:** password reset and email verification are easy to get wrong; Better
  Auth stores its sessions in the same Postgres.
