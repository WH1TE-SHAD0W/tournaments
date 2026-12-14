# AGENTS.md — how an agent works in this repository

The instructions for every coding agent and tool (Claude Code, OpenCode, Codex, …). Follow them
exactly. When something here conflicts with your own default workflow, **this file wins**. The
factory's agents, path rules and guards live in `factory/` and its skills in `.agents/skills/`,
written once for every tool
(ADR 0013); `CLAUDE.md` only imports this file.

## What this is
A phone-first web app that runs a one-day table tennis tournament: players register by QR code,
referees score by tapping, admins run everything, and a live TV dashboard shows every table. The
whole UI is in Slovak. pnpm monorepo: React SPA (`apps/web`) → Hono on Node (`apps/server`) →
PostgreSQL, with the tournament rules as pure functions in `packages/rules`. Self-hosted in Docker
Compose behind Cloudflare Tunnel.


## Hard facts
- First real event **29 December 2026** in Slovakia, about 70 players; load-tested for **250
  viewers plus 10 referees tapping**.
- **Code freeze 27 December.** Rehearsal at the venue 28 December. Everything in the MVP list
  (`context.md` §4) must work by the freeze; there is no cut list.
- **No database migrations after the freeze.**

## Sources of record
- **Intent:** `context.md` (above). Why decisions were made: `context/brainstorm-log.md`. The
  original hand-over (Product Spec v0.3 and its summaries) is kept verbatim in
  `context/handover-2026-12-14/`; never edit it.
- **Behaviour:** the living module specs in `docs/specs/` (ADR 0002). A requirement exists only
  there, as a numbered ID such as `RUL-004`. New or changed behaviour goes into a spec PR first.
- **Design and background:** `docs/01-rules.md` to `docs/05-slovak.md` (rules and algorithms, flows,
  data and API, live system, Slovak), `docs/architecture.md`, `docs/data-model.md`. Decisions:
  `docs/adr/`. Plan: `docs/roadmap.md`.
- **Tickets:** GitHub Issues in the repository behind `origin` (`git remote get-url origin`).
  Resolve `owner/repo` from `origin` for every `gh` call. Take the issue number from the request; if
  it cannot be fetched, stop and say so. Never substitute a similar issue. An issue is a work item:
  it cites the requirement IDs it implements and sets the scope.
- When the spec, the ticket, `context.md`, the design docs and the code disagree, the spec decides
  the behaviour and the ticket decides the scope. Report the disagreement; never settle it in code.

## Boundaries
- Application code: `apps/server/src/`, `apps/server/migrations/`, `apps/web/src/`,
  `packages/rules/src/` (owned by `developer`). Tests: `**/*.test.ts`, `**/*.test.tsx`, `e2e/`,
  `load/` (owned by `tester`). Docs: `docs/` and the root `README.md` (owned by `documenter`),
  except `docs/specs/` (owned by `spec-writer`; an implementation PR changes only the Status and
  Delivered by lines of what it delivers). Factory files: `AGENTS.md`, `CLAUDE.md`, `factory/`, `.agents/skills/`
  (and what `node factory/sync.mjs` generates: `.claude/`, `.opencode/`, `opencode.json`, the rest
  of `.agents/`),
  `.github/workflows/`, `.github/ISSUE_TEMPLATE/` (owned by `factory-steward`, through approved
  `factory:lesson` issues, ADR 0003). Infrastructure: `compose/`, `Dockerfile`, `.github/workflows/`
  change only through an issue that says so.
- `context.md` and `context/` are human-owned intent. Edit them only when the human asks.
- **`design/v0/` is the owner's screen design, read-only for agents** (ADR 0012). Every screen is
  ported from it; no agent designs a screen, component, state or copy that is not there. See
  *Frontend design* below.
- Never deploy, change a running stack, touch the DkIT VMs, Cloudflare (DNS, Tunnel, Turnstile) or
  GHCR tags, or run migrations against staging or production, unless the human explicitly asks.
