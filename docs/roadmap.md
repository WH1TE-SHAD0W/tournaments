# Roadmap: 14 to 29 December 2026

From the build plan handed over on 14 December (`context/handover-2026-12-14/06-build-plan.md`). Code
freeze **27 December**, rehearsal at the venue **28 December**, event **29 December**. Everything in
the MVP list (`context.md` §4) must work at the freeze; there is no cut list. Each wave is a batch of
issues; when its last issue closes, run `/retro <wave>` (ADR 0003). `documenter` keeps this page
current after merges; feature PRs never edit it.

## Status
<!-- roadmap-status:start -->
Updated from live GitHub Issues on 14 December 2026: **406 wave/factory tasks** across 37 epics (**19 done**, **28 unblocked**, **359 blocked**), plus Phase 7 ([#449](https://github.com/WH1TE-SHAD0W/tournaments/issues/449), [#450](https://github.com/WH1TE-SHAD0W/tournaments/issues/450), open after the event) and closed factory chore [#446](https://github.com/WH1TE-SHAD0W/tournaments/issues/446).

| Wave | Milestone | Total | Done | Unblocked | Blocked |
|---|---|---|---|---|---|
| 0 | [Wave 0 · owner](https://github.com/WH1TE-SHAD0W/tournaments/milestone/1) | 32 | 12 | 20 | 0 |
| 1 | [Wave 1 · 14–15 Dec](https://github.com/WH1TE-SHAD0W/tournaments/milestone/2) | 79 | 2 | 1 | 76 |
| 2 | [Wave 2 · 16–17 Dec](https://github.com/WH1TE-SHAD0W/tournaments/milestone/3) | 105 | 1 | 0 | 104 |
| 3 | [Wave 3 · 18–19 Dec](https://github.com/WH1TE-SHAD0W/tournaments/milestone/4) | 66 | 0 | 0 | 66 |
| 4 | [Wave 4 · 20–21 Dec](https://github.com/WH1TE-SHAD0W/tournaments/milestone/5) | 32 | 0 | 0 | 32 |
| 5 | [Wave 5 · 22–23 Dec](https://github.com/WH1TE-SHAD0W/tournaments/milestone/6) | 39 | 2 | 0 | 37 |
| 6 | [Wave 6 · 24–25 Dec](https://github.com/WH1TE-SHAD0W/tournaments/milestone/7) | 36 | 0 | 1 | 35 |
| 7 | [Wave 7 · 26–27 Dec (freeze)](https://github.com/WH1TE-SHAD0W/tournaments/milestone/8) | 5 | 0 | 0 | 5 |
| — | [Factory (if it saves time)](https://github.com/WH1TE-SHAD0W/tournaments/milestone/9) | 12 | 2 | 6 | 4 |
| **Total** | **Waves 0–7 + Factory** | **406** | **19** | **28** | **359** |

- **Unblocked agent tasks (7):** Wave 1 scaffold [#70](https://github.com/WH1TE-SHAD0W/tournaments/issues/70) (blocks the rest of Wave 1) and 6 Factory tasks under [#38](https://github.com/WH1TE-SHAD0W/tournaments/issues/38) ([#74](https://github.com/WH1TE-SHAD0W/tournaments/issues/74), [#76](https://github.com/WH1TE-SHAD0W/tournaments/issues/76), [#77](https://github.com/WH1TE-SHAD0W/tournaments/issues/77), [#79](https://github.com/WH1TE-SHAD0W/tournaments/issues/79), [#80](https://github.com/WH1TE-SHAD0W/tournaments/issues/80), [#92](https://github.com/WH1TE-SHAD0W/tournaments/issues/92)).
- **Wave 0 owner status:** All 12 owner decisions in [#2](https://github.com/WH1TE-SHAD0W/tournaments/issues/2) are closed (`12/12`). Remaining Wave 0 owner items (20 unblocked): 4 owner actions under [#2](https://github.com/WH1TE-SHAD0W/tournaments/issues/2) ([#50](https://github.com/WH1TE-SHAD0W/tournaments/issues/50), [#52](https://github.com/WH1TE-SHAD0W/tournaments/issues/52), [#53](https://github.com/WH1TE-SHAD0W/tournaments/issues/53), [#54](https://github.com/WH1TE-SHAD0W/tournaments/issues/54)), 15 missing v0 designs under [#3](https://github.com/WH1TE-SHAD0W/tournaments/issues/3) ([#55](https://github.com/WH1TE-SHAD0W/tournaments/issues/55)–[#69](https://github.com/WH1TE-SHAD0W/tournaments/issues/69)), and VM provisioning [#71](https://github.com/WH1TE-SHAD0W/tournaments/issues/71) under [#5](https://github.com/WH1TE-SHAD0W/tournaments/issues/5). In Wave 6, Sentry setup [#72](https://github.com/WH1TE-SHAD0W/tournaments/issues/72) under [#34](https://github.com/WH1TE-SHAD0W/tournaments/issues/34) is also unblocked for the owner.
<!-- roadmap-status:end -->

## Wave 0 — start immediately, not code (owner)
Slow-lead items, in parallel with wave 1:
- Confirm DkIT's IT policy allows hosting this event's personal data, including minors', on its
  cluster (PRV-006; `context.md` §8 item 9). **Blocks real registrations.**
- Pick the subdomain and decide who holds the two admin accounts (§8 item 10).
- Move the domain's DNS from Websupport to Cloudflare (free plan); copy MX, SPF and DKIM, DNS only.
- Arrange an iPhone for the 28 December rehearsal (§8 item 11).
- Answer the open questions in `context.md` §8; each unblocks the requirements it names.
- **Design the screens in v0** and export them to `design/v0/` (see its screen map) (ADR 0012), in wave order:
  the theme and registration before wave 2's screens, the referee app before wave 3, the control room
  and TV before wave 4, the bracket before wave 5, the dashboard, player page and admin exports before
  wave 6. A screen task stays **design pending** until its design is there; agents never design one.
- Filed as issues labelled `owner:action`: decisions and preparation in [#2](https://github.com/WH1TE-SHAD0W/tournaments/issues/2), missing v0 designs in [#3](https://github.com/WH1TE-SHAD0W/tournaments/issues/3), and the infrastructure accounts in their epics.

## Waves
| Wave | Days | Focus | Requirements |
|---|---|---|---|
| 1 | 14–15 Dec | pnpm monorepo, CI (lint, types, unit tests, build), GitHub Actions → GHCR, Compose stacks for staging and production, Cloudflare Tunnel (2 replicas), Drizzle schema and `migrate` container, i18next set-up, theme tokens, Slovak seed script. `packages/rules` with tests: scoring, serve, Berger, groups, standings | PLT-001, PLT-003, PLT-008, PLT-009, PLT-011 (item 1), PLT-012, I18N-001–I18N-005, RUL-001–RUL-008, RUL-014, FAC-009, FAC-016 |
| 2 | 16–17 Dec | Better Auth (two admins), tournament setup, shared registration pool, QR registration with window key, Turnstile and rate limiting, divisions with suggested splits, groups UI (shuffle, pinning, swap, move), start a division | ADM-001, ADM-002, ADM-004, ADM-005, REG-001–REG-007, PLT-004, DIV-001–DIV-010, I18N-006 |
| 3 | 18–19 Dec | Live path: `LiveMatchState`, transactional `NOTIFY`, WebSocket push, sequence numbers, polling fallback. Referee flow: PIN session and rate limit, match list, start with name, lock and takeover, tap-to-score, set and match prompts, undo, serve, timeout, offline queue | LIV-001–LIV-007, LIV-009, SCO-001–SCO-014 |
| 4 | 20–21 Dec | Per-table queues and dealing from Berger order, control room, TV tables view with timers and next games, two-page split above 6 tables | RUL-012, RUL-013, TAB-001–TAB-006, DSH-002, DSH-007 |
| 5 | 22–23 Dec | Qualification, cross-group ranking, tie decider, bracket modes, bracket diagram, advancement, third-place match, TV playoff fade | RUL-009–RUL-011, BRK-001–BRK-006, DSH-004, DSH-005 |
| 6 | 24–25 Dec | Export CSV and PDF, diplomas, delete-a-player action, public dashboard tabs, player page, Slovak string pass, Sentry, uptime monitor with `/health`, `pg_dump` every 15 minutes. Load test on staging with 250 viewers and 10 referees | ADM-003, ADM-006–ADM-008, PRV-001–PRV-005, DSH-001, DSH-003, DSH-006, PLT-002, PLT-005–PLT-007, PLT-010, I18N-007, LIV-008, LIV-010 |
| 7 | 26–27 Dec | Dress rehearsal with seeded players and auto-played matches, fixes, restore test of a backup, printed group sheets, **freeze on 27 Dec** | PLT-011 (item 2), PLT-007 (item 2) |
| — | 28 Dec | Rehearsal at the venue, including a real iPhone run of the referee flow | — |
| — | 29 Dec | **Event** | — |

Moved while filing the issues (14 Dec): dealing matches into the table queues (RUL-012, TAB-002, TAB-003 items 1–2, TAB-005 item 1) is in **wave 3**, because the referee flow needs matches at tables; the public site shell, the Tables tab, the player view and its called banner (DSH-001, DSH-002, DSH-006, TAB-005 item 2) are in **wave 4**. The milestones follow the issues.

## Epics
Each epic lists its tasks; each task cites the requirement IDs it implements and links what blocks it.

| Epic | Waves | Tasks | Requirements |
|---|---|---|---|
| [#2](https://github.com/WH1TE-SHAD0W/tournaments/issues/2) Owner decisions and event preparation (wave 0) | 0 | 16 | ADM, BRK, DIV, DSH, I18N, PLT, PRV, REG, RUL, SCO |
| [#3](https://github.com/WH1TE-SHAD0W/tournaments/issues/3) Screens and states still missing from the v0 prototype | 0 | 15 | ADM, BRK, DIV, DSH, PRV, REG, RUL, SCO, TAB |
| [#4](https://github.com/WH1TE-SHAD0W/tournaments/issues/4) Monorepo scaffold and CI | 1 | 11 | FAC, PLT |
| [#5](https://github.com/WH1TE-SHAD0W/tournaments/issues/5) Build and deploy: image, Compose stacks, Cloudflare Tunnel | 0, 1, 2, 7 | 12 | FAC, PLT |
| [#6](https://github.com/WH1TE-SHAD0W/tournaments/issues/6) Server foundation: Hono app, database, errors, audit, limits, headers | 1 | 17 | ADM, I18N, PLT, PRV |
| [#7](https://github.com/WH1TE-SHAD0W/tournaments/issues/7) Web foundation: SPA, router, RPC client, theme and shared components | 1, 2 | 8 | I18N, PLT |
| [#8](https://github.com/WH1TE-SHAD0W/tournaments/issues/8) Slovak language throughout | 1, 2, 6 | 9 | I18N |
| [#9](https://github.com/WH1TE-SHAD0W/tournaments/issues/9) Rules: sets, matches, serve, undo, walkovers | 1 | 12 | RUL |
| [#10](https://github.com/WH1TE-SHAD0W/tournaments/issues/10) Rules: Berger fixtures, group sizes and the draw | 1 | 9 | RUL |
| [#11](https://github.com/WH1TE-SHAD0W/tournaments/issues/11) Rules: standings and group ranking | 1 | 6 | RUL |
| [#12](https://github.com/WH1TE-SHAD0W/tournaments/issues/12) Rules: qualifiers, tie deciders and brackets | 5 | 14 | BRK, RUL, SCO |
| [#13](https://github.com/WH1TE-SHAD0W/tournaments/issues/13) Rules: dealing matches into table queues | 3, 4 | 7 | RUL, TAB |
| [#14](https://github.com/WH1TE-SHAD0W/tournaments/issues/14) Rules: suggested division split | 2 | 1 | DIV |
| [#15](https://github.com/WH1TE-SHAD0W/tournaments/issues/15) Admin sign-in with Better Auth | 1, 2 | 10 | ADM |
| [#16](https://github.com/WH1TE-SHAD0W/tournaments/issues/16) Tournament setup and lifecycle | 2 | 12 | ADM, DIV, RUL |
| [#17](https://github.com/WH1TE-SHAD0W/tournaments/issues/17) QR registration and the personal link | 2 | 25 | ADM, PLT, PRV, REG |
| [#18](https://github.com/WH1TE-SHAD0W/tournaments/issues/18) Player management in the admin console | 2 | 17 | ADM, I18N, REG |
| [#19](https://github.com/WH1TE-SHAD0W/tournaments/issues/19) Divisions and the suggested split | 2 | 15 | DIV, REG |
| [#20](https://github.com/WH1TE-SHAD0W/tournaments/issues/20) Groups: draw, pinning, swaps, lock and fixtures | 2 | 18 | DIV, RUL |
| [#21](https://github.com/WH1TE-SHAD0W/tournaments/issues/21) Live system: transactional NOTIFY, WebSocket push, catch-up and polling | 3 | 13 | LIV |
| [#22](https://github.com/WH1TE-SHAD0W/tournaments/issues/22) Referee sign-in, match list, start and takeover | 3 | 12 | LIV, SCO |
| [#23](https://github.com/WH1TE-SHAD0W/tournaments/issues/23) Referee scoring: taps, prompts, undo, timeout, timers | 3 | 15 | LIV, RUL, SCO |
| [#24](https://github.com/WH1TE-SHAD0W/tournaments/issues/24) Walkovers, retirements, issue flags, no-shows and corrections | 3 | 11 | SCO |
| [#25](https://github.com/WH1TE-SHAD0W/tournaments/issues/25) Offline taps on the referee phone | 3 | 5 | LIV, SCO |
| [#26](https://github.com/WH1TE-SHAD0W/tournaments/issues/26) Tables and per-table queues | 2, 3, 4 | 11 | DIV, TAB |
| [#27](https://github.com/WH1TE-SHAD0W/tournaments/issues/27) Live control room and the admin's match editor | 4, 5 | 13 | ADM, PLT, SCO, TAB |
| [#28](https://github.com/WH1TE-SHAD0W/tournaments/issues/28) TV mode | 4, 5 | 10 | DSH, LIV, SCO |
| [#29](https://github.com/WH1TE-SHAD0W/tournaments/issues/29) Playoffs: qualifiers, tie decider, bracket and placings | 5 | 17 | BRK |
| [#30](https://github.com/WH1TE-SHAD0W/tournaments/issues/30) Public dashboard and player view | 4, 5, 6 | 16 | BRK, DSH, I18N, PLT, PRV, TAB |
| [#31](https://github.com/WH1TE-SHAD0W/tournaments/issues/31) Audit log in the admin console | 6 | 3 | ADM, PRV |
| [#32](https://github.com/WH1TE-SHAD0W/tournaments/issues/32) Exports and diplomas | 6 | 6 | ADM, I18N |
| [#33](https://github.com/WH1TE-SHAD0W/tournaments/issues/33) Privacy: delete a player, remove age and sex, hashed secrets | 6 | 6 | PRV |
| [#34](https://github.com/WH1TE-SHAD0W/tournaments/issues/34) Operations: health, uptime monitor, Sentry, backups | 3, 6, 7 | 9 | PLT, PRV |
| [#35](https://github.com/WH1TE-SHAD0W/tournaments/issues/35) Works on ordinary phones as a PWA | 6 | 4 | PLT |
| [#36](https://github.com/WH1TE-SHAD0W/tournaments/issues/36) Slovak sample data and the rehearsals | 1, 7 | 5 | PLT |
| [#37](https://github.com/WH1TE-SHAD0W/tournaments/issues/37) Load test: 250 viewers and 10 referees | 6 | 3 | LIV |
| [#38](https://github.com/WH1TE-SHAD0W/tournaments/issues/38) Factory automation | 1, — | 13 | FAC |

## Dependency graph
Built from the issues' "blocked by" links on 14 December. A box is one epic's tasks in one wave, with the task count in brackets (`done/total` where any task is closed); boxes whose tasks depend on each other both ways are merged into one; an arrow means the box at its head has a task waiting for a task in the box at its tail (arrows implied by others are left out). Dotted arrows start at the owner's work. Click a box to open its epic.

**Legend:**
- **Done** (green): all tasks in the box are closed
- **Unblocked** (blue; orange with blue border for owner): at least one open task has 0 open blockers
- **Blocked** (slate; dark orange for owner): all open tasks have open blockers

```mermaid
%% Generated from the issues' blocked-by links. A box is one epic's tasks in one wave (task count in brackets);
%% boxes that depend on each other both ways are merged. Dotted arrows start at the owner's work.
flowchart TB
  subgraph W0["Wave 0 · owner"]
    direction LR
    n31["#2 Owner actions (4)"]
    n9["#2 Owner decisions (12/12)"]
    n15["#3 Missing v0 designs (15)"]
    n10["#5 Build and deploy · owner (1)"]
  end
  subgraph W1["Wave 1 · 14–15 Dec"]
    direction LR
    n41["#10 Rules: groups (1/9)"]
    n43["#11 Rules: standings (6)"]
    n1["#15 Admin sign-in · owner (1)"]
    n18["#38 Factory (1/1)"]
    n44["#36 Seed and rehearsal (2)<br/>#4 Scaffold and CI (11)<br/>#6 Server foundation (17)"]
    n11["#5 Build and deploy (6)"]
    n12["#5 Build and deploy · owner (2)"]
    n20["#7 Web foundation (7)<br/>#8 Slovak language (5)"]
    n42["#9 Rules: scoring (12)"]
  end
  subgraph W2["Wave 2 · 16–17 Dec"]
    direction LR
    n40["#14 Rules: division split (1)"]
    n2["#15 Admin sign-in (8)"]
    n3["#15 Admin sign-in · owner (1)"]
    n36["#17 QR registration · owner (1)"]
    n16["#16 Tournament setup (12)<br/>#17 QR registration (24)<br/>#18 Player management (17)<br/>#19 Divisions (15)<br/>#20 Groups (1/18)<br/>#8 Slovak language (2)"]
    n47["#26 Tables and queues (3)"]
    n13["#5 Build and deploy · owner (2)"]
    n52["#7 Web foundation (1)"]
  end
  subgraph W3["Wave 3 · 18–19 Dec"]
    direction LR
    n38["#13 Rules: dealing (5)"]
    n22["#21 Live system (13)"]
    n35["#22 Referee sign-in and start (12)"]
    n34["#23 Referee scoring (15)"]
    n30["#24 Walkovers and corrections (11)"]
    n25["#25 Offline taps (5)"]
    n48["#26 Tables and queues (4)"]
    n26["#34 Operations (1)"]
  end
  subgraph W4["Wave 4 · 20–21 Dec"]
    direction LR
    n39["#13 Rules: dealing (2)"]
    n49["#26 Tables and queues (4)"]
    n5["#27 Control room (11)"]
    n50["#28 TV mode (9)"]
    n7["#30 Public dashboard (6)"]
  end
  subgraph W5["Wave 5 · 22–23 Dec"]
    direction LR
    n37["#12 Rules: brackets (14)"]
    n6["#27 Control room (2)"]
    n51["#28 TV mode (1)"]
    n4["#29 Playoffs (2/17)<br/>#30 Public dashboard (5)"]
  end
  subgraph W6["Wave 6 · 24–25 Dec"]
    direction LR
    n8["#30 Public dashboard (5)"]
    n0["#31 Audit log (3)"]
    n17["#32 Exports and diplomas (6)"]
    n32["#33 Privacy (6)"]
    n27["#34 Operations (4)"]
    n28["#34 Operations · owner (3)"]
    n33["#35 PWA (4)"]
    n23["#37 Load test (2)"]
    n24["#37 Load test · owner (1)"]
    n21["#8 Slovak language (2)"]
  end
  subgraph W7["Wave 7 · 26–27 Dec, freeze"]
    direction LR
    n29["#34 Operations · owner (1)"]
    n45["#36 Seed and rehearsal (1)"]
    n46["#36 Seed and rehearsal · owner (2)"]
    n14["#5 Build and deploy · owner (1)"]
  end
  subgraph W9["Factory, if it saves time"]
    direction LR
    n19["#38 Factory (2/12)"]
  end
  n2 --> n3
  n2 --> n16
  n4 --> n8
  n4 --> n17
  n4 --> n32
  n4 --> n45
  n4 --> n51
  n5 --> n6
  n6 --> n4
  n7 --> n4
  n7 --> n23
  n7 --> n50
  n9 -.-> n44
  n10 -.-> n12
  n11 --> n12
  n11 --> n27
  n12 -.-> n13
  n12 -.-> n28
  n13 -.-> n3
  n13 -.-> n14
  n13 -.-> n24
  n14 -.-> n46
  n15 -.-> n2
  n16 --> n0
  n16 --> n47
  n18 --> n19
  n20 --> n2
  n20 --> n21
  n20 --> n27
  n20 --> n52
  n22 --> n26
  n22 --> n48
  n23 --> n24
  n26 --> n28
  n27 --> n29
  n28 -.-> n29
  n30 --> n5
  n31 -.-> n1
  n31 -.-> n12
  n31 -.-> n21
  n31 -.-> n36
  n34 --> n23
  n34 --> n25
  n34 --> n30
  n34 --> n50
  n35 --> n34
  n37 --> n6
  n38 --> n39
  n38 --> n48
  n39 --> n49
  n40 --> n16
  n41 --> n16
  n41 --> n37
  n41 --> n38
  n42 --> n40
  n42 --> n41
  n42 --> n43
  n43 --> n37
  n44 --> n11
  n44 --> n19
  n44 --> n20
  n44 --> n42
  n45 --> n46
  n47 --> n22
  n48 --> n7
  n48 --> n35
  n48 --> n49
  n49 --> n5
  n50 --> n33
  n50 --> n51
  n52 --> n16
  click n0 "https://github.com/WH1TE-SHAD0W/tournaments/issues/31"
  click n1 "https://github.com/WH1TE-SHAD0W/tournaments/issues/15"
  click n2 "https://github.com/WH1TE-SHAD0W/tournaments/issues/15"
  click n3 "https://github.com/WH1TE-SHAD0W/tournaments/issues/15"
  click n4 "https://github.com/WH1TE-SHAD0W/tournaments/issues/29"
  click n5 "https://github.com/WH1TE-SHAD0W/tournaments/issues/27"
  click n6 "https://github.com/WH1TE-SHAD0W/tournaments/issues/27"
  click n7 "https://github.com/WH1TE-SHAD0W/tournaments/issues/30"
  click n8 "https://github.com/WH1TE-SHAD0W/tournaments/issues/30"
  click n9 "https://github.com/WH1TE-SHAD0W/tournaments/issues/2"
  click n10 "https://github.com/WH1TE-SHAD0W/tournaments/issues/5"
  click n11 "https://github.com/WH1TE-SHAD0W/tournaments/issues/5"
  click n12 "https://github.com/WH1TE-SHAD0W/tournaments/issues/5"
  click n13 "https://github.com/WH1TE-SHAD0W/tournaments/issues/5"
  click n14 "https://github.com/WH1TE-SHAD0W/tournaments/issues/5"
  click n15 "https://github.com/WH1TE-SHAD0W/tournaments/issues/3"
  click n16 "https://github.com/WH1TE-SHAD0W/tournaments/issues/19"
  click n17 "https://github.com/WH1TE-SHAD0W/tournaments/issues/32"
  click n18 "https://github.com/WH1TE-SHAD0W/tournaments/issues/38"
  click n19 "https://github.com/WH1TE-SHAD0W/tournaments/issues/38"
  click n20 "https://github.com/WH1TE-SHAD0W/tournaments/issues/8"
  click n21 "https://github.com/WH1TE-SHAD0W/tournaments/issues/8"
  click n22 "https://github.com/WH1TE-SHAD0W/tournaments/issues/21"
  click n23 "https://github.com/WH1TE-SHAD0W/tournaments/issues/37"
  click n24 "https://github.com/WH1TE-SHAD0W/tournaments/issues/37"
  click n25 "https://github.com/WH1TE-SHAD0W/tournaments/issues/25"
  click n26 "https://github.com/WH1TE-SHAD0W/tournaments/issues/34"
  click n27 "https://github.com/WH1TE-SHAD0W/tournaments/issues/34"
  click n28 "https://github.com/WH1TE-SHAD0W/tournaments/issues/34"
  click n29 "https://github.com/WH1TE-SHAD0W/tournaments/issues/34"
  click n30 "https://github.com/WH1TE-SHAD0W/tournaments/issues/24"
  click n31 "https://github.com/WH1TE-SHAD0W/tournaments/issues/2"
  click n32 "https://github.com/WH1TE-SHAD0W/tournaments/issues/33"
  click n33 "https://github.com/WH1TE-SHAD0W/tournaments/issues/35"
  click n34 "https://github.com/WH1TE-SHAD0W/tournaments/issues/23"
  click n35 "https://github.com/WH1TE-SHAD0W/tournaments/issues/22"
  click n36 "https://github.com/WH1TE-SHAD0W/tournaments/issues/17"
  click n37 "https://github.com/WH1TE-SHAD0W/tournaments/issues/12"
  click n38 "https://github.com/WH1TE-SHAD0W/tournaments/issues/13"
  click n39 "https://github.com/WH1TE-SHAD0W/tournaments/issues/13"
  click n40 "https://github.com/WH1TE-SHAD0W/tournaments/issues/14"
  click n41 "https://github.com/WH1TE-SHAD0W/tournaments/issues/10"
  click n42 "https://github.com/WH1TE-SHAD0W/tournaments/issues/9"
  click n43 "https://github.com/WH1TE-SHAD0W/tournaments/issues/11"
  click n44 "https://github.com/WH1TE-SHAD0W/tournaments/issues/4"
  click n45 "https://github.com/WH1TE-SHAD0W/tournaments/issues/36"
  click n46 "https://github.com/WH1TE-SHAD0W/tournaments/issues/36"
  click n47 "https://github.com/WH1TE-SHAD0W/tournaments/issues/26"
  click n48 "https://github.com/WH1TE-SHAD0W/tournaments/issues/26"
  click n49 "https://github.com/WH1TE-SHAD0W/tournaments/issues/26"
  click n50 "https://github.com/WH1TE-SHAD0W/tournaments/issues/28"
  click n51 "https://github.com/WH1TE-SHAD0W/tournaments/issues/28"
  click n52 "https://github.com/WH1TE-SHAD0W/tournaments/issues/7"
  classDef done fill:#16A34A,color:#FFFFFF,stroke:#15803D
  classDef unblocked fill:#2563EB,color:#FFFFFF,stroke:#1D4ED8
  classDef unblockedOwner fill:#FF6A13,color:#0B0B10,stroke:#2563EB,stroke-width:3px
  classDef blocked fill:#334155,color:#CBD5E1,stroke:#475569
  classDef blockedOwner fill:#7C2D12,color:#FED7AA,stroke:#9A3412
  class n9,n18 done
  class n19,n44 unblocked
  class n10,n15,n28,n31 unblockedOwner
  class n0,n2,n4,n5,n6,n7,n8,n11,n16,n17,n20,n21,n22,n23,n25,n26,n27,n30,n32,n33,n34,n35,n37,n38,n39,n40,n41,n42,n43,n45,n47,n48,n49,n50,n51,n52 blocked
  class n1,n3,n12,n13,n14,n24,n29,n36,n46 blockedOwner
```

The factory requirements not listed (FAC-002, FAC-005, FAC-008, FAC-012–FAC-015) are improvements
to the delivery process; schedule them only if they save time before the freeze.

## Phase 7 — Stripe subscriptions (after the event)
Once the app works after the 29 December event, users other than the event's admins sign in only
with an active subscription paid through Stripe. Nothing here is built before the event: payments are
out of scope for it (`context.md` §4), and the event's admins are defined in each VM's `.env`
(ADM-001).

1. The owner answers [#450](https://github.com/WH1TE-SHAD0W/tournaments/issues/450): who subscribes,
   what stays free, plans and prices, what a lapsed subscription allows, checkout, invoices and VAT.
2. `spec-writer` writes `docs/specs/billing.md` (prefix BIL) from the answers; the owner merges it.
3. The tasks are filed under the epic [#449](https://github.com/WH1TE-SHAD0W/tournaments/issues/449),
   citing the BIL requirements, in the milestone
   [Phase 7 · Stripe subscriptions (after the event)](https://github.com/WH1TE-SHAD0W/tournaments/milestone/10).

Every step is gated (AGENTS.md §1): authentication and authorisation, a new public route (the Stripe
webhook) and schema changes all go to the owner.

## Tests across the waves
- Unit (`packages/rules`): Berger orders for 3 to 6, group balancing, ranking, tie decider, bracket
  modes with the worked examples in `docs/01-rules.md`, serve, set and match completion, undo.
- Playwright (WebKit) at phone and TV sizes: register a player and see them in the pool; score a full
  match and see it on the TV and in the standings.
- Load test on staging: 250 simulated viewers plus 10 referees tapping.

## Release
Freeze on 27 December. Rollback is redeploying the previous image tag. No database migrations after
the freeze.

## Retros
| Wave | Date | Lesson issues |
|---|---|---|
| — | — | — |
