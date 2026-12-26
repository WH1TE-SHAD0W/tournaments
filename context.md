# context.md — what this app is and why

Human-owned intent. Agents read it; only the owner edits it. Source: Product Spec v0.3
(14 December 2026), kept verbatim in `context/handover-2026-12-14/`. Where this file and a module
spec in `docs/specs/` disagree, the spec decides the behaviour and the disagreement is reported.

## §1 What it is
A phone-first web app that runs a one-day table tennis tournament end to end. Players register by
scanning a QR code, referees score matches by tapping on their phones, admins run everything from a
console, and a live public dashboard (with a TV mode for a projector) shows every table, every
match, the group standings and the playoff bracket. Each division plays a balanced round-robin
group stage, then a single-elimination bracket with a third-place match.

Built for 32 to 100 players and 2 to 12 tables, but flexible for any number of players. One
tournament at a time, one day. Reusable for later events and flexible to their needs.

## §2 Who it is for
| Who | How they get in | What they need |
|---|---|---|
| **Admin** (two accounts on event day, defined in the server's `.env`) | email + password | set up the event, manage players, divisions, groups, tables and the bracket, override any score, run the live control room, export results and diplomas, delete a player's data |
| **Referee** (about 10) | one shared PIN, no account; types their name per match | pick a match, score it by tapping with big buttons, undo, timeout, walkover, retirement, hand over a match when a phone dies |
| **Player** (about 70 at the first event, some minors) | no login; registers by QR code, keeps a personal link | know their group, their next match, their table, and when they are called |
| **Spectator** (up to 250 at once) | no login | follow tables, matches, standings and the bracket live, on a phone or the venue TV |

The **owner** (the person who runs this repository) decides the product and merges every change.

## §3 Hard facts
- First real event: **29 December 2026** in Slovakia, about 70 players.
- **Code freeze 27 December 2026.** Dress rehearsal at the venue on **28 December**, including a
  real iPhone run of the referee flow.
- Everything in the MVP list (§4) must work by the freeze. **There is no cut list.**
- Load: designed and load-tested on staging for **250 viewers plus 10 referees tapping** (about 1 to
  3 events per second).
- No database migrations after the freeze. Rollback is redeploying the previous image tag.

## §4 Scope
**MVP (working by 27 December):**
1. QR registration and admin add, with a shared registration pool and suggested division splits.
2. Divisions (kids under 18, men 18–35, 36–65, 65+, women of any age) that start and finish
   independently.
3. Flexible groups (balanced sizes, random shuffle, pre-assigning and pinning, manual swap) and
   round-robin standings. No seeds.
4. Fair qualification with a tie decider and an even single-elimination bracket.
5. Tap-to-score referee scoring with undo, automatic set and match prompts, serve indicator and timeout.
6. Per-table queues with automatic assignment and manual reassignment.
7. Public dashboard and per-table TV mode with live WebSocket updates.
8. Slovak language throughout; another language can be added later as translation files only.
9. Result export, printable diplomas, and deleting a player's data on request.

**Later (after the first event):** separate Organiser and Admin roles; an admin diagnostics page;
a Capacitor app; moving hosting to Cloudflare Workers; push or SMS notifications; double
elimination or consolation brackets; doubles; paid sign-in with Stripe subscriptions (phase 7);
multi-tournament history and rankings; printable scoresheets.

**Out of scope for the first event:** payments, native apps (PWA only), doubles, rest time, cards
and warnings, sound, multi-day leagues, rankings across tournaments, an Organiser role, an admin
diagnostics page, seeds, a language switch, players editing or withdrawing their own registration.

## §5 Modules
Each module has a living spec in `docs/specs/` with numbered requirements (prefix in brackets).
| Module | What it covers | Spec |
|---|---|---|
| Rules engine (RUL) | scoring, serve, Berger tables, groups, standings, ranking, qualification, brackets, dealing matches into table queues; pure functions in `packages/rules` | `docs/specs/rules.md` |
| Registration (REG) | QR registration window, form, personal link, shared pool, duplicates, caps | `docs/specs/registration.md` |
| Divisions and groups (DIV) | divisions, suggested splits, starting a division, group generation, shuffle, pinning, swaps, locking, match formats | `docs/specs/divisions.md` |
| Referee scoring (SCO) | PIN sessions, match list, lock and takeover, tap-to-score, prompts, undo, timeout, walkover, retirement, corrections, offline taps | `docs/specs/scoring.md` |
| Live system (LIV) | live state, transactional events, channels, ordering, reconnect, polling fallback, load | `docs/specs/live.md` |
| Tables and queues (TAB) | tables, per-table queues, auto-assign, calling players, the live control room | `docs/specs/tables.md` |
| Playoffs (BRK) | advancing, qualifiers, tie decider, bracket modes, progression, final placings | `docs/specs/playoffs.md` |
| Dashboard and TV (DSH) | public tabs, player view, TV mode | `docs/specs/dashboard.md` |
| Admin console (ADM) | admin sign-in, tournament setup, players, referee PIN, audit log, results, exports, diplomas | `docs/specs/admin.md` |
| Privacy (PRV) | what is public, retention, deleting a player, hashed secrets | `docs/specs/privacy.md` |
| Slovak language (I18N) | translation files, plurals, formats, collation, diacritic-insensitive search | `docs/specs/i18n.md` |
| Platform (PLT) | API conventions, security headers, rate limits, health, monitoring, backups, deploy, CI, theme, seed data | `docs/specs/platform.md` |
| Factory (FAC) | how changes are specified, built, reviewed and merged | `docs/specs/factory.md` |

## §6 Privacy
The venue is in Slovakia and the server in Ireland, so GDPR applies; some players are minors.
- Player **names are public** on the website and TV (players know each other). **Sex is visible to
  the admin only. Age is never shown publicly.**
- Collect only what is needed. The form states the purpose, that names and results are kept for the
  tournament history, and how to ask for deletion. Under 16, a parent or guardian confirms the
  registration with a checkbox.
- Names and results are kept until a player asks for deletion. Age, sex, phone and email are removed
  once the event is over and its divisions are final.
- A "delete this player" action removes or anonymises everything about that player, including
  audit entries and backups taken afterwards.
- Personal-link tokens are stored as hashes and, as a documented exception like the PIN's below, also as an
  encrypted copy (the same encryption and key, PLT-013) so the admin can show a player's link again (REG-007).
  Registration has no key: the open or closed window is
  the gate (REG-001). The referee PIN is stored
  as a hash and, as the other documented exception, also as an encrypted copy (authenticated
  encryption, key only in the server's `.env`, PLT-013) so the admin can show it (ADM-004); no
  plaintext PIN is ever stored, and a database dump alone does not reveal it. Pages send
  `Referrer-Policy: no-referrer`. Names and tokens are stripped from logs and error reports.
- The repository is public: code, fixtures, issues and PRs use synthetic data only (the Slovak
  sample names in `docs/05-slovak.md`).

## §7 Constraints and stack (decided; see `docs/adr/`)
- pnpm monorepo, TypeScript everywhere: `apps/web` (React SPA, Vite, TanStack Router and Query,
  Tailwind + shadcn/ui, i18next), `apps/server` (Hono on Node, zod, typed RPC, WebSockets, serves
  the SPA), `packages/rules` (pure functions shared by phone and server).
- PostgreSQL with Drizzle and SQL migrations; `pg` pool. **Postgres is the single source of truth
  for live play**; events go out with `LISTEN/NOTIFY` in the same transaction as the write. No Redis.
- Admin auth: Better Auth. Referees: one shared PIN, no records.
- Self-hosted in Docker Compose on the DkIT XCP-ng cluster behind Cloudflare Tunnel; images built by
  GitHub Actions and pushed to GHCR. Later target: Cloudflare Workers, so keep the event shape and
  the rules package transport-neutral.
- The app is called **Choppa**; its logo is the orange paddle with green bars (PLT-012, #1290).
- Dark theme (the default) and a light theme with a toggle, both with the warm orange accent, as in
  the v0 export; colours as CSS variables in one file. Never the WTT name,
  logo or artwork.

## §8 Open questions
Numbered as in the spec (§18), plus the disagreements found while importing it. The owner answers
them; `spec-writer` records each answer in the spec that carries the matching **Open:** line. The
numbers stay fixed because the specs' History lines cite them.

**Still open:**
- **9.** Does DkIT's IT policy allow hosting this event's personal data, including minors', on its
  cluster? (PRV-006)
- **11.** Who lends an iPhone for the 28 December rehearsal? (roadmap, wave 0)

**Answered on 14 December 2026** (recorded in the specs by PR #448):
- **1.** Kids are everyone under 18; women are one division, not split by age. (DIV-001, #39)
- **2.** A required parent or guardian checkbox when the age is under 16. (REG-002, #40)
- **3.** Players cannot edit or withdraw their own registration; they ask at the desk. (REG-007, #41)
- **4.** Diplomas for the top three per division, A4 portrait, layout from v0. (ADM-008, #42)
- **5.** A no-show goes straight to a walkover prompt; the timer defaults to 10 minutes. (SCO-011, #43)
- **6.** No English switch: Slovak only; another language later is only its translation files.
  (I18N-001, #44)
- **7.** Colours from the v0 export, keeping its light theme and toggle. (PLT-012, #45) The name
  and logo were changed on 20 December 2026: the app is **Choppa**, with the owner's paddle-and-bars
  logo traced to SVG, replacing "Rally — Slovenský pohár" and the v0 logo. (PLT-012, #1290)
- **8.** Age is removed after the event, with sex, phone and email. (PRV-003, #46)
- **10.** The admin accounts are defined in each VM's `.env`. The staging host is chosen and kept in its
  `.env` and Cloudflare Tunnel, not in the repository; production is chosen once staging runs.
  (ADM-001, PLT-008, #51)
- **12.** TV mode rotates tables, then group standings, then the bracket (15 s table pages; standings and
  bracket 20 s every 2 minutes). (DSH-007, #47)
- **13.** No seeds: a random draw; pre-assigned and pinned players stay locked in their group. Bracket
  seeds come only from group results. (RUL-006, DIV-006, BRK-004, #48)
- **14.** A flagged walkover counts the sets needed (2-0, 3-0, 4-0) and no points. (RUL-014, #49)
