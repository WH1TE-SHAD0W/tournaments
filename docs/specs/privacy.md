# Spec: privacy

- **Module:** what is public, retention and deletion; cuts across every module · **Prefix:** PRV · **Epic:** #33
- **Intent:** `context.md` §6 · **ADRs:** 0009 · **Design:** `docs/03-data-and-api.md` (Privacy)

## Purpose
GDPR applies (venue in Slovakia, server in Ireland) and some players are minors. Names are public;
everything else is kept to the minimum and removed when no longer needed.

## Requirements

### PRV-001 Public screens and endpoints show names and results only
- **Status:** implemented
- **Delivered by:** item 1's public name by #1411 (`publicNameSql` in `apps/server/src/modules/registration/public-name.ts`; `public-routes-walk.test.ts`, `public-name.test.ts`); #217 (item 2 for `GET /api/public/tournament`: strict response schema and the reusable field check `apps/server/src/modules/public/__tests__/public-fields.ts`); #313 (item 2 for `GET /api/player?token=`, `publicPlayerPageSchema`); #431 (item 2's test over every public endpoint: `apps/server/src/modules/public/__tests__/public-routes-walk.test.ts` walks the app's registered routes); item 4's `/turnaje` endpoint: #1026 (`publicTournamentListSchema` in `apps/server/src/modules/tournaments/validation.ts`, covered by the walk and by `apps/server/src/modules/tournaments/__tests__/tournaments.test.ts`); item 5 by #1323 (only `ineligible` on the public standings schema; `public-club-mark.test.ts`); item 5's personal-link flag by #1326 (`ineligible` on `GET /api/player?token=`; `club` keys refused by the public-fields check); item 6 by #1391 (SPN-009; the walk checks that no other public answer holds a serving time); item 7 by #1477 (the attendance words in `public-fields.ts`; `public-routes-walk.test.ts` also walks the referee and buffet GET routes); item 8 by #1660
  (`apps/server/src/modules/public/__tests__/public-fields.ts`, test `apps/server/src/modules/detection/__tests__/routes.test.ts`)
