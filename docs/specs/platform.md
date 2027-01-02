# Spec: platform

- **Module:** cross-cutting server conventions, operations and delivery; `apps/server/src/lib`, `compose/`, `Dockerfile`, `.github/workflows/` · **Prefix:** PLT · **Epic:** #4, #5, #6, #7, #34, #35, #36
- **Intent:** `context.md` §3, §7 · **ADRs:** 0005, 0006, 0010, 0026, 0027 · **Design:** `docs/03-data-and-api.md`, `docs/roadmap.md`

## Purpose
The conventions every module follows, and what it takes to run the app reliably on event day.

## Requirements

### PLT-001 Every mutation is a validated, idempotent, audited endpoint
- **Status:** accepted
- **Delivered by:** AC3 shared mechanism: #185; undo endpoint #363; finish endpoint #383; walkover endpoint #342 (`POST /api/referee/matches/:id/walkover`); retirement endpoint #404 (`POST /api/referee/matches/:id/retire`); correction endpoint #405 (`POST /api/referee/matches/:id/correct`); item 2's stored reply in the same transaction for the create routes by #758 (registration, adding a player, tables, divisions, split, group draw, start, group lock, tournaments) and for the playoffs routes that create a draw or matches by #1193 (seed draw, tie decider, bracket confirmation; the straight bracket draw until its retirement, #1321); item 1's routes read only the validated body and query, and a body that is not JSON is `400`, by #1191 (every module but divisions and playoffs) and #1208 (divisions and playoffs); other endpoints wait for their issues
- **Acceptance:**
  1. Every data change is an HTTP endpoint whose input is validated with zod; invalid input gets `400`
     with an error code and the failing field, never the input echoed back.
  2. Every mutation carries a request id; repeating the same request id returns the first result and
     changes nothing.
  3. A mutation on a match carries the match's version; a stale version gets `409` with the current
     state.
  4. Every mutation writes an audit entry (ADM-005).
  5. The SPA calls the API through Hono's typed RPC client.
- **Default:** (item 2) A stored reply is encrypted at rest, answers only the method and path that
  stored it, and is removed 48 hours after it was stored. A repeat that arrives while the first
  request still runs waits up to 30 seconds and then gets the first answer; after that it gets
  `409 REQUEST_IN_PROGRESS`. When a request has stored no answer within about 10 minutes (it stopped),
  its claim is removed and the next repeat runs the mutation again. A repeat
  whose reply can no longer be read, or that uses another route, gets `409 CONFLICT`, and the
  mutation never runs again. A reply that holds a personal link made by the admin is stored without the link, so a
  repeat answers the first result without it (REG-007 item 11, PRV-005 item 10).