- Keep the architecture (ADRs 0005, 0006, 0010, 0011):
  - **Rules:** every tournament rule (scoring, serve, Berger tables, groups, standings, ranking,
    qualification, brackets, dealing matches into table queues) lives in `packages/rules`: pure
    functions, no I/O, no clock, no randomness except an injected generator, unit-tested from the
    worked examples in `docs/01-rules.md`. The server and the phone both call it; neither
    re-implements it.
  - **Server layout:** one folder per module under `apps/server/src/modules/<module>/` (routes,
    service, schema, validation). Routes only call services; services are the only place that
    queries. A module calls another module only through its service's exported functions.
  - **Data:** Drizzle with one schema file per module, combined in `apps/server/src/db/schema.ts`.
    Never edit an applied migration; generate a new one into `apps/server/migrations/` with
    `pnpm --filter server db:generate` and review the SQL. Never hand-edit the migrations' `meta/`.
  - **Live path:** every tap updates the match's `LiveMatchState` row and, in the same transaction,
    sends `NOTIFY` on that table's channel with a per-table sequence number (docs/04). Only finished
    sets and matches are kept; individual points are never stored as history. The app server keeps
    no state of its own.
  - **Mutations:** every data change is an HTTP endpoint, validated with zod, called through Hono's
    typed RPC client, carrying a request id (idempotency) and, for a match, its version (optimistic
    locking). Every admin action, takeover, undo and score change writes an audit entry.

## Frontend design comes from v0 (ADR 0012)
- The owner designs every screen in v0 and exports it to `design/v0/` (screen map in `design/v0/README.md`).
  Agents **port** it into `apps/web/src/features/<feature>/`: same layout, components, Tailwind
  classes, spacing, colours, icons and copy. Change only what cannot run here: Next.js APIs →
  Vite/TanStack Router, mock data → typed RPC client + TanStack Query, fake handlers → real calls.
- **Don't invent, translate.** Every visible string moves to `apps/web/src/locales/sk/`. Slovak text
  is kept verbatim; English or placeholder text is translated into Slovak (glossary in
  `docs/05-slovak.md`), keeping its meaning, never rewritten into new copy.
- A screen task without its v0 design is **design pending** and does not start. A state, element or
  string the design lacks (loading, empty, error, offline, a confirmation) is not designed by the
  agent: reuse a pattern that already appears in a v0 design if it fits exactly, otherwise ask the
  owner in the issue's one batch of questions.
- **The spec is the source of truth; the v0 prototype is the look.** Where the prototype differs
  from `docs/specs/`, the port follows the spec and changes only what the requirement forces; that
  port is correct, not a design deviation. Prototype elements no requirement asks for are not built;
  list them in the PR.

## Working rules
1. No hard-coded user-facing text. Every string comes from the Slovak translation files
   (`apps/web/src/locales/sk/`); the server answers with error codes, never with prose.
2. Public screens show full player names. **Sex is visible to the admin only; age is never shown
   publicly.** Public endpoints return public fields only.
3. Referees have no records: one shared PIN. The name typed at match start is saved on that match only.
4. Personal-link tokens, the registration key and the referee PIN are stored only as hashes; send
   `Referrer-Policy: no-referrer`; strip names and tokens from logs and error reports.
5. Colours are CSS variables in one file, taken from the v0 theme export (`design/v0/` (`app/globals.css`));
   a dark theme (default) and a light theme with a toggle, both with the warm orange accent. Never use
   the WTT name, logo or artwork.
6. Sort names with `Intl.Collator('sk')` in the app and ICU collation in Postgres; search ignores
   diacritics through `unaccent`.
7. Small commits, short-lived branches, CI green before merge.

## Planning, testing, commits
- Before editing, give a short plan: which files change, which tests are added, and which
  requirement each change serves.
- Every business-logic change gets at least one test per acceptance item, named with the
  requirement ID (`it("RUL-004 AC2: nobody plays twice in a round")`). `packages/rules` and
  `apps/server` use Vitest (the server against a real Postgres, never mocks of it); screens use
  Playwright in WebKit at phone (390×844) and TV (1920×1080) size. Synthetic data only: the Slovak
  sample names in `docs/05-slovak.md`.