- **Acceptance:**
  1. Public pages, TV mode and public read endpoints show each player's public name (REG-008 item 5: the nickname
     when `show_name` is false, otherwise the full name) and results. The public-fields test checks that a nicknamed
     player's real name appears in no public response.
  2. They never return or show age, sex, phone, email, status other than withdrawn, or any token or
     hash; a test checks every public endpoint's response fields.
  3. Sex is visible in the admin console only.
  4. An organiser account's email and name are never public: no public page, TV mode, public
     endpoint or `/turnaje` shows them. `/turnaje` and its endpoint show a tournament's name, venue
     and date only (DSH-009); the public-fields test covers that endpoint too.
  5. The club-player mark (ADM-018) is admin-only. Public pages, TV mode, public endpoints and exports
     never return it; public standings carry only the "mimo postupu" mark (an ineligible flag on the
     standings row, and for the player's own row on the personal-link endpoint, ADM-019 item 5), and
     the public-fields test covers it.
  6. The personal-link endpoint also gives the token's holder the time of their latest serving: SPN-009.
  7. Whether and when a player arrived (ADM-021) is for the organiser's console only: no public page, TV mode, public or
     personal-link endpoint, referee or buffet answer returns it, and the public-fields test covers it. The one exception
     is the number of present players on the public page and the TV (DSH-016), with no name and no number of missing players.
  8. The SSTZ flag, its results and everything read from the register are for the organiser's console only: DET-009 item 2.
- **History:** 2026-12-14: imported from Product Spec v0.3 §13. 2026-12-18: owner decision (#971): the referee's typed name saved on the match is public once the match has started (`current.refereeName` on `GET /api/public/tables` and `/tables/:id`, null before the start or when no name was typed); queue items, the lock and device ids stay private.
  2026-12-18: owner's decision (multi-tournament platform): item 4 added (organiser accounts are never public; `/turnaje`
  shows public fields only).
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 5 added.
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 5 names the personal-link endpoint's ineligible flag for the player's own card (ADM-019 item 5).
  2026-12-20: item 5's personal-link flag delivered by #1326.
  2026-12-22: owner's decision (#1406, epic #1405): item 1 shows the public name (REG-008) instead of always the full name, and
  the public-fields test covers a nicknamed player's real name. This changes "full names" in `context.md` §6 and
  AGENTS.md working rule 2, reported to the owner. Status stays accepted.
  2026-12-22: owner's decision (#1387, epic #1386): item 6 refers to the serving time (SPN-009).
  2026-12-22: item 1 implemented via #1411; status stays accepted for item 6 (SPN-009).
  2026-12-22: item 6 delivered by #1391, the last one open; status implemented.
  2026-12-24: owner's decision (#1476, epic #1475): item 7 added. Status back to accepted until
  #1477's build.
  2026-12-24: owner's decision (#1483, epic #1482): item 7 allows the number of present players to be public.
  2026-12-24: item 7 delivered by #1477, the last one open; status implemented.
  2026-12-28: owner's request (#1654): item 8 refers to the SSTZ detections (DET-009). Status back to accepted until
  their build, after the event.

### PRV-002 The registration form explains the data use
- **Status:** implemented
- **Delivered by:** item 1 by #307; item 2 by #1661 (`registerCheck` on `GET /api/public/tournament`, the sentence in `PlayerRegistration.tsx`)
- **Acceptance:**
  1. The form states the purpose of each field, that names and results are kept for the tournament
     history, and how to ask for deletion (REG-002 item 2).
  2. While the check against the SSTZ register is on, the form also says so: DET-009 item 1.
- **History:** 2026-12-14: imported from Product Spec v0.3 §13. 2026-12-18: the deletion contact is a link to skstvo.sk (owner's answer on #307).
  2026-12-28: owner's request (#1654): item 2 refers to the SSTZ detections (DET-009). Status back to accepted until
  their build, after the event.
  2026-12-28: item 2 implemented via #1661; status implemented. That the sentence also shows while the server has not yet
  answered settled by default, 2026-12-28.
- **Default:** the sentence is left out only when the server says the check is off; while the answer is missing it is shown.

### PRV-003 Age and sex are removed after the event
- **Status:** implemented
- **Delivered by:** items 1 and 2 server side by #438 (`GET /api/admin/t/:tournamentId/players/event-data`, `POST …/event-data/remove`,
  `apps/server/src/modules/registration/event-data.ts`, `removeEventDataFromAuditEntries` in `apps/server/src/modules/audit/service.ts`,
  test `apps/server/src/modules/registration/__tests__/event-data.test.ts`); the console action with its confirmation by #443 (the card "Údaje hráčov po turnaji" on the admin Export screen,
  `apps/web/src/features/exports/EventDataCard.tsx`, tests `apps/web/src/features/exports/__tests__/EventData.test.tsx` and
  `e2e/admin-event-data.spec.ts`); item 3's table list and item 4 by #1580 (`startExpiredRowCleanup`
  in `apps/server/src/lib/expired-rows.ts`, tests `apps/server/src/lib/expired-rows.test.ts` and `apps/server/src/db/schema-tables.test.ts`;
  item 4's stored replies are removed since #705, test `apps/server/src/modules/idempotency/stored-replies.test.ts`); item 3's
  look for an error in every table by #1581 (PLT-006 item 4), test `apps/server/src/lib/errors-not-stored.test.ts`; item 2's link copy by #1643, test `event-data.test.ts`; item 5 by
  #1659 (`removeTournamentDetections`) and #1689 (the timer), test `apps/server/src/modules/detection/__tests__/queue.test.ts`