- **History:** 2026-12-14: imported from `docs/03-data-and-api.md`. 2026-12-17: item 2's storage
  and expiry settled by default (#705).
  2026-12-21: Delivered by no longer lists the straight bracket draw as a live route; it is retired per the owner's answer on #1321, 2026-12-20 (BRK-004 item 4).
  2026-12-25: the Default names the replies stored without the personal link: adding a player and "Nový odkaz" (#1632).

### PLT-002 Public read endpoints
- **Status:** implemented
- **Delivered by:** #217, #317, #187 (items 1 and 2 for the tournament summary, standings and matches); tables with their live state by #209 (`GET /api/public/tables/:id`) and every table by #304 (`GET /api/public/tables`); the player by token by #313 (`GET /api/player?token=`); the bracket per division by #423 (`GET /api/public/bracket`); item 3 by #699 (`apps/server/src/modules/config`); item 2 checked over every public route by #431; item 3's third setting (the version) by #1545 (test `apps/server/src/modules/config/config.test.ts`)
- **Acceptance:**
  1. Public endpoints exist for the tournament summary, tables with live state, matches, standings,
     the bracket per division, and the player by token.
  2. They return public fields only (PRV-001) and need no login.
  3. `GET /api/config` gives the web app its public settings at start, so one image serves staging
     and production: the Turnstile site key, the address (DSN) the browser reports errors to and the
     running version (PLT-006 item 3), each a text or `null`. It returns nothing else (no secret,
     player or tournament data), reads a fixed list of three settings rather than the whole
     environment, and may be cached for a short time.
- **History:** 2026-12-14: imported from `docs/03-data-and-api.md`. 2026-12-17: item 3 added for #699:
  the browser learns its public settings from the server at run time instead of at build time.
  2026-12-24: owner asked (#1545, 2026-12-24): item 3 adds the running version, which PLT-006 item 3 needs in the
  browser. Status back to accepted until it is built; the owner approved the build on 2026-12-24. 2026-12-24: the version delivered by #1545.

### PLT-003 Security headers
- **Status:** accepted
- **Delivered by:** waits for its issue
- **Acceptance:**
  1. Every response sends `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` and a
     Content Security Policy that allows only the app's own origin and Cloudflare Turnstile.
  2. Cookies are `Secure`, `HttpOnly` and `SameSite=Lax`.
- **History:** 2026-12-14: imported from Product Spec v0.3 §13. Items beyond `Referrer-Policy`
  settled by default.

### PLT-004 Rate limits
- **Status:** accepted
- **Delivered by:** items 1 and 2 for registration: #707 (`REGISTRATION_RATE_LIMIT`, default 600); item 1 for the referee PIN: #708; item 4 (organiser sign-up, `SIGNUP_RATE_LIMIT`): #1025 (`apps/server/src/modules/auth/routes.ts`); item 3 (the Cloudflare rule) waits for the owner's setup (#94)
- **Acceptance:**
  1. Limits are counted in Postgres (`RateLimit`: key, count, window start): registration per IP
     (default 600 attempts per 10 minutes, adjustable in the server's configuration without a new
     image; refused attempts count as well) and the referee PIN per device (SCO-001).
  2. Over a limit the server answers `429` with the seconds to wait.
  3. Cloudflare rate limiting at the edge is configured in front of `/register` and `/api`.
  4. Default: organiser sign-up (ADM-009) is limited per IP address, counted in Postgres like item 1:
     10 attempts per hour, refused attempts included, adjustable in the server's configuration
     without a new image; over the limit `429` with the seconds to wait (item 2).
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.6. The registration limit settled by
  default.
  2026-12-17: owner's decision: players register over the venue's Wi-Fi, where everybody shares one
  internet address, and about 200 people register in a short time, so the default registration limit
  goes from 10 to 600 per 10 minutes (room for three attempts each, since refused attempts count too).
  Bots are stopped by the registration key (REG-001) and Turnstile (REG-002), not by this limit.
  A repeated request id is not counted once its first answer is stored: it is answered from that reply before the
  limiter runs. A repeat sent while the first request is still running is counted.
  2026-12-18: owner's decision (multi-tournament platform): item 4 added; its numbers settled by default, 2026-12-18.
  2026-12-19: REG-001 has no key any more (#1226), so bots are stopped by Turnstile (REG-002) and this limit; the
  limit itself is unchanged.

### PLT-005 Health check and uptime monitor
- **Status:** accepted
- **Delivered by:** item 1 (`GET /health`: database answers, migrations applied, LISTEN connection up): #256; item 2 waits for its issue; item 3 by #1545 (`x-log-limit` in every Compose file, test `apps/server/src/lib/compose.test.ts`; its check with `docker inspect` is still to run); item 4 by #1583 (`compose/ansible/roles/release/tasks/main.yml` and `compose/backup.sh`, test `apps/server/src/lib/log-limits.test.ts`; its check on staging is still to run); item 5 by #1584 (`compose/logs.sh`, test `apps/server/src/lib/logs-script.test.ts`; its check on the cluster is still to run)
- **Acceptance:**
  1. `GET /health` answers `200` when the server can query Postgres and its `LISTEN` connection is up,
     `503` otherwise, with no personal data.
  2. An external monitor outside DkIT checks the public address and `/health` and alerts a phone.
  3. A container's log cannot fill a VM's disk, however the VM was set up. Every service in every Compose file
     (`compose/*.yml` and `compose/cluster/cluster.yml`) sets its own log limit: driver `json-file`, at most 3 files of
     10 MB each, the same as Docker's own configuration written by Ansible. Checked by a test that reads each Compose
     file, and on staging and every cluster node: `docker inspect -f '{{json .HostConfig.LogConfig}}'` shows
     `json-file`, `max-size` `10m` and `max-file` `3` for every container of the stack.
  4. The two log files that a deploy and a backup write next to the `.env` do not grow without end either: `deploy-logs/`
     keeps the output of the newest 5 deploys, and a single-node VM's `backup.log` is at most 2 files of 1 MB. Checked by a
     test of what writes them (more than 5 deploy outputs and a `backup.log` over 1 MB leave only that much), and on
     staging by listing the files after a deploy. The cluster's backup and watchdog write to the systemd journal, which has
     its own size limit.
  5. The logs of all nodes can be read together with one command. A script in `compose/`, run on the owner's machine,
     connects to each node over SSH, reads the log of one service (the app, unless another one is named) and prints the
     lines in order of time, each with its node's name in front. It can keep only the lines that hold a given text, such as
     a request id (PLT-006 item 5), and only those since a given time. It only reads: it starts no service, changes nothing
     on a node and writes no file; the lines go to the reader's terminal and nowhere else. The given text is searched for as
     it is and never run as a command. When a node cannot be reached, the script names it, still prints the lines of the
     others and ends with an exit code that is not 0. Checked by a test with stand-ins for SSH and Docker: three nodes in
     order of time, the filter (also with quotes, `$` and `;` in the text), one node away, and no command that writes;
     and once on the cluster before the event, by finding one request by its id.
- **Default:** The `/health` migration check passes when the database has applied at least as many
  migrations as the running image lists, so a rollback to an older image on a newer database stays
  healthy; fewer applied than listed is `503`. The database check uses its own connection with one
  2-second limit, so a hanging database cannot use up the app's connections. Item 3: Ansible's limit in
  Docker's configuration stays, for containers started outside a Compose file. A limit takes effect only when a
  container is created again, and a normal cluster deploy recreates only `migrate`, `app` and `cloudflared`. So on a
  cluster that already runs, the limit (and PRV-005 item 5) is applied to the other services one node at a time,
  standbys first and the leader last, before the freeze or after the event, never during play.
  Items 3 and 4 limit logs by size, not by time, so a quiet server can hold a line for weeks. Creating a container again,
  as a deploy does for the app, deletes its lines. What was only logged and not sent to Sentry (PLT-006 Default) is
  then gone, and this is accepted.
  Item 5: the nodes' addresses come from a file or arguments of the reader, outside the repository, and are never written
  into it. The same command works for a stack on one VM. The order between two nodes is only as exact as their clocks.
  What the script prints for `cloudflared` or Postgres is private like the log itself (PRV-005 item 6 and its Default for
  item 5), and the script says so when one of them is named.
  **Later:** a central store for the logs (Loki or another stack) is decided after the first event (#1569). It would move log
  lines off the VMs, so PRV-005 is looked at first.
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.6. 2026-12-17: migration check and
  database limit settled by default. 2026-12-24: owner asked (#1545, 2026-12-24): item 3 added; its Default settled by
  default, 2026-12-24. 2026-12-24: item 3 built by #1545. 2026-12-24: owner asked (#1559, 2026-12-24) that no log grows without end; item 4 added, its
  numbers and what a deploy deletes settled by default, 2026-12-24. 2026-12-24: owner answered #1564, 2026-12-24: Docker keeps
  the newest 30 MB of each container and a failed deploy's output stays on the VM, limited (items 3 and 4 as written); a
  script reads the logs of all nodes now, a central store is decided later: item 5 added, its Default settled by default,
  2026-12-24. 2026-12-24: item 4 built by #1583. 2026-12-24: item 5 built by #1584.

### PLT-006 Error reporting without personal data
- **Status:** accepted
- **Delivered by:** SPA half (AC1 SPA, AC2 SPA filter, CSP ingest origin) by #123; server half (AC1 server, AC2 server filter) by #124: `createSentryReporter` and `scrubServerEvent` in `apps/server/src/lib/sentry.ts`, off unless `SENTRY_DSN` is set, wired in `apps/server/src/index.ts` next to the log reporter, test `apps/server/src/lib/sentry.test.ts`. #756 (item 1, server): unexpected errors in registration, the audit log and the admin export reach the shared handler, which reports each once through its report hook (`registerErrorHandlers` in `apps/server/src/lib/errors.ts`; the default `createLogReporter` in `apps/server/src/lib/logger.ts` writes one redacted log line), test `apps/server/src/lib/unexpected-errors.test.ts`. #1539 (item 1, server): an error nobody caught is logged without its message, reported once and ends the process with code 1 (`apps/server/src/lib/crash.ts`); Sentry gets a copy of each error without its message (`safeError` in `apps/server/src/lib/error-info.ts`), test `apps/server/src/lib/crash.test.ts`. #1538 (item 1, server): a failure behind a public read reaches the shared handler, so it is logged and reported once; an answer that fails its schema with issue codes and paths only (`publicRoute` in `apps/server/src/modules/public/respond.ts`), tests `apps/server/src/lib/unexpected-errors.test.ts` and `apps/server/src/modules/public/__tests__/public-tournament.test.ts`. Item 7 by #1578, in place of #1541's limits: `limitReport` in `apps/web/src/lib/sentry-limit.ts` (failed API calls by status and code since #1563; test `apps/web/src/lib/sentry.test.tsx`) and `createReportLimit` in `apps/server/src/lib/sentry-limit.ts` (test `apps/server/src/lib/sentry.test.ts`); item 5's sign-in errors, `500` raised on purpose and outage report by #1579: `reportFailure` in `apps/server/src/lib/errors.ts`, `handleAuthRequest` in `apps/server/src/modules/auth/auth.ts` and `reportOutage` in `apps/server/src/lib/sentry.ts` (also item 7's outage kind), test `apps/server/src/lib/unexpected-errors.test.ts`. #1548: errors inside the Turnstile script arrive with their message, file and stack, in WebKit only those thrown while it loads (`crossorigin` on its tag in `PlayerRegistration.tsx`, tests `turnstile-widget.test.tsx`, `sentry.test.tsx` and `e2e/registration-states.spec.ts`). The log lines of failures that were silent by #1542, with the reporter passed to the buffet and tournament routers: test `apps/server/src/lib/silent-failures.test.ts`. #1558: the same for diploma files that are not deleted. One request id by #1540: `apps/server/src/lib/request-id.ts` (test `apps/server/src/lib/request-id.test.ts`) and, in the web app's reports, `requestIdOf` in `apps/web/src/lib/sentry-scrub.ts` (test `apps/web/src/lib/sentry.test.tsx`); item 3 by #1545: `APP_RELEASE` in each Compose file, `releaseOf` in `apps/server/src/lib/release.ts`, tests `apps/server/src/lib/sentry.test.ts`, `apps/web/src/lib/sentry.test.tsx` and `apps/server/src/lib/compose.test.ts`; its check on staging is still to run; item 4's test by #1581: `apps/server/src/lib/errors-not-stored.test.ts`; item 5's browser rule by #1612: `isReportedByServer` in `apps/web/src/lib/sentry-scrub.ts`, test `apps/web/src/lib/sentry.test.tsx`; item 6 by #1582: `rayIdFrom` in `apps/server/src/lib/request-id.ts`, test `apps/server/src/lib/request-id.test.ts`
- **Acceptance:**
  1. Sentry (free tier) receives errors from the SPA and the server.
  2. A `beforeSend` filter strips player names, tokens, query strings, cookies and request bodies
     (PRV-005).
  3. Every event from the SPA and from the server carries the running version in Sentry's `release` field, so an error
     can be tied to a deploy or a rollback. The value is the image tag, the full 40-character commit SHA (PLT-008
     items 1 and 7), exactly as it is: the filter of item 2 does not mask or shorten it, also when it holds a long run of
     digits. Checked by a test on each side with a synthetic SHA that holds ten digits in a row, and on staging: a
     synthetic error from the browser and one from the server show the deployed tag as their release.
  4. The app keeps no log of its own. The server writes its log lines to standard output and standard error only. They are
     kept in Docker's rolling files (PLT-005 item 3) and, after a failed deploy, in that deploy's saved output (PLT-005
     item 4). The server writes no log file, and no log line, error message or stack trace goes to Postgres (PRV-003 item
     3). Checked by a test: after an unexpected error whose class name holds a known marker, the marker is in the output and
     in no row of any table, and the server wrote no file except the counter of item 7.
  5. One error can be followed from the browser to the server's log:
     - **What is reported:** every server error answered with `500` and every crash sends one report to Sentry, within the
       limits of item 7. This includes two kinds that are only logged today: an error inside sign-in (Better Auth
       answers it itself) and a `500` that our own code raises on purpose.
     - **A database outage:** answers of `503` because the database is away or too busy (PLT-017) send at most one report a
       minute from each running server, all codes and routes together, and Sentry shows them as one issue. An error inside
       sign-in with the same cause counts as this outage too, whatever its answer's status. Item 7 limits these
       reports further. Each failure still has its log line.
     - **What a report holds:** the release (item 3), the error's class, its database code if it has one and the stack; for
       an error in a request also the request id, the method and the path. Item 2's filter applies.
     - **Request id:** the same id is in the answer's `X-Request-ID` header, on every server log line about that request and
       in the report. An incoming id is used for this only if it is a UUID; otherwise the server makes a new one, and the
       text that was sent is never logged, reported or returned. Recognising a repeated request (PLT-001 item 2) still
       uses the id as it was sent. A resend carries the same id, so its lines are told apart by their time.
     - **Browser:** a `500` is reported by the server only. When the browser does report an error that an answer of our API
       caused, the report carries that answer's request id as a tag.

     Checked by tests: for one failing request, one Turnstile failure and one `503`, the header and every log line hold the
     same id; a failing query, a failing query during sign-in and a `500` raised on purpose each send one report with that
     id; an incoming id that is not a UUID appears in no log line, report or answer; a browser report caused by an API
     answer holds its id; 100 requests that fail because the database is away within a minute, on two routes and in
     sign-in, with two codes, send one report, and one more goes out in the next minute.
  6. Cloudflare's Ray ID (the `CF-Ray` header) is on the same log lines and in the server's report, so that an error can be
     matched to Cloudflare's own records. It names nobody by itself; in our Cloudflare account it leads to the visitor's IP
     address (PRV-005 item 8). It is used only when it is 16 hex digits, with or without a dash and a three-letter place
     code; anything else is dropped. The filter leaves it exactly as it is, also with a long run of digits. Checked by a
     test with a Ray ID that holds ten digits in a row, and with a malformed one.
  7. What we send is limited so that it should fit the free Sentry plan: 5,000 errors a month for all our servers and
     browsers together. Only error reports are sent: no tracing, session replay, profiling, Sentry Logs or attachments. The app keeps to these limits,
     also after a reload or a restart. "An hour" is any 60 minutes and "a day" is any 24 hours.
     - **Each browser:** at most 3 reports a day, counted in the browser's storage. Of these at most 1 with the same error
       class and first stack position, and at most 1 "Script error." (another site's script, no details), which is tagged
       and grouped as one issue. Errors kept from before Sentry started count too. A browser that cannot store the count
       sends nothing.
     - **Each server:** at most 10 reports an hour and 20 a day, crashes and database outages included. Of these at most 3
       an hour and 6 a day of one kind, so that one old fault cannot hide a new one. A kind is the same error class,
       database code and route (a different id in the path is the same route); for a crash the first stack position takes
       the place of the route. All database outages together are one kind (item 5).
     - **The server's count** is kept in one small file in the container's temporary folder, so it survives a restart. A
       report is counted before it is sent. A missing file starts a new count, a damaged one is replaced and counts as a
       day used up, and when the file cannot be written the server sends nothing. In the last two cases one log line says so.
     - Both counts hold numbers, times and hashes only.
     - **What is not sent:** a server failure above a limit still has its own log line, and once an hour one line says how
       many reports were held back. A browser error above the limit is not recorded anywhere.

     | Estimate for a bad time | Reports |
     |---|---|
     | Event day: 265 browsers (250 viewers, 10 referees, 5 admins) x 3, and 4 servers (3 production, 1 staging) x 20 | 795 + 80 = **875** |
     | A month: 4 servers failing without a pause x 31 days, the event day's browsers, 30 browsers at the rehearsal | 2,480 + 795 + 90 = **3,365** |

     About 1,600 are left for more browsers (250 is viewers at one time, and one phone can hold several browsers) and for
     deploys: a deploy makes a new container and starts its count again, and staging is deployed on every push to `main`.
     So this is an estimate, not a guarantee. When the quota is used up, Sentry drops further reports and the server's log
     lines stay.

     Checked by tests with a test clock: a browser that reloads 50 times with the same error sends 1 report, and with 50
     different errors 3; 500 failing requests of 20 kinds within an hour send 10 reports, and the log says how many were
     held back; a server that fails in many ways all day sends 20; after one fault has used its 6, a different one is still
     sent; an outage of three hours sends 6; a server that crashes and restarts 50 times within an hour sends 3; with an
     unwritable file, and in a browser without storage, nothing is sent; neither side's Sentry settings turn on anything
     but errors.
- **Default:** Item 7: in the browser, failed API calls with a different status or code are different errors, within the 3 a
  day (all are thrown at the same place, so the first would hide the others), and a damaged count is replaced and counts as
  a day used up, as on the server. What a server held back because its file cannot be written is in the hourly number too.
  A failure that no screen shows (the Turnstile check, a reply that cannot be saved, storing and removing sponsor files,
  removing diploma files, diploma analysis) writes one log line with a fixed message and a code; a Turnstile outage is a warning, a refused
  token is not. The server also logs when live updates reconnect and, once a minute, how many sockets are open.
  Every request has one id: the client's `X-Request-ID` if it is a UUID, otherwise a new one. Every log line about the
  request holds it, and so do its Sentry report (tag `request_id`) and the answer's `X-Request-ID` header; the browser's
  report of a failed API call holds the same id. Other text sent as an id is never logged or reported. Record ids
  (UUIDs) stay readable in reports from both sides; personal tokens are masked.
  Item 5: the browser still reports a `500` that did not come from our server (an answer without the `X-Request-ID`
  header) and a good answer that the app cannot read, which it shows like a `500`: the server knows of neither.
  Item 6: the Ray ID is `rayId` on a log line and the tag `ray_id` in a report.
  Item 3: the stack passes its image tag to the app container, and the browser learns it from
  `GET /api/config` (PLT-002 item 3). A page therefore reports the version of the server it asked, which can differ
  from its own files around a deploy or rollback (the answer is cached for up to a minute, cluster nodes change one at a
  time, and an installed app may still run the previous files); a browser error from that time may belong to the version
  before or after. Without a tag (development, tests), or with one that
  is not 40 lowercase hex characters, events are sent without a release. Uploading source maps, so
  that the SPA's stack traces are readable, waits until after the event (#1571): it needs a Sentry token.
  Items 4 and 5: some failures are only logged and not reported to Sentry: a failure that no screen shows (for example
  the Turnstile check, an e-mail that could not be sent, live updates, a clean-up run), a failed migration, and a start
  that the server ends itself, after its settings check or when it cannot create the admin accounts. The deploy's health
  check shows a start that failed; on the cluster a single node that cannot start later on shows only in its own log and
  in Docker's status. Any other crash while the server starts, also one caused by a setting that is only read later
  (such as the sign-up limit), is reported like every crash, within item 7's limits.
  Postgres's own log holds no request id: its line is found by comparing the times. The app's error already holds the
  database code and the place in our code.
  Sentry keeps the reports for as long as its plan says, and the app copies them nowhere else. Sentry's documentation, as
  of December 2026 and read through search summaries only, gives 30 days on the free Developer plan and 90 days on Team
  and Business; a later upgrade does not lengthen what is already stored. The owner checks which plan is in
  use; the free plan's 30 days cover the event.
  Item 7: the figure of 5,000 errors a month was read through search summaries only; the owner checks it in the dashboard,
  and when it is lower the limits are lowered in proportion. The Sentry address is public, as every browser needs it, so
  somebody could send reports that are not ours. Only the limits in Sentry's own dashboard help against that (PRV-005 item
  8). If staging uses too much of the quota, the owner empties `SENTRY_DSN` on staging, after item
  3's check there is done.
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.6. 2026-12-24: report limits settled by
  default. 2026-12-24: log lines for silent failures settled by default; 2026-12-24: diploma files added (#1558). 2026-12-24: failed API calls counted by status and code (#1563).
  2026-12-24: one request id on log lines, reports and answers settled by default (#1540).
  2026-12-24: owner asked (#1545, 2026-12-24): item 3 added,
  its Default settled by default, 2026-12-24. Status back to accepted until it is built. 2026-12-24: item 3 built by #1545;
  status stays accepted until its check on staging has run. 2026-12-24: owner asked
  (#1559, 2026-12-24) for full tracing of errors in Sentry with no log kept in the app; items 4 and 5 added, their
  Default settled by default, 2026-12-24. 2026-12-24: owner answered #1564, 2026-12-24: a database outage reaches Sentry, at
  most one report a minute from each server (item 5), and Cloudflare's Ray ID is logged and reported (item 6 added).
  2026-12-24: owner asked, 2026-12-24: "It has to fit into sentry free tier": item 7 added, its numbers settled by default,
  2026-12-24; it replaces the limits of #1541. 2026-12-24: item 7 built by #1578 and its outage kind, with the rest of item 5, by #1579; its first Default
  lines settled by default, 2026-12-24. 2026-12-24: item 6 built by #1582, its Default settled by default,
  2026-12-24. 2026-12-25: item 5's browser rule built by #1612, its Default settled by default, 2026-12-25.

### PLT-007 Backups on event day
- **Status:** accepted
- **Delivered by:** under the wording before 2026-12-21 (every 15 minutes, copied to another host): item 1 by #205 (`compose/backup.sh`, `compose/backup.crontab`, test
  `apps/server/src/lib/backup-script.test.ts`); item 2 in part: the restore command `compose/restore.sh` by #748 (test
  `apps/server/src/lib/restore-script.test.ts`) and the steps in `docs/development.md` by #228; the rehearsal test (#252)
  waits for its issue. Under the 2026-12-21 wording: item 1 and the Default by #1352
  (`compose/cluster/backup/backup-cluster.sh` with `tournaments-backup.service` and `.timer` on the cluster;
  `compose/backup.sh` and `compose/backup.crontab` on the single node; test `apps/server/src/lib/backup-script.test.ts`);
  the bucket's lifecycle rule and its token scoped to that bucket are set by the owner; item 2's restore steps (decrypt
  with the offline key, then restore) in `docs/runbooks/backup-and-monitoring.md` step 6 and, for the cluster,
  `docs/runbooks/cluster.md` section 7, tried first in the failover drill (#1358; not yet run); item 3 by #1545 (the call in `compose/cluster/backup/backup-cluster.sh`, test `apps/server/src/lib/backup-script.test.ts`; the owner sets up the monitor and tries the alert, `docs/runbooks/backup-and-monitoring.md` 5.1)
- **Acceptance:**
  1. Every **5 minutes**, a dump of the production database is taken from a standby (from the leader when no standby
     is left). It is **encrypted on the VM** to the owner's public key and uploaded to a **private bucket in the EU**,
     outside DkIT (a Cloudflare R2 bucket with EU jurisdiction). The VMs hold only the public key.
  2. Restoring the newest dump into an empty database is tested at the rehearsal; the steps are in
     `docs/runbooks/backup-and-monitoring.md`.
  3. When good backups stop, the owner's phone is alerted. A run that uploaded its dump calls one address at a
     monitoring service outside DkIT, and that service alerts the phone when no call came for 15 minutes. A run that
     failed (exit code 1), was not uploaded (2), was skipped during a deploy (0, no dump) or was not this node's turn
     (3) makes no call. Checked by a test of the backup script with a stand-in for the call, one case per outcome, and on
     staging: with the backups stopped, the phone gets an alert, and it clears after they start again.
  4. The export and import of ADM-023 are a second, separate way: the admin takes a plain copy by hand and keeps it. They
     do not replace, stop or change these backups or `compose/restore.sh`, and need no key. Both use the same file format.
- **Default:** exactly one node uploads each run: the first streaming standby in the inventory's order, or the leader
  if there is none. Object names are `production/<UTC date>/<UTC time>.dump.age`. The VM keeps the newest 288 dumps
  (24 hours). The bucket's token is an Object Read & Write token scoped to that one bucket (R2 offers no write-only token); the script only uploads. Deleting the dumps is a lifecycle rule on the
  bucket (7 days), set by the owner.
  Item 3: one address per stack, shared by all cluster nodes; 15 minutes is three missed runs. The address is a setting in
  the VM's `.env`, `https` only, and is treated as a secret: never in the repository, a log line or an error. The call
  carries no data: no body, dump name, host name or error text. It has a limit of 10 seconds; a failed
  call writes one log line without the address and never changes the run's exit code. Without the setting no call is
  made. The owner sets up the monitor, together with PLT-005 item 2 (#282), and pauses it when the backups are turned
  off after the event.
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.4. 2026-12-19: item 1 delivered by #205; the Default
  line settled by default (#205). 2026-12-19: the restore command delivered by
  #748. 2026-12-19: the restore steps written by #228 (not yet tried on staging). 2026-12-21: changed at the owner's request (HA planning session, 19–21 Dec) (#1349): 15 → 5 minutes, encrypted on the VM to the owner's public key, uploaded to a private EU bucket
  outside DkIT, taken from a standby of the PLT-015 cluster; the restore steps move to
  `docs/runbooks/backup-and-monitoring.md`; the Default (rsync to a backup host, 96 dumps) is replaced. 2026-12-21: owner's answer (#1349): R2 has no write-only token, so the Default names a read & write token scoped to the one bucket. 2026-12-21: item 1 and the Default delivered by #1352 (cluster and single node). 2026-12-21: item 2's restore steps moved to `docs/runbooks/backup-and-monitoring.md` by #1358. 2026-12-24: owner asked (#1545, 2026-12-24): item 3 added; its Default settled by
  default, 2026-12-24. 2026-12-24: item 3's call built by #1545.
  2026-12-28: item 4 added with ADM-023 (#1649), settled by default, 2026-12-28.

### PLT-008 Build and deploy
- **Status:** accepted
- **Delivered by:** `Dockerfile` (item 1 — #97); GHCR push (item 1, #139; the production Patroni image `compose/cluster/patroni/Dockerfile`, same tag, #1351) and continuous delivery to staging (item 3, staging only, #1201) now in the one pipeline: `.github/workflows/pipeline.yml`, `.github/workflows/pr.yml`, `.github/workflows/main.yml` (item 7, #1301), with `compose/ansible/deploy-local.yml`, `compose/ansible/runner.yml`; item 2's production cluster stack `compose/cluster/cluster.yml` (one `cloudflared` per VM, #1354); item 3's production deploy `compose/ansible/cluster-deploy.yml`, one node at a time with `image_tag=previous` as the rollback (#1355); the cluster playbooks and `compose/cluster/` checked in `.github/workflows/ansible.yml` on every pull request that touches them (#1357); remaining items wait for their issues
- **Acceptance:**
  1. GitHub Actions builds one Docker image (server + built SPA) and pushes it to GHCR, tagged with the
     commit.
  2. Staging and production are separate Compose stacks on separate VMs. **Production is the three-VM cluster of
     PLT-015**, with one `cloudflared` per VM. Staging stays one VM with its own tunnel: the app, Postgres with a
     named volume, a one-off `migrate` container that runs before the app, and two `cloudflared` replicas; it also
     tests the single-node fallback. While the cluster cannot run, production is the Hetzner VM of PLT-018.
  3. Deploying staging is changing the image tag in Compose or Arcane; deploying production is `cluster-deploy.yml`,
     one node at a time; rollback is the previous tag.
  4. Secrets live in a `.env` on each VM outside the repository; the repository has only
     `.env.example`.
  5. No public inbound ports are open at DkIT. For the three-node production cluster (`PLT-015 item 5`),
     inter-node cluster ports (`5432`, `2379`, `2380`, `8008`) are reachable only from the three cluster
     VMs' IPv4 addresses on the private LAN, enforced by each VM's host firewall (`nftables`). The Hetzner VM's
     inbound rules are PLT-018 item 2.
  6. Host names are configuration, not code: each stack's public host is set in its `.env` and its
     Cloudflare Tunnel by the owner, and the repository names none. The staging host is chosen; the
     production host is chosen once staging runs.
  7. One CI/CD pipeline. The check and test jobs are defined once, in a reusable workflow
     (`.github/workflows/pipeline.yml`), and two entry workflows call it; the image push and the deploy job live
     only in the main entry, never in `pipeline.yml`. Stages run in order; the jobs inside a stage run in parallel:
     - stage 1: `checks` (lint, type check, no tracked `.env`, schema matches migrations, i18n keys, build),
       `factory` and, on pull requests only, `pr-body`;
     - stage 2, after stage 1: `tests` (rules and web, server 1/2, server 2/2), `playwright-webkit` (1/6 to 6/6, each
       within 20 minutes) and `image smoke`;
     - the `ci` gate, green only when every job before it passed.

     The **pull request entry** (`.github/workflows/pr.yml`, a pull request to `main`) runs only these stages: it
     pushes no image, has no deploy job and nothing on a self-hosted runner. The **main entry**
     (`.github/workflows/main.yml`, a push to `main` or a manual run) runs them, then pushes the image to GHCR
     tagged with the full commit SHA, then deploys staging on the self-hosted runner (backup, migrate, start,
     health check), as one run. The deploy job exists only in the main entry, and it keeps every guard: this
     repository only, from `main` only, a SHA of exactly 40 lowercase hex characters that must be on `main`, a
     checkout that keeps no credentials, and the pinned Ansible in its own virtual environment. The staging
     runner's job guard on the VM admits only the main entry's jobs from `main` of this repository, started by a
     push to `main` or by hand; it is updated and re-installed on the staging VM before the pipeline is merged.
     `image.yml` and `deploy-staging.yml` are removed, and the `factory` and `pr-body` checks move into the pipeline.
- **Default:** item 7: main-entry runs never overlap and a running one is never cancelled (concurrency group
  `pipeline-main`). A run deploys its own SHA once its own image is pushed, even when `main` has since moved on by
  bot-only commits (the roadmap refresh, FAC-015); it skips the deploy when a newer commit by anyone else is on
  `main`, because that commit's own run deploys it, so an older version never lands after a newer one. A manual run
  takes an optional `sha`: given, it deploys the image already in GHCR for that commit on `main`, with no checks,
  tests or build; empty, it runs the whole chain for the head of `main`. The required status checks keep their job
  names (`checks`, `tests (…)`, `playwright-webkit (n/6)`, `image smoke`, `ci`, `factory`, `pr-body`); GitHub
  reports a reusable workflow's jobs with the calling job's name in front (`pipeline / checks`), so branch
  protection is changed to the reported names before the pipeline is merged. `status-labels` stays in its own
  workflow (`issue-status.yml`) and keeps its name.
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.1, §17.7. 2026-12-14: owner's answer
  to `context.md` §8 item 10 (#51): staging host chosen by the owner, production later; item 6
  added. 2026-12-15: item 1 GHCR push workflow delivered by #139. 2026-12-19: continuous delivery to staging
  (self-hosted runner, workflow_run on main) added at the owner's request (#1201). 2026-12-20: item 7 added: one
  CI/CD pipeline from checks to the staging deploy (owner's request, 2026-12-20, #1301; supersedes #1299); its
  Default settled by default, 2026-12-20. 2026-12-20: item 7 delivered by #1301. 2026-12-21: changed at the owner's request (HA planning session, 19–21 Dec) (#1349): item 2: production is the three-VM cluster of PLT-015 (one `cloudflared` per VM) and staging
  stays one VM (owner's update on #1349, 2026-12-21, replacing the draft's three-VM staging); item 3: production deploys with
  `cluster-deploy.yml`, one node at a time. 2026-12-21: item 2's cluster Compose stack delivered by #1354. 2026-12-21:
  item 1: the main entry also pushes the Patroni image (`tournaments-patroni`, same full-SHA tag) for the PLT-015
  cluster (#1351). 2026-12-21: item 3's `cluster-deploy.yml` delivered by #1355 (not yet run on the VMs). 2026-12-21: the production deploy, rollback and the single-node fallback written in `docs/runbooks/cluster.md` by #1358. 2026-12-21: item 5 updated at the owner's request (first cluster setup): Tailscale dropped for now in favour of direct LAN between the three cluster VMs, guarded by a host `nftables` allowlist (see `PLT-015` and ADR 0027 amendment). 2026-12-21: the cluster's CI checks delivered by #1357. 2026-12-25: items 2 and 5 point to PLT-018, the Hetzner fallback, added at the owner's request (#1629). 2026-12-28: owner's decision (#1678): the
  WebKit tests run in 6 shards with a 20-minute limit each, instead of 3 shards and 15 minutes (item 7, Default). 2026-12-29: item 3's staging deploy job runs only when the repository variable `STAGING_RUNNER` is `true`: no staging runner exists since the platform loss, and its queued job held every later main run behind it (#1721).

### PLT-009 CI on every pull request
- **Status:** implemented
- **Delivered by:** Playwright WebKit setup at phone and TV sizes: `e2e/` (#87); PR CI: `.github/workflows/pipeline.yml` called by `.github/workflows/pr.yml` (#114, #136, #137, #1301); final `ci` gate also fails on the WebKit job (#822)
- **Acceptance:**
  1. Every pull request runs lint, type check, unit tests (rules and server, against a Postgres service
     container), the schema-matches-migrations check and the build; a failure blocks the merge.
  2. Playwright WebKit tests at phone and TV size run on every pull request that changes `apps/web`.
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.7. Item 2 settled by default. 2026-12-15: item 1 and 2 delivered by #114, #136, #137. 2026-12-20: these checks run as the stages of the one pipeline (PLT-008 item 7), from the pull request entry
  (owner's request, 2026-12-20, #1301).

### PLT-010 Works on ordinary phones as a PWA
- **Status:** accepted
- **Delivered by:** item 2: manifest and icons by #174; the service worker for the shell by #196 (`apps/web/src/sw.ts`); items 1 and 3 wait for their issues
- **Acceptance:**
  1. Every screen works on current iOS Safari and Android Chrome with no install.
  2. The app is installable to the home screen (web manifest, icons, service worker for the shell).
  3. Tap targets are large (at least 44×44 CSS pixels) and TV mode has high contrast.
- **History:** 2026-12-14: imported from Product Spec v0.3 §3, §13.

### PLT-011 Slovak sample data and an auto-played rehearsal
- **Status:** implemented
- **Delivered by:** `apps/server/src/modules/tournament/seed.ts` (item 1 — #121); `apps/server/src/scripts/auto-play.ts`, `pnpm auto-play` (item 2 — #424); `apps/server/src/lib/prod-guard.ts` (item 3 — #151, allow-list #1007)
- **Acceptance:**
  1. One seed script creates a tournament with synthetic players with Slovak names in every default
     division, for development, tests and the rehearsal.
  2. A rehearsal script auto-plays matches through the real endpoints (taps, set and match prompts) so
     the TV, standings and bracket can be watched end to end.
  3. Neither script runs against production unless a flag names it.
- **Default:** item 3 is an allow-list: a script runs only when the target is on `localhost`, `127.0.0.1` or
  `::1`, or `ALLOW_SEED=1` is set (local and staging only); `NODE_ENV=production` is always refused; `--allow-prod`
  is the one override. The seed refuses a database that holds a tournament unless `--replace` is given.
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.4 and `docs/roadmap.md`. Item 3 settled
  by default. 2026-12-18: item 3 made an allow-list and the seed made to refuse an existing tournament, settled by
  default (#1007).

### PLT-012 Theme
- **Status:** accepted
- **Delivered by:** item 4 by #1292 (the logo SVG, icons and web app) and #1294 (PDFs, sign-in
  e-mails, default tournament name); item 5 by #1709 (`apps/web/src/lib/theme.ts`, `components/ThemeToggle.tsx` in every
  header; `lib/theme.test.tsx`, `e2e/global-theme.spec.ts`, `e2e/header-narrow.spec.ts`) and #1713
  (light-theme text colours, the personal-link notices, Turnstile; `styles/theme-contrast.test.ts`, `e2e/light-contrast.spec.ts`);
  the tokens and type of items 1, 3, 6, 7 and 12 by #1749 (`styles/theme.css`, `assets/fonts/archivo/`;
  `styles/theme-contrast.test.ts`, `styles/theme-type.test.ts`); item 2 waits for its issue, the shared parts of item 7
  and items 9 to 11 for #1750 (shared parts and movement), and each page takes them in its own issue
- **Acceptance:**
  1. All colours are CSS variables in one file: a dark theme (the default) and a light theme, both
     with the warm orange accent, a light/dark toggle, and a TV type scale.
  2. The app never uses the WTT name, logo or artwork.
  3. The theme file's tokens come from `design/designer-v2/STYLE.md` (ADR 0028), with Choppa's own colours: the orange
     `#FF6A13`, the backgrounds of both themes and the toggle stay; agents do not choose colours. A page not yet moved
     to the new design keeps its v0 layout until its own issue; the shared colours, type and base parts may reach it
     earlier, and it stays readable and usable.
     Default: STYLE.md's floor is the theme's `--background` and its ink on that ground is `--foreground`, in both
     themes. Text on an ink fill is `--background`, also where STYLE.md says white; a field is filled with
     `--background`, with its text and edge in `--foreground`. Lines and text on a table are white, and the number sheet
     is white with ink `#0D2019`, in both themes. A chosen table's sheet is the reverse, `#0D2019` with a white number,
     in both themes. Lines between rows are `--border`. A value still missing for a theme
     is derived from these to reach the contrast, 4.5:1 for text.
  4. The app is named "Choppa", with no subtitle wherever the brand shows (header, browser tab title,
     PWA install name and short name, TV mode, the public how-to page, diplomas, exports, sign-in
     screens and emails). A tournament's own name, typed by the admin, is not the brand. The logo is
     the owner's Choppa mark (#1290): an orange table-tennis paddle (the accent's orange family) with a
     gap between blade and handle, and four green slanted bars rising left to right. It is kept as a vector SVG with a transparent background and replaces the old
     logo at the same size in the in-app header and wherever the app logo shows (TV, diplomas, sign-in,
     how-to page). A default tournament name equal to the old brand becomes "Choppa". The app icons are generated from that SVG on a black tile: `favicon.ico` (16, 32,
     48), `favicon.svg`, a 180 px apple-touch-icon, and PWA manifest icons of 192 px and 512 px plus a
     512 px icon with `"purpose": "maskable"` and safe padding. The toggle is ported from the v0 design;
     `design/v0/` keeps the old name, and the port deviates from it here by the owner's decision.
  5. The light or dark choice is one setting for the whole app, kept in the browser: every screen follows it (public
     pages, the player's page, registration, referee, buffet, the organiser console, sign-in, Systém and the TV), and
     every screen's header offers the toggle; on the TV it is in the top panel beside the projector toggle and hides
     with the TV's controls (DSH-007 item 14). Without a choice the app is dark.
  6. A table is green, `#0A5F47` with the edge `#063C2D`, in both themes. Orange stays the accent and marks what is
     yours or called now. Text on orange is dark in both themes. Where a requirement gives orange another use (a tie, a
     flag, a chosen button, the serve dot), that stays; otherwise buttons follow `design/designer-v2/STYLE.md`.
  7. Green that carries a meaning (going through, free, success) is told apart from the green of a table, and never by
     colour alone: it always has a word or a shape too. It uses `--success` for fills and marks and `--success-text` for
     all text on the ground, never the table's green; a won half of a table stays table green, with its word.
  8. The brand's story, which items 9 and 10 draw: Choppa is a chop so strong that it cuts the grass, played with long
     pimples. The paddle and the blades of grass in the logo tell it.
  9. The loading screen is animated by the chop: the paddle cuts the grass with one quick slanted chop, at the angle of
     the logo's blades, and the Choppa logo is what remains. It takes the place of the loading picture of
     `design/designer-v2/STYLE.md` (two torn halves with a ball).
     - It shows only while the app really loads, and nowhere else in the app. The app loads from opening it until its
       first page can be shown; data loading inside a page keeps that page's own loading state.
     - Default: when the load fails, the logo stands still with the failure text and the retry the page has today.
     - It never holds back a page that is ready: the page replaces it at once, also in the middle of the chop.
     - Default: it appears only when the load has taken 300 ms, so a quick load shows nothing. It has no minimum time
       on screen.
     - Under reduced motion (`prefers-reduced-motion`) the logo stands still.
     - It has a Slovak text for screen readers.
  10. The long pimples are a quiet dot pattern on the orange half of the table. It is tried on one page before any other
      gets it; the issue that switches it on names the page. Names and scores on that half stay easy to read.
  11. Calls, serves, points, sets and wins keep the simple movements of `design/designer-v2/STYLE.md`. They are short
      and interruptible, and under reduced motion nothing slides, grows, fades or flashes; a value or a bar changes at
      once.
  12. The web app's text is set in Archivo, in the design's type scale (`design/designer-v2/STYLE.md`): a variable font
      that the app serves itself, with no request to a third party. In the TV's projector mode the sizes of DSH-007 item
      18 apply instead; the TV's other look keeps its own sizes.
- **History:** 2026-12-14: imported from Product Spec v0.3 §17.2. 2026-12-14: item 3 added by the
  owner: the frontend design, theme included, comes only from v0. 2026-12-14: owner's answer to
  `context.md` §8 item 7 (#45, option b): name, logo and colours from the v0 export, keeping its light
  theme and toggle. Items 1 and 4 changed. 2026-12-18: owner decision (#988): the app icons are the
  owner's paddle logo instead of the v0 `icon.svg`. Item 4 changed. 2026-12-20: owner's request
  (#1290; supersedes the Rally name of `context.md` §8 item 7 / #45 and the #988 icons): the app is
  renamed Choppa with the new logo as an SVG, which also replaces the header logo. The icon set, the
  logo placement, the brand-only scope and the logo-only green settled by default, 2026-12-20. Item 4
  changed. 2026-12-29: owner's request (#1709): item 5, one global theme with the toggle on every screen.
  2027-01-02: owner's decision (#1748, ADR 0028): the new design and green tables. Item 3 takes its tokens from
  `design/designer-v2/STYLE.md` instead of the v0 export; item 4 no longer keeps green inside the logo; items 6 to 12
  added (colours, green with a meaning, the brand's story, the loading screen, long pimples, movement, type). The
  loading screen's 300 ms delay with no minimum showing time settled by default, 2027-01-02. Also settled by default,
  2027-01-02: which theme colours STYLE.md's floor, ink, lines and sheet take, and what an unmoved page keeps (item 3);
  orange's other uses (item 6); the success tokens (item 7); what counts as loading and how a failed load looks
  (item 9); the issue names the dots' first page (item 10); the serve's movement and what reduced motion stops
  (item 11); the type sizes of the TV's two looks (item 12). 2027-01-02: the sheet of a chosen table settled by
  default (#1749). Item 3 changed.

### PLT-013 A server key encrypts the copies of the PINs and of the personal links
- **Status:** implemented
- **Delivered by:** #1067 (`PIN_ENCRYPTION_KEY` in `lib/env.ts`, the Compose files, `compose/init-env.sh` and `compose/deploy.sh`); for the personal links by #1643 (the purpose `personal-link` in `lib/secret-copy.ts`; test `apps/server/src/modules/registration/__tests__/personal-link.test.ts`)
- **Acceptance:**
  1. The key that encrypts the stored copies, of the PINs (ADM-004, BUF-001) and of the personal links (REG-007
     item 13), is read from the server's `.env` (documented in
     `.env.example` with no real value); it is never in the repository, a log, an error report or an audit
     entry.
  2. The server refuses to start in production when the key is missing or not 32 bytes (clear message
     without the key); in tests a fixed test key is used.
  3. A copy that cannot be decrypted with the current key (changed key, damaged data) is treated as
     unavailable (ADM-004 item 9, REG-007 item 14), never as a server error that leaks the data.
- **History:** 2026-12-18: added for #1067 (settled by default, 2026-12-18).
  2026-12-25: the key also encrypts the copies of the personal links, each purpose with its own derived key (#1643), settled
  by default, 2026-12-25; no new variable in `.env`. Status back to accepted until #1643's build.
  2026-12-25: delivered for the personal links by #1643; status implemented.

### PLT-014 Every tournament has its own web routes for the public site and each sign-in
- **Status:** accepted
- **Delivered by:** #1093 for items 1 (the routes; the buffet page by #1090, `apps/web/src/features/buffet/`, its
  cookie's server side by #1089), 2 (the in-app move of `/referee`, `/register` and `/player` as in its Default, pending the owner), 3 and 4
  (`apps/web/src/routes/t.$tournamentId.buffet.tsx`, `t.$tournamentId.admin.tsx`, the old global `referee.tsx`, `register.tsx`, `player.tsx` through
  `apps/web/src/features/tournament-site/LegacyRedirect.tsx`; `/admin` as changed by #1383 in
  `apps/web/src/features/admin/AdminGuard.tsx`; tests `apps/web/src/features/tournament-site/__tests__/tournament-site.test.tsx`,
  `e2e/sign-in-links.spec.ts`, `e2e/route-sweep.ts`)
- **Acceptance:**
  1. The web app serves, per tournament: `/t/<tournament>/` (the public pages, DSH-001), `/t/<tournament>/buffet`
     (BUF-004), `/t/<tournament>/referee` (SCO-001 item 7) and `/t/<tournament>/admin` (the admin sign-in with that
     tournament already chosen, ADM-002). The tournament travels through sign-in and the role cookie (BUF-002 item 5,
     SCO-001 item 6).
  2. The old global routes `/referee`, `/register` and `/player` redirect (`302`) to the matching
     `/t/<tournament>/…` route while exactly one tournament is active; with several or none active they open the
     tournament list (DSH-009) and never guess. `/admin` is never sent on to one tournament: a signed-out visitor
     signs in and lands on the console's tournament list (ADM-011 item 1), and a signed-in admin keeps that list. Default: "active" is a tournament `/turnaje` lists (neither archived nor
     deleted; that list carries no state); the query string travels with the move (`?token=`, `?t=`); a list that
     cannot be read in 5 s counts as "several or none". Default, pending the owner (asked in #1093): the web app makes
     the move and replaces the address in the history instead of an HTTP `302` from the server.
  3. An unknown or deleted `<tournament>` in any of these routes shows the not-found screen (DSH-010); `/buffet`,
     `/referee` and `/admin` of a tournament reveal no data without their role's session (`401`, BUF-007, SCO-001).
  4. Registration stays linked per tournament (`/t/<tournament>/register`, REG-001).
  5. New public routes: `/t/<tournament>/buffet` and `/t/<tournament>/admin` are new public URLs (the pages show only
     a sign-in screen without a session); the owner confirms them.
- **History:** 2026-12-18: new, owner decision on epic #1088 ("all tournaments have to have their own routes"). The
  routes `/t/<id>/…` and `/t/<id>/referee` already exist (DSH-001 item 4, SCO-001 item 7); this requirement adds the
  buffet and admin routes and the redirects. Item 2's redirect rule settled by default, 2026-12-18. Item 5 flags the
  new public routes for the owner's confirmation (AGENTS §1). 2026-12-19: items 1 to 4 delivered by #1093, apart from
  the buffet page itself (#1090); item 2's Default settled by default, 2026-12-19, its `/admin` part and the in-app move
  pending the owner (#1093). 2026-12-24: item 2 changed for `/admin`, which now always signs in to the tournament
  list (owner answer, 2026-12-24, #1383); the in-app move of the other three routes stays pending.

### PLT-015 Production runs as a three-node cluster that fails over by itself
- **Status:** proposed
- **Delivered by:** `compose/cluster/cluster.yml`, `compose/cluster/patroni/` (template, entrypoint, post-bootstrap, `on-role-change.sh`), `compose/cluster/haproxy/haproxy.cfg`, `compose/cluster/init-prod-env.sh` (the Compose half of item 1, items 2, 4, 5 and 6 as configuration, and item 7's bump from Patroni's `on_role_change` callback, which runs just after promotion rather than strictly before the first write — #1354); the Postgres + Patroni image `compose/cluster/patroni/Dockerfile`, built in `image smoke` and pushed by `.github/workflows/main.yml` (part of item 1, #1351); item 8 by `compose/ansible/cluster.yml` with the roles `cluster_preflight`, `cluster_node`, `cluster_start` and `cluster-status.yml`, `cluster-rejoin.yml`, `cluster-import.yml`, `inventory.cluster.example.yml` (#1355; checked with `--syntax-check` and `ansible-lint`, not yet run on VMs); the failover drill (item 3) written as steps with pass conditions and the go/no-go in `docs/runbooks/rehearsals.md` section 7, and the operations in `docs/runbooks/cluster.md` (#1358; not yet run); CI checks in `.github/workflows/ansible.yml` (`ansible-lint` and `--syntax-check` of the cluster playbooks, `docker compose config` of `cluster.yml` with the example env files) and the tests `apps/server/src/lib/patroni-scripts.test.ts` (item 7's callback, post-bootstrap, entrypoint) and `apps/server/src/lib/init-prod-env-script.test.ts` (#1357); the dump import of `cluster.yml` and `cluster-import.yml` restores the app's own dumps, tested against a Postgres 16 container (#1376)
- **Acceptance:**
  1. Production runs on three VMs, all from the same Compose file (`compose/cluster/cluster.yml`). Each VM runs
     Postgres under Patroni, an etcd member, HAProxy, the app and `cloudflared` with the production tunnel token.
     Each VM on a different physical host is a deployment precondition the owner confirms: until it is confirmed,
     one host failure may take out two nodes, so the failover drill and the go/no-go check how the VMs are placed,
     and the single-node fallback stays.
  2. Exactly one node is the Postgres leader at any time. The app reaches it only through HAProxy on its own VM, which
     sends connections to the node whose Patroni `GET /primary` answers 200.
  3. When the leader's VM, Postgres or Patroni stops, another node becomes leader with no person acting, and writes
     work again within **20 seconds** (measured in the failover drill under load, run on the production cluster
     before any real data goes in). The 20 seconds are the target for every case, but they are reliably met only when
     Postgres alone stops: when the leader's VM or Patroni stops, the leader's lock (Patroni `ttl`, at least 20 s) has
     to expire first, so takeover can take longer.
  4. While at least one synchronous standby is streaming, a tap whose answer the phone received is never lost by a
     failover: Patroni runs in synchronous mode, so the leader confirms a commit only after a standby has it on disk.
  5. All cluster traffic (replication, etcd, Patroni's API) runs directly between the three cluster VMs'
     IPv4 addresses on the private LAN (no Tailscale in this initial setup). Each VM runs a host `nftables`
     firewall (`tournaments-cluster-firewall.service`) that allows TCP `5432`, `2379`, `2380` and `8008`
     only from loopback and the three cluster `/32` addresses, and keeps the app port (`3000`) and HAProxy
     (`5000`) loopback-only. Public traffic stays outbound-only via Cloudflare Tunnel (`PLT-008 item 5`).
  6. A returning former leader never serves as leader again on its own: it rewinds and rejoins as a standby.
  7. When a node becomes leader, every table's event sequence number (`tables.event_seq`, LIV-001) is raised by 1000
     right after it becomes leader (Patroni's role-change callback), so open screens see a gap and reload (LIV-005 item 2) instead of ignoring events as
     already seen (LIV-005 item 1).
  8. The whole cluster is created from empty VMs by one Ansible run (`compose/ansible/cluster.yml`) from an inventory
     and one `prod.env`, both outside the repository. A second run changes nothing.
- **Default:** Patroni `ttl` 20 (Patroni's minimum), `loop_wait` 2, `retry_timeout` 4; `synchronous_mode` on, `synchronous_mode_strict`
  off (with no standby left, writes continue asynchronously rather than stop); `maximum_lag_on_failover` 1 MB;
  `use_pg_rewind` on, data checksums on at creation. etcd heartbeat 250 ms, election timeout 2500 ms. HAProxy checks
  every 1 s, a node is down after 2 failures, and existing connections to a node that goes down are closed.
  Production starts empty: no data is imported for the first run.
- **History:** 2026-12-21: added at the owner's request (HA planning session, 19–21 Dec) (#1349). Item 4 is worded "while at least one synchronous standby is
  streaming", because with `synchronous_mode_strict` off a commit made with no standby left is on one disk only (the
  Default says what happens then); settled by default, 2026-12-21. Item 7 cites LIV-005 (the screens' handling of
  seen events and gaps) rather than LIV-003 (per-match tap order), settled by default, 2026-12-21. 2026-12-21: owner's
  answers on #1349: placing each VM on its own physical host is not yet confirmed, so item 1 states it as a
  precondition the owner confirms; production starts empty; staging stays one VM, so item 3's drill runs on the
  production cluster before real data. 2026-12-21: Patroni rejects a `ttl` below 20, so the Default is `ttl` 20; the owner keeps
  item 3's 20-second target and accepts that it is reliably met only when Postgres alone stops (#1349). 2026-12-21: the
  Compose stack, Patroni and HAProxy configuration and `prod.env` delivered by #1354 (configuration only; the 20-second
  failover is shown by the drill). 2026-12-21: the Patroni image (part of item 1) delivered by #1351. 2026-12-21: item 7 says
  "right after it becomes leader" instead of "before the node takes writes": Patroni runs its role-change callback just
  after promotion, so a write can come first; a screen that misses the gap resyncs on the next one; settled by default,
  2026-12-21 (#1349). 2026-12-21: item 8's Ansible delivered by #1355 (not yet run on the VMs). 2026-12-21: the failover drill (item 3) and the cluster runbook written by #1358, on the production cluster before real data as decided; ADR 0027 records the hosting. 2026-12-21: owner's decision during the first cluster setup (branch `feat/cluster-direct-lan`): dropped Tailscale in favour of direct LAN IPv4 between `pg1`, `pg2` and `pg3`, restricted by a host `nftables` allowlist (item 5, `PLT-008 item 5`, ADR 0027 amendment). Tailscale or mTLS can be added in a later hardening stage. 2026-12-21: CI checks and script tests for the cluster files delivered by #1357. 2026-12-22: the dump import fixed so that a dump of the app database restores (#1376).

### PLT-016 A node takes itself out of the tunnel while its app is unhealthy
- **Status:** implemented
- **Delivered by:** the Default's app health check (every 2 s, 2 retries) and the fixed container names the watchdog reads, in `compose/cluster/cluster.yml` (#1354); the watchdog `compose/cluster/watchdog/watchdog.sh` and its unit `tournaments-watchdog.service` (#1356)
- **Acceptance:**
  1. A watchdog on each VM stops that VM's `cloudflared` within **6 seconds** of the app's health check turning
     unhealthy, and starts it again once the app is healthy. Cloudflare then sends requests only to healthy nodes.
  2. The watchdog runs on the VM (systemd), not in a container, and needs no Docker socket in any container.
  3. The watchdog never touches Postgres, Patroni or etcd. It writes one line to the journal per change of state, with
     no personal data.
- **Default:** the app's Docker health check runs every 2 s with 2 retries; the watchdog reads it every second.
- **History:** 2026-12-21: added at the owner's request (HA planning session, 19–21 Dec) (#1349). 2026-12-21: the
  Default's app health check delivered by #1354. 2026-12-21: the watchdog delivered by #1356. 2026-12-21: its 6-second check is step 3 of the failover drill (`docs/runbooks/rehearsals.md` section 7, #1358).

### PLT-017 The server fails fast and recovers quickly when the database moves
- **Status:** implemented
- **Delivered by:** #1353 (item 1 in `apps/server/src/lib/db.ts` and the listener's connect timeout; item 2 in `apps/server/src/lib/errors.ts`; item 3 in `apps/server/src/modules/live/listener.ts`), #1368 (item 2's `57P02`, `53300` and the code spelled `DB_UNAVAILABLE`); #1538 (the Default, public reads); #1553 (item 1: a connection cut while a transaction starts is given back, `createDb` in `apps/server/src/lib/db.ts`); tests: `apps/server/src/lib/db-failover.test.ts`; the Default's report to Sentry by #1579 (`reportOutage` in `apps/server/src/lib/sentry.ts`, tests `apps/server/src/lib/db-failover.test.ts` and `unexpected-errors.test.ts`)
- **Acceptance:**
  1. A database connection attempt gives up after 2 s and a statement after 5 s, so a request never hangs through a
     failover.
  2. When the database cannot be reached, or rejects a write because it is read-only (SQLSTATE class 08, `57P01`,
     `57P02`, `57P03`, `53300`, `25006`), a mutation answers **503 `DB_UNAVAILABLE`**. The web client already resends after a 503 with
     the same request id.
  3. The live listener's reconnect delay is capped at 2 s, so live updates resume within 2 s of a new leader taking
     connections.
- **Default:** item 2's answer also covers the public reads: with the database away or read-only they answer
  `503 DB_UNAVAILABLE`, and with a full pool or a statement past 5 s `503 SERVER_BUSY`, both with `Retry-After: 1`
  instead of `500`; they are logged by the error's code (#1538). These answers, for reads and
  mutations alike, send at most one report a minute to Sentry from each running server (PLT-006 items 5
  and 7).
- **History:** 2026-12-21: added at the owner's request (HA planning session, 19–21 Dec) (#1349). 2026-12-21: implemented by #1353. 2026-12-21: item 2 also counts `57P02` (crash
  shutdown) and `53300` (too many connections), and the code is spelled `DB_UNAVAILABLE` like the rest of the error
  catalogue; settled by default, 2026-12-21 (#1349). 2026-12-21: that wording delivered by #1368. 2026-12-24: public reads answer the same `503`;
  settled by default, 2026-12-24 (#1538). 2026-12-24: owner answered #1564, 2026-12-24: an outage is also reported to Sentry,
  at most once a minute from each server; the Default changed. Status back to accepted until it is built. 2026-12-24: built by #1579.

### PLT-018 Production falls back to one Hetzner VM, set up from its own folder
- **Status:** implemented
- **Delivered by:** `compose/hetzner/` (playbooks, role `hetzner_host`, `scripts/hetzner.sh`) and `docs/runbooks/hetzner.md` (#1629)
- **Acceptance:**
  1. While the PLT-015 cluster cannot run, production is the single-node stack `compose/production.yml` on **one VM
     at Hetzner Cloud in an EU location**. Everything on that VM is done from the folder `compose/hetzner/`: its
     Ansible playbooks and roles, and one script in `compose/hetzner/scripts/` with a command per step (prepare the
     VM, deploy a full commit SHA, roll back to one, turn the backups on, show the state). Nothing is edited on the
     VM by hand except the `.env`, which `compose/init-env.sh` writes. The shared single-node playbooks in
     `compose/ansible/` stay as they are.
  2. The VM has a public address, so its host firewall (`nftables`, applied at every boot before Docker starts)
     drops every inbound connection except SSH, ICMP and DHCP replies; containers still reach out and reach each
     other. SSH takes keys only, and the run refuses to turn passwords off unless it logs in with a key. No app or
     database port is published.
  3. Deploys and rollbacks take a full 40-character SHA and run `compose/deploy.sh` as on staging (PLT-008 item 3);
     the app must answer `/health` with `200` inside the VM.
  4. The backups are those of PLT-007 on a 5-minute cron. The cron line is installed only after one backup run on
     the VM uploaded its dump; the runbook then has the owner decrypt that dump on their own machine the same day.
- **Default:** the playbooks log in as `root` with the owner's SSH key (Hetzner's default), so no become password is
  asked. The script reads the inventory from `~/.config/tournaments/inventory.hetzner.yml` unless told otherwise, and
  uses the pinned Ansible of `compose/ansible/requirements.txt`.
- **History:** 2026-12-25: added at the owner's request (#1629), after the DkIT cluster and its platform were lost on
  2026-12-25; the Default settled by default, 2026-12-25. 2026-12-25: implemented by the PR for #1629.