- **Definition of done:** tests pass, every string comes from the Slovak translation files, checked
  at phone and TV size in Playwright's WebKit browser, audit entries written, no personal data in
  logs. (A real iPhone run of the referee flow happens at the 28 December rehearsal.)
- Never claim tests pass without running them. Quote the summary line.
- Follow `AGENTS.md` for the issue → branch → PR flow (`docs/workflow.md` is the owner's side).
  Work on a branch `<type>/<N>-<slug>`, never on `main`. Use Conventional Commits with `Refs #N`.
  Stage only your own files. Push your own issue branch and open its PR; **never merge**, never push
  to `main`, never force-push. The owner merges.

## Privacy & security
- Player data (names, ages, sex, phone, email, personal links) never goes in logs, errors,
  fixtures, issues or commits. Treat the repository as public. Some players are minors.
- Three ways in, nothing else: admin routes need a Better Auth session with role `admin`; referee
  routes need the signed referee cookie whose PIN version matches the tournament's; public routes
  (registration with a valid window key and Turnstile, public reads, the player page by token) are
  listed in `docs/architecture.md`. A new public route needs a spec requirement that asks for it.
- Validate all input server-side with zod and use parameterised SQL (Drizzle) only. Render user
  content only through React's escaping, never `dangerouslySetInnerHTML` or `innerHTML`.
- Rate-limit registration per IP and the referee PIN per device, counted in Postgres.
- Deleting personal data happens only through the actions the privacy spec defines (deleting a
  player; removing age and sex after the event). Anything else is cancelled or withdrawn, not
  deleted.

## Destructive operations
Never run `rm -rf`, `git reset --hard`, `git clean -f`, force pushes, `DROP`/`TRUNCATE`, `docker
compose down -v`, `docker volume rm`, `drizzle-kit push` or `drizzle-kit drop`. A hook blocks the
obvious ones (`factory/guards/block-dangerous-commands.mjs`). Never print, copy or stage a `.env`
file (`factory/guards/secrets-guard.mjs`).

## Out of scope for the first event
Payments, native apps (PWA only; Capacitor later), doubles, rest time, cards and warnings, sound,
multi-day leagues, rankings across tournaments, an Organiser role, an admin diagnostics page,
seeds, a language switch. Paid sign-in with Stripe subscriptions is phase 7, after the event.

## Commands (once scaffolded, wave 1)
```
pnpm install
pnpm db:up                       # local Postgres in Docker
pnpm --filter server db:migrate  # apply migrations locally
pnpm seed                        # Slovak sample data
pnpm dev                         # server on :3000, Vite on :5173 (proxies /api and /ws)
pnpm typecheck
pnpm test                        # Vitest: rules + server
pnpm e2e                         # Playwright, WebKit, phone and TV sizes
pnpm --filter server db:generate # new migration from the schema
```

## 0. Read before every task

1. `context.md`: what the app is and why. §3 has the dates; §8 lists what is still **undecided**.
2. The rules above: hard facts, sources, boundaries, architecture, privacy, destructive operations.
3. `docs/README.md`, then the ADRs in `docs/adr/` that touch your task. ADRs are binding.
4. The module's spec in `docs/specs/` and every requirement the issue cites (`Implements: RUL-004`).
   The requirements are what you build; the issue only sets the scope.
5. `docs/architecture.md`: the folder layout and which files belong to a module. The background
   pages `docs/01-rules.md` to `docs/05-slovak.md` for worked examples and context.
6. For any screen: its v0 design in `design/v0/`, found through the screen map in `design/v0/README.md`
   (ADR 0012). It is the design you port; you never design.
7. `context/brainstorm-log.md`, only when you need to know *why* a decision was made.

## 1. The owner decides; you implement

- The owner decides by **setting the default and vetoing by exception**, not by answering every
  gap. The schedule is two weeks to a hard freeze (27 December 2026): a question that waits a day
  costs a day.
- **Decide and record (the default).** If the spec, the issue or the docs leave a gap in
  implementation detail outside the database schema (names, env var names, libraries and versions,
  limits, error codes, ordering, file layout, CI settings, what a refusal says), pick the option you
  would have recommended, carry on, and record it:
  - behaviour a user can observe → a one-line `Default:` entry in the module's spec through
    `spec-writer`, with a History line "settled by default, <date>";
  - everything else → the PR's **Decisions taken** line (add it under *Approach*): the choice, the
    alternative you rejected, and why. The owner vetoes by commenting; a veto is an ordinary change.
- **Ask only when** (then comment on the issue with numbered options and your recommendation, and
  wait):
  1. the choice adds, removes or changes product behaviour the spec does not describe;
  2. it contradicts the spec, an ADR, `context.md` or an earlier owner answer;
  3. it is gated and cannot be undone by a later ordinary PR: a deploy, a change to a running stack,
     a migration against staging or production, Cloudflare (DNS, Tunnel, Turnstile), authentication
     or authorisation, a new public route, deleting data;
  4. it exposes personal data or anything the repository must not hold;
  5. it touches the database schema in any way the spec or the issue does not already settle: a
     table, a column, its name, type, default or nullability, an index, a constraint, a stored enum
     value or a migration;
  6. a screen needs anything visual that its v0 design does not have: a screen, component, state
     (loading, empty, error, offline, confirmation), layout or copy, and no pattern already in a v0
     design fits exactly (ADR 0012). List the missing pieces so the owner can make them in v0.
- **Visual design is never a routine gap.** Never settle it by default.
- **Never re-ask.** Before asking, search the spec, the issue and its comments, the ADRs and
  `context/brainstorm-log.md`; a question already answered there is not asked again. A message the
  owner typed instead of picking an option is the answer. Where two owner answers disagree, the
  later one wins; record it, don't ask which.
- **Batch.** Ask at most once per issue. Put every item that must be asked in one numbered list,
  with the routine items marked ★ so "accept all ★" answers them in one line.
- A gap in a requirement is fixed by a spec PR (`spec-writer`) before the code when it falls under
  *Ask only when*; a routine one is settled by default in that spec as above.
- Never change `context.md`, anything in `context/`, or an ADR's decision, unless the issue
  explicitly asks.
- Record every owner decision or convention where every agent reads it: a spec PR, the issue, or a
  repository file. Never keep one only in an agent's local memory.
- Features are epics and tasks are issues, and every issue belongs to an epic. Breaking a feature
  down follows `.agents/skills/feature-breakdown/SKILL.md`.

## 2. One issue → one branch → one PR → the owner merges

The owner starts a task by naming an issue, for example "work on #12" or `/build-feature 12`.
Resolve the repository from `origin` (`gh repo view --json nameWithOwner -q .nameWithOwner`).

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

# 1. Read the task: the body and all comments; the newest comments are the current state
gh issue view <N> --repo "$REPO" --comments

# 2. Start from an up-to-date main
git fetch origin && git checkout main && git pull --ff-only origin main

# 3. Branch: <type>/<N>-<short-slug>
#    types: feat, fix, refactor, docs, test, ci, chore
git checkout -b feat/<N>-<slug>

# 4. Work in small commits (Conventional Commits, issue in the body)
git add <only the files you changed>          # never `git add -A` / `git add .`
git commit -m "feat(rules): add Berger fixtures" -m "Refs #<N>"

# 5. Verify locally (see §4); everything must pass

# 6. Push your branch and open the PR
git push -u origin HEAD
gh pr create --repo "$REPO" --base main \
  --title "feat(rules): add Berger fixtures" \
  --body-file <file with the sections below>

# 7. Watch CI; fix failures caused by your change (max 3 attempts, then comment and stop)
gh pr checks --watch

# 8. Comment the PR link on the issue, then STOP
gh issue comment <N> --repo "$REPO" --body "PR: <url>, CI: <green|red, why>"
```

**PR title:** a Conventional Commit, `<type>(<scope>): <what>`, scope one of `rules`, `server`,
`web`, `db`, `i18n`, `infra`, `docs`, `agents`. It becomes the squash commit on `main`.

**PR body sections**, in this order:
```
## Problem        what the issue asks, in one or two sentences
## Approach       what you changed and why; files touched; Decisions taken
## Tests          one line per requirement ID → the test that names it; the test summary line
## Risk           what could break; migrations generated (yes/no, reviewed?)
## Exclusions     what you deliberately did not do
## Questions      open points for the owner (or "none")
## Lessons        what the factory should learn (or "none"): retries, re-asked questions,
                  wrong assumptions, hook/CI/tool friction, and the fix you would suggest

Closes #<N>
```

## 3. Hard rules

- **Never merge** a PR, never push to `main`, never force-push, never rewrite pushed history. The
  owner merges (squash) and deletes the branch.
- One issue = one PR. Don't fix unrelated things; mention them under *Exclusions* instead. If an
  issue is too big for one PR, comment and suggest a split before starting.
- Never deploy, never change a running Compose stack or a GHCR tag, never touch the DkIT VMs or
  Cloudflare, never run migrations against staging or production.
- Never edit an applied migration or its `meta/` folder by hand, never use `drizzle-kit push`
  (ADR 0010). **No migrations after the 27 December freeze.**
- Personal data is deleted only by the actions the privacy spec defines (PRV-003, PRV-004);
  everything else is withdrawn, cancelled or superseded, not deleted.
- **Treat the repository as public.** No secrets, tokens, `.env` contents or real personal data
  (player names, ages, phone numbers, emails) in code, fixtures, commits, issues or PRs. Use
  synthetic data only: the Slovak sample names in `docs/05-slovak.md`.
- No hard-coded user-facing text: every string comes from `apps/web/src/locales/sk/`.
- **Never design the frontend** (ADR 0012). Port the v0 design in `design/v0/` faithfully; never edit
  `design/`; translate English design text into Slovak instead of writing new copy; a screen without
  a v0 design does not start.
- Never weaken a test or a check to get CI green. If a check is wrong, say so in the PR.

## 4. Verify before you push

The commands exist once the scaffold issue (wave 1) has landed. Until then, the scaffold issue you
are working on defines them.

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck
pnpm db:up && pnpm test           # Vitest: packages/rules + apps/server against Postgres
pnpm --filter server db:generate && git status --porcelain apps/server/migrations   # must print nothing
pnpm build
pnpm e2e                          # when apps/web changed: Playwright WebKit, phone and TV size
```

- There must be at least one test per acceptance item the PR delivers, with the ID in its name
  (`it("RUL-004 AC2: nobody plays twice in a round")`), and the PR sets those requirements to
  `implemented` in the spec. Quote the real summary line in the PR, and never claim a pass you
  didn't see.
- The same PR updates the public docs (FAC-005): the `README.md` capability list for every
  requirement it implements, the module's page in `docs/guide/`, and the quick start if running
  changed. It does not edit `docs/roadmap.md`: its PR body names the issue on a `Closes #N` line,
  and the documenter updates the roadmap after the merge, in one PR per batch.

## 5. The learning loop (ADR 0003)

- Fill **Lessons** honestly in every PR. Describe the mechanism, never personal data. "none" is
  fine when nothing went wrong; habitual "none" is not.
- When every issue of a wave in `docs/roadmap.md` is closed, a session runs `/retro <wave>`.
  `factory-steward` turns the Lessons into `factory:lesson` issues; the owner approves them
  (`status:ready`); the steward fixes each one in its own PR, preferring a hook, test or CI check
  over more text. The owner merges.
- Never fix a factory problem inside a feature PR. Put it under Lessons instead.

## 6. Where code goes

Follow `docs/architecture.md`: tournament rules as pure functions in `packages/rules`; server code
by module in `apps/server/src/modules/<module>/` (routes → service → db); screens by module in
`apps/web/src/features/<module>/`, ported from `design/v0/` (see its screen map). Routes only call services;
services are the only place that queries; a module uses another only through its `service.ts`.