- **Acceptance:**
  1. When the tournament is completed and all its divisions are `completed`, the admin is offered an
     action that removes every player's age, sex, phone and email; it runs only with confirmation.
  2. Names and results stay until a player asks for deletion (PRV-004). So does the player's personal link, with its hash
     and its encrypted copy (PRV-005 item 1), because it opens their results.
  3. Postgres holds only business data, sign-in data, the audit log, two technical tables that a running server needs
     (stored request replies, PLT-001 item 2, and rate-limit counters, PLT-004 item 1) and the list of applied migrations.
     It never holds an application or error log, a stack trace, a request log or a browser's error report. The audit log
     is a required business record (ADM-005): it is not removed on a schedule, and item 1 and PRV-004 clean players' data
     out of it. Checked by a test that names every table with its kind and fails when a table is missing from that list,
     and by the test of PLT-006 item 4, which looks for an error in every table.
  4. The server removes rows that are no longer needed by itself, on a timer, also when nobody uses the app: stored replies
     48 hours after they were stored; rate-limit counters, some of which hold an IP address, 24 hours after their window
     started; sessions, which hold an organiser's IP address and browser, and verification codes once they have expired.
     Each goes within 10 minutes of that time while a server runs. Checked by a test for each table: an old row goes without
     any request being sent, and a row that is still valid stays.
  5. The SSTZ detections go with item 1's action, and the search cache is cleaned by item 4's timer: DET-009 items 4 and 5.
- **Default:** the action is offered for a Completed tournament and for an Archived one (archiving only follows
  Completed); a tournament with no divisions counts as having all of them completed. It removes the four fields for
  every player of that tournament, whatever their status, together with their copies in audit entries and stored
  request replies; other tournaments are untouched. Before that it is refused (`409`, `INVALID_STATE`). Running it again
  removes nothing more. The action is a card on the admin Export screen; its confirmation dialog says what goes, what
  stays and that it cannot be undone, with the focus on Cancel.
  Item 4: the timer runs shortly after the server starts and then every 10 minutes, on every running server. A failed run
  writes one log line with a code and is tried again at the next one. Dumps taken before a row was removed still hold it
  until they are deleted (PLT-007 Default).
- **History:** 2026-12-14: imported from Product Spec v0.3 §13. Phone and email added to item 1 by
  default (they have no use after the event); an admin action rather than an automatic job settled by
  default. 2026-12-14: owner's answer to `context.md` §8 item 8 (#46, option a): age is removed with
  sex, phone and email, as written. 2026-12-18: settled by default (#438): offered for Completed and Archived
  tournaments, per tournament, for every player whatever their status; audit copies and stored replies cleared too. 2026-12-18: settled by default (#443): the action sits on the admin
  Export screen, the screen used after the event. 2026-12-24: owner asked (#1559, 2026-12-24) that Postgres holds
  business data only and no logs; items 3 and 4 added, item 4's times settled by default, 2026-12-24 (owner answered
  #1564, 2026-12-24: yes to removing these rows). Status back to accepted until they are built.
  2026-12-25: item 2 names the personal link and its encrypted copy (#1643), settled by default, 2026-12-25. Status back to
  accepted until #1643's build.
  2026-12-25: item 2's copy covered by #1643; status implemented.
  2026-12-28: owner's request (#1654): item 5 refers to the SSTZ detections (DET-009). Status back to accepted until
  their build, after the event.

### PRV-004 "Delete this player" removes everything about them
- **Status:** implemented
- **Delivered by:** items 1 and 3 server side by #372 (`POST /api/admin/players/:id/delete`, `apps/server/src/modules/registration/delete.ts`, `anonymiseAuditEntries` in `apps/server/src/modules/audit/service.ts`); the confirmation that names the player by #397 (`apps/web/src/features/players/DeleteDialog.tsx`); item 2 by #396 (a `pg_dump` taken after a deletion holds no trace of the player, `apps/server/src/modules/registration/__tests__/deletion-dump.test.ts`); item 1's link copy by #1643 (`delete.ts`; a left-over one by `removeExpiredRows` in `apps/server/src/lib/expired-rows.ts`, test `expired-rows.test.ts`); item 4 by #1659 (`removeDetection` in
  `apps/server/src/modules/detection/queue.ts`, test `__tests__/queue.test.ts` there); item 5 by #1649 (`apps/web/src/features/system/SystemScreen.tsx`, test `SystemScreen.test.tsx`)
- **Acceptance:**
  1. After a confirmation that names the player, the action removes or anonymises everything about
     them: the player record, their personal link (its hash and its encrypted copy), their
     name in matches, standings and exports
     (shown as an anonymous placeholder so results stay consistent), and every audit entry that holds
     their data. No deleted player's record keeps a copy of the link: one left there by an older version of the app (after a
     rollback or during a deploy) is removed by the server itself, on the timer of PRV-003 item 4. Checked by a test that
     starts from such a record.
  2. Backups taken afterwards do not contain the player's data.
  3. The action writes an audit entry that names no personal data.
  4. The player's SSTZ detection and the cache entries of their name go too: DET-009 item 6.
  5. A copy of the database that the admin downloaded (ADM-023) is outside the app: it still holds a player who is deleted
     later, and only its owner can delete it. Restoring an older copy brings back the players deleted since, and the age, sex,
     phone and e-mail removed since (PRV-003); both have to be removed again. The "Systém" screen says so, beside the export and
     in the confirmation of the import.
- **Default:** a player with results (a group place, a match or a final placing) keeps their record's id with the name
  "Anonymný hráč", no age, sex, phone or e-mail and no working personal link, so matches, standings, the bracket and
  exports stay consistent; a player with none of these is deleted outright. A deleted player cannot be deleted again
  (not found), and a delete sent from a screen that read an older version of the record is refused (stale version).
- **History:** 2026-12-14: imported from Product Spec v0.3 §13. 2026-12-18: the Default line settled by default (#372).
  2026-12-25: item 1 names the encrypted copy of the link (#1643); that the server removes a left-over one settled by
  default, 2026-12-25. Status back to accepted until #1643's build.
  2026-12-25: the copy's removal delivered by #1643; status implemented.
  2026-12-28: owner's request (#1654): item 4 refers to the SSTZ detections (DET-009). Status back to accepted until
  their build, after the event.
  2026-12-28: item 5 added with ADM-023 (#1649), settled by default, 2026-12-28; status back to accepted until #1649's build. 2026-12-28: item 5
  delivered by #1649; status stays accepted (item 4).

### PRV-005 Secrets are stored only as hashes and never leak
- **Status:** accepted
- **Delivered by:** AC1 (database scan) by #237 and #315, its PIN copy and item 4 by #1067; item 3 for the server's Sentry reports by #124 (`apps/server/src/lib/sentry.test.ts` sends a request with a token, a name and the PIN and checks what is sent) and for an error that ends the server process by #1539 (`apps/server/src/lib/crash.test.ts`); AC2 waits for its issue; item 5 by #1543 (`log_error_verbosity=terse` in `compose/compose.yml`, `compose/staging.yml`, `compose/production.yml` and `compose/cluster/patroni/patroni.yml.tmpl`; test `apps/server/src/lib/compose.test.ts`; its checks on staging and the cluster are in `docs/runbooks/server-setup.md` 8.4 and `docs/runbooks/cluster.md` 5.6, not yet run); item 6's notes by #1544 (`docs/runbooks/server-setup.md`, `deploy-and-rollback.md` and `cluster.md`; test `apps/server/src/lib/cloudflared-log.test.ts`; its `docker inspect` check is still to run), items 7 and 9 wait for #1570 after the event; item 8's page by #1585 (`docs/runbooks/external-records.md`; checked by reading it; the owner's check in both dashboards is still to run); item 1's copy of a link and item 10's last sentence by #1643 (`apps/server/src/lib/secret-copy.ts`, `newPersonalToken` in `apps/server/src/modules/registration/service.ts`; test `apps/server/src/modules/registration/__tests__/personal-link.test.ts`); item 11 by #1649 (`apps/server/src/modules/database/`; test `apps/server/src/modules/database/__tests__/database-copy.test.ts`); item 10 by #1632 (`answerInTransaction` in `apps/server/src/modules/idempotency/service.ts`; test `apps/server/src/modules/registration/__tests__/personal-link.test.ts`)
- **Acceptance:**
  1. Personal-link tokens and the referee PIN are stored as hashes; registration has no key (REG-001). As the documented
     exceptions, each is also stored as an encrypted copy (authenticated encryption, key only in the server's `.env`,
     PLT-013) so the admin can show it again: the PIN (ADM-004) and a player's link (REG-007 item 13). Neither is ever
     stored readable, and a database dump alone reveals neither. A link's copy opens only beside the hash it was
     made with: a copy moved to another player, or left behind when the link was replaced, cannot be read. Every
     way a link is made (registration by QR code, an add, an import, "Nový odkaz") writes the hash and the copy in one
     transaction. The encrypted copy itself is in no answer (public, player, referee, buffet or admin), export (except the
     database copy of item 11), audit entry, log or error report; the test of public fields refuses it.
     The answer to a registration by QR code, with its link, is also kept encrypted for up to 48 hours (PLT-001 item 2),
     so that a phone that lost the answer still gets it.
  2. Every page and response sends `Referrer-Policy: no-referrer`.
  3. Logs and error reports (Sentry, PLT-006) never contain player names, tokens, keys or the PIN; a
     test sends a request with a token and a name and checks what is logged. The documented
     exceptions are items 6 and 8 and the Default for item 5.
  4. The PIN leaves the server only in the response of the one admin endpoint of ADM-004 item 5
     (`Cache-Control: no-store`; `401` without a console session, `403` for an organiser of another
     tournament or a referee or public request); it is in no public, referee, export,
     log, error or audit output.
  5. When Postgres refuses a row, its log keeps the error and the statement with its placeholders (`$1`), but none of
     the row's values, so removing event data (PRV-003) and deleting a player (PRV-004) leave no copy there. Every stack
     that can hold real data (the single-node Compose files and the cluster) runs Postgres with
     `log_error_verbosity = terse`. Checked by a test that reads the setting in each single-node Compose file and in the
     cluster's Patroni configuration; on staging and on every cluster node, `SHOW log_error_verbosity` answers `terse`;
     and on staging and on the cluster's current leader (standbys refuse every write), after a synthetic row is refused,
     once by a check and once as a duplicate, a search of the Postgres container's log finds both errors and none of the
     row's values.
  6. Exception for the first event: `cloudflared` logs the full address of a request that fails or that the phone
     cancels, so its own log may hold the token of a personal link, or of an admin's emailed password-reset or
     verification link. That log and every copy of its lines (`compose/deploy.sh` prints the last ones when a deploy
     fails, and the staging runner keeps that output in `deploy-logs/` on the VM) are private: only people with access to
     the VM or to the owner's Cloudflare account can read them, they are sent to no log service, and no line is ever
     pasted into an issue, a chat, a document or a support request. Every runbook step that shows this log or the output
     of a failed deploy says so next to the command. `cloudflared` keeps its default log level, so tunnel errors stay
     visible; the container's log is limited by PLT-005 item 3. Checked by reading the runbooks, and with
     `docker inspect`: no `cloudflared` container sets a log level.
  7. After the first event (not before 30 December 2026): every repeated read of the player's own data by the web app
     (the player page and the dashboard's player tab: `GET /api/player` and `GET /api/public/t/<id>/player`) sends the
     token in a request header, never in the address. Checked by a browser test (no API request from either screen has
     the token in its address) and by a server test (the header alone opens the page, and an unknown token still answers
     `404`, REG-003 item 4). The personal link itself (REG-003 item 1) and the admins' emailed links keep the token in
     their addresses until item 9 is built, so item 6 stays for those page loads.
  8. What Sentry and Cloudflare keep outside our servers is written down in one runbook page: for each kind of record,
     what it holds, how long it is kept on the plan in use, which part is personal data and who can read it. It covers
     at least Sentry's error reports (and that Sentry stores no visitor's IP address), Cloudflare's traffic and security
     analytics and its security events, Turnstile's analytics, the live view of `cloudflared`'s log and the Cloudflare
     account's audit log. Cloudflare's records hold visitors' IP addresses, browsers and the addresses of requests. All
     of it is private like item 6's log: only people to whom the owner gave access to the Sentry or Cloudflare account
     can read it. Cloudflare's records are never pasted anywhere; from a Sentry report only the error's class, code,
     stack, path, release and request id may be quoted. Full request logs (Logpush, Observability request logs) are
     switched off. Checked by reading the page, and by the owner in both dashboards before real registrations open.
     The page also lists the owner's steps in Sentry's dashboard that protect the monthly quota (PLT-006 item 7): spike
     protection on; inbound filters on for browser extensions and localhost, but not for old browsers, whose errors are
     real here; a rate limit on each project's key; and an e-mail when most of the quota is used. Each one only if the plan offers it, which is not confirmed.
     Exception for the first event: the address of a request in Cloudflare's records can hold the token of a link, for up to
     31 days. In the path: an old confirmation link, if somebody opens one (not the confirmation page of today), and an
     admin's emailed password-reset link. After the `?`: the
     personal link and an admin's emailed verification link (whether Cloudflare stores that part is not confirmed). A
     personal token opens one player's page, which shows public fields only; a reset token lets its reader set that admin's
     password until it is used or expires.
  9. After the first event (not before 30 December 2026): no link or page that the app makes from then on puts a token
     in the address of a request, so Cloudflare and `cloudflared` record none for them. Links handed out before still
     can, old confirmation links among them. This covers the personal link and the admins' two emailed links; item 7 covers the
     repeated reads. Checked by a browser test that opens each of the three links, newly made, and finds the token in the
     address of no request. How each link carries its token then, and what happens to links that were already handed
     out, is settled in the specs of those links first (REG-003, ADM-001).
  10. When the admin adds a player or makes a new link ("Nový odkaz", REG-007 items 8 to 11), the raw token is in the
      first answer to that action only (`Cache-Control: no-store`). Besides the hash and the copy of item 1 these two actions keep it nowhere on
      the server: not in the stored reply for a repeated request id (PLT-001 item 2), an audit entry, the app's log or an error
      report. What
      `cloudflared` and Cloudflare record when the link is opened later stays as in items 6, 8 and 9. Checked by a test
      that opens the stored replies of both actions and searches the audit entries and the app's log output for the token.
      The answer of "Odkaz a QR" (REG-007 item 13) also has `Cache-Control: no-store` and is never stored as a reply; the same
      test searches the audit entries and the app's log output after it.
  11. The database copy of ADM-023 is the one place where the app hands out all personal data at once, in plain form: names,
      ages, sex, phones and e-mails of every player, minors included, beside the hashes and encrypted copies of item 1. The
      owner decided this (2026-12-28). It leaves the server only in the answer to a platform admin's export
      (`Cache-Control: no-store`). Neither an exported nor an imported file, nor any part of it, is ever written to a log, an error report,
      an audit entry, a stored reply or the server's disk; a failure is logged with an error code only.
- **Default:** item 5: two rare cases can still put a value in the Postgres log, and are accepted: a value of the wrong
  type (`invalid input syntax for type integer: "…"`; the app checks types first, PLT-001) and a statement typed by
  hand with values in it. So the Postgres log is private like item 6's. The development database keeps Postgres's
  default, as it holds synthetic data only. On a running cluster the setting is applied as in the Default of PLT-005
  item 3. Item 6: an admin whose reset link failed to open asks for a new one and finishes the reset. Item 7: the header
  is `X-Player-Token`, which the server never logs. The server still accepts the token in the address, so a page opened
  before the change keeps working.
  Item 8: Cloudflare's documentation, as of December 2026, gives up to 31 days for traffic and security analytics and for
  security events on Free, Pro and Business; 7 days for Turnstile's analytics on Free; 18 months for the account's audit
  log. These figures were read through search summaries only, so where the dashboard says something else, the page follows
  the dashboard. The app cannot shorten these times. How long Sentry keeps reports is in the Default of PLT-006.
  Which Cloudflare and Sentry plans are in use is not known here: the owner checks both and the page names them.
- **History:** 2026-12-14: imported from Product Spec v0.3 §13. 2026-12-18: owner decision on #1067:
  the PIN also gets an encrypted copy; item 1 changed, item 4 added. Back to `accepted` if it was
  delivered. `context.md` §6 still says the PIN is stored only as a hash; it is human-owned and the
  owner updates it. 2026-12-18: item 4 says `403` for everyone with a session who may not see the PIN (owner's
  answer on #1067).
  2026-12-19: wording follows REG-001 (#1226, #1243): registration has no key any more; no change in behaviour.
  2026-12-24: owner asked (#1543, 2026-12-24): item 5 added (Postgres logs no row values). The owner
  approved the build on 2026-12-24. 2026-12-24: item 5 built by #1543; its checks on staging and the cluster are still to run.
  2026-12-24: owner asked (#1544, 2026-12-24): items 6 and 7 added and item 3 names the exceptions. This is the recommended
  option (a), accept it for the event and send the token in a header afterwards; the owner chose it on
  2026-12-24. Item 6 also names the admins' emailed links, which #1544 does not mention. `context.md` §6 still says tokens are
  stripped from logs; it is human-owned and the owner updates it. Rejected:
  option (b), `cloudflared` at log level `fatal`, because it also hides tunnel errors on event day, which
  `docs/runbooks/server-setup.md` uses to find faults. The Default for items 5 and 7 settled by default, 2026-12-24.
  2026-12-24: item 6's runbook notes written by #1544.
  2026-12-24: owner asked (#1559, 2026-12-24) what Cloudflare logs and for how long; item 8 added, its Default settled by
  default, 2026-12-24. 2026-12-24: owner answered #1564, 2026-12-24: tokens in Cloudflare's own records are accepted
  for the first event (item 8, named in item 3), and come out of the addresses afterwards (item 9 added).
  2026-12-24: owner asked, 2026-12-24, that Sentry fits its free plan: the dashboard steps added to item 8.
  2026-12-24: item 8's runbook page written by #1585.
  2026-12-24: corrected to match the code, 2026-12-24 (#1594): the confirmation page's address holds no token; only an
  old confirmation link, if somebody opens one, puts it in a request's address (items 7, 8 and 9). No behaviour change.
  2026-12-25: owner's decision, 2026-12-25 (#1632, "keep hash only"): item 10 added. 2026-12-25: item 10 delivered by #1632.
  2026-12-25: owner's decision, 2026-12-25 (#1643, "yes the link is stored and can be opened it is public info anyways and only the
  admin can show that link again"): item 1 adds the encrypted
  copy of a link as a second exception beside the PIN, replacing #1632's "keep hash only". `context.md` §6 changed to match
  with the owner's approval. Item 1 also names the encrypted reply to a registration by QR code, which existed before; that
  a copy opens only beside its own hash settled by default, 2026-12-25.
  2026-12-25: item 1's copy of a link and item 10's last sentence delivered by #1643.
  2026-12-28: item 11 added with ADM-023, owner's decision, 2026-12-28 (#1649): the export is plain.

### PRV-006 The hosting is allowed to hold this data
- **Status:** accepted
- **Delivered by:** the owner's confirmation of 2026-12-18, recorded in `docs/development.md` (Approvals and accounts); no test can name it, so the status stays `accepted`. Item 2: the encrypted upload to the bucket (only the encrypted file leaves the VM, written with the token scoped to that bucket) by #1352 (`compose/cluster/backup/backup-cluster.sh`, test `apps/server/src/lib/backup-script.test.ts`); deleting dumps taken before the PRV-003 removal waits for its build issue
- **Acceptance:**
  1. Before real registrations open, DkIT's written confirmation that its IT policy allows hosting
     this event's personal data, including minors', on its cluster is recorded (date and who
     confirmed, no copies of personal data) in `docs/development.md`.
  2. Personal data is held on the three DkIT VMs of the production cluster (PLT-015; one more copy than before) and,
     encrypted, in the private EU bucket (PLT-007): a Cloudflare R2 bucket with EU jurisdiction, written with a
     separate token scoped to that one bucket; the owner confirms it is covered for holding this encrypted data (2026-12-21,
     #1349). The bucket's dumps are deleted by its lifecycle rule. After the
     post-event removal of age, sex, phone and email (PRV-003), dumps taken before it are deleted from the bucket and
     the VMs (PRV-004).
- **History:** 2026-12-14: added while importing, from the spec's open question §18, so the blocker is
  tracked. 2026-12-18: owner's answer to `context.md` §8 item 9: DkIT's IT policy allows hosting this data
  on its cluster; recorded in `docs/development.md`. 2026-12-21: changed at the owner's request (HA planning session, 19–21 Dec) (#1349): item 2 added
  (three VMs, the encrypted EU bucket, deleting dumps taken before the PRV-003 removal). 2026-12-21: owner's answer (#1349): item 2's token is scoped to the one
  bucket, not write-only (R2 offers none). 2026-12-21: item 2's encrypted upload delivered by #1352.
