# AGENTS.md — repository rules

Follow across all tools (Claude Code, OpenCode, Codex, …); **this wins** over defaults. Source: `factory/`, `.agents/skills/` (ADR 0013); `CLAUDE.md` imports this.

## What this is & hard facts
Phone-first Slovak table tennis app (QR signup, tap scoring, admin, TV). Monorepo: React (`apps/web`) → Hono/Node (`apps/server`) → Postgres; rules in `packages/rules`; Docker Compose + Cloudflare Tunnel.
- Event: **29 Dec 2026** (Slovakia, ~70 players); load-tested **250 viewers + 10 referees**.
- **Freeze 27 Dec** (rehearsal 28 Dec): MVP (`context.md` §4) due; no cut list; **no DB migrations after freeze**.

## Sources of record
- **Intent:** `context.md`; why: `context/brainstorm-log.md`; handover `context/handover-2026-12-14/` (read-only).
- **Behaviour:** `docs/specs/` (ADR 0002, e.g. `RUL-004`); new/changed behaviour → spec PR first; its build branch starts only after that spec/docs PR is merged, from the main that contains it.
- **Docs/tickets:** `docs/01-rules.md`–`docs/05-slovak.md`, `docs/architecture.md`, `docs/data-model.md`, `docs/adr/`, `docs/roadmap.md`. Issues on `origin`: fetch exact `#N` or stop; never substitute. Spec decides behaviour; ticket decides scope; report conflicts.

## Boundaries & architecture
- **Four roles (ADRs 0024, 0025):** `orchestrator` hands out issues and is the only one that writes to GitHub; `designer` takes those whose look is open; `builder` everything else; `reviewer` checks and never edits. One spawn, one role. Everything else is a skill. Runbook: `factory/agents/orchestrator.md`.
- **Ownership:** `designer`: the web app's source and public files. `builder`: app (`apps/server/src/`, `apps/server/migrations/`, `apps/web/src/`, `packages/rules/src/`), tests (`**/*.test.ts*`, `e2e/`, `load/`), `docs/`, `README.md`; specs (`docs/specs/`) in a PR of their own with the `spec` skill (impl PRs edit only **Status**/**Delivered by**, **History**, and a routine gap's `Default:`); the factory (`AGENTS.md`, `CLAUDE.md`, `factory/`, `.agents/skills/` + generated, `.github/workflows/`, `.github/ISSUE_TEMPLATE/`) only for an approved `factory:lesson` (ADR 0003). Infra (`compose/`, `Dockerfile`, `.github/workflows/`) only via explicit issue.
- `context.md`, `context/` human-owned; `design/` read-only (ADR 0012). Never deploy, alter stacks, touch DkIT VMs, Cloudflare, GHCR tags, or migrate staging/prod unless asked.
- **Architecture (ADRs 0005, 0006, 0010, 0011):**
  - **Rules:** pure functions (no I/O, clock, randomness except injected RNG), tested from `docs/01-rules.md`, shared by server & phone.
  - **Data:** Drizzle schema/module → `apps/server/src/db/schema.ts`. Never edit applied migrations or `meta/`; generate via `pnpm --filter server db:generate`, review SQL.
  - **Live:** tap updates `LiveMatchState` + same-tx `NOTIFY` on table channel w/ per-table seq (docs/04); finished sets/matches only (no point history); stateless server.
  - **Mutations:** zod-validated Hono RPC w/ request id (idempotency) & match version (optimistic lock); audit admin/takeover/undo/score changes.

## Frontend (ADRs 0012, 0015, 0017, 0018, 0028) & Working rules
- **The look is matched unless the issue says it is open.** Open → `designer`; only then is anything about designing loaded. A public page that can be read without a login meets `factory/rules/findable.md`.
- **Matched: port `design/designer-v2/` (its `README.md`) in Choppa's colours (ADR 0028); a page without its issue yet keeps `design/v0/`:** keep layout, Tailwind, colours, icons, copy; adapt Next.js → Vite/TanStack Router, mocks → RPC + TanStack Query, fake handlers → real calls. No design (screen, state, copy) → compose it from the design's existing parts, never ask or wait (ADR 0015). Spec beats prototype; list omitted unasked elements in PR.
- **Working rules:** (1) UI text only in `apps/web/src/locales/sk/` (Slovak verbatim; translate English via `docs/05-slovak.md`); server returns error codes, never prose. (2) Public screens show full names; **sex admin-only; age never public**; public routes return public fields only. (3) Referees have no records (shared PIN); typed name saved on match only. (4) Hash personal tokens, reg key, PIN; `Referrer-Policy: no-referrer`; strip names/tokens from logs/errors. (5) CSS vars in `design/v0/` (`app/globals.css`); dark default + light toggle, orange accent; no WTT branding; a tool or company the page names appears as its own unaltered logo. (6) Sort via `Intl.Collator('sk')` & Postgres ICU; search ignores diacritics (`unaccent`). (7) Small commits, short branches, CI green.
- **Out of scope (first event):** payments, native apps (PWA only; Capacitor later), doubles, rest time, cards/warnings, sound, multi-day leagues, cross-tournament rankings, Organiser role, admin diagnostics, seeds, language switch. Stripe sign-in is phase 7.

## 0. Read before every task
Never re-read `AGENTS.md`. Use `node factory/scripts/gather-ticket.mjs <N>` & line slices, not full specs.
0. Before a broad search, read `graphify-out/GRAPH_REPORT.md` or ask the code graph (`graphify` skill). CI builds it from `main`; never edit or commit `graphify-out/` (FAC-017).
1. `context.md` (§3 dates, §8 undecided), `docs/README.md`, relevant ADRs in `docs/adr/`.
2. Module spec (`docs/specs/`) for cited IDs (`RUL-004`), `docs/architecture.md`, `docs/01-rules.md`–`docs/05-slovak.md`.
3. Screens: `design/v0/README.md` → `design/v0/` (ADRs 0012, 0015). `context/brainstorm-log.md` only for *why*.

## 1. The owner decides; you implement
- Owner sets defaults, vetoes by exception (2 weeks to 27 Dec freeze).
- **Routine gaps (non-schema):** pick recommended option; record user-observable → `Default:` + `History` ("settled by default, <date>") in the PR (FAC-012), internal → PR **Decisions taken** under *Approach* (choice, rejected, why).
- **Ask only when** (one batch/issue, numbered, ★ on routine): (1) behaviour not in spec; (2) contradicts spec/ADR/`context.md`/prior answer; (3) gated/irreversible (deploy, stack, staging/prod migration, Cloudflare, auth, new public route, deleting data); (4) exposes personal data/secrets; (5) unsettled DB schema (table, column, type, default, nullability, index, constraint, enum, migration). Missing visuals are never asked (ADR 0015).
- **Never re-ask** answers in specs, issue comments, ADRs, or `context/brainstorm-log.md` (later wins). Never edit `context.md`, `context/`, or ADR decisions unless asked. Epics: `.agents/skills/feature-breakdown/SKILL.md`.

## 2. One issue → one branch → one PR → the owner merges
- Branch `<type>/<N>-<slug>` (`feat|fix|refactor|docs|test|ci|chore`) from `main`; Conventional Commits (`Refs #N`); stage only changed files; PR title `<type>(<scope>): <what>` (`rules|server|web|db|i18n|infra|docs|agents`); PR body: `Problem`, `Approach`, `Tests`, `Risk`, `Exclusions`, `Questions`, `Lessons`, `Closes #<N>` (`Refs #<N>` only on a `docs/<N>-…` branch whose issue stays open). Full `gh`/PR steps: `docs/workflow.md`.
- **Batching & routing:** Cap parallel PR batches at 4–6 non-overlapping issues (never >1 PR adding deps or editing `app.ts`/`factory.md` in parallel); route mechanical tasks (conflicts, docs, templates, small utilities) to `fast`/`flash` (reserve `inherit` for planning, rules/schema, complex features; the reviewer runs on Opus).

## 3. Hard rules
- **Never merge**, push to `main`, force-push, or rewrite history. One issue = one PR (split if too big).
- **Privacy & security:** Public repo; minors participate. Keep player data (names, ages, sex, phone, email, links) & secrets out of logs, errors, fixtures, issues, commits; synthetic Slovak names (`docs/05-slovak.md`). Auth: Better Auth `admin`, referee cookie (matching PIN version), or public routes (`docs/architecture.md`). Zod inputs; Drizzle SQL; React escaping only (no `dangerouslySetInnerHTML`/`innerHTML`); Postgres rate-limits (reg/IP, PIN/device). Delete personal data only via PRV-003/PRV-004 (else withdraw/cancel/supersede).
- **Destructive ops:** Never `rm -rf`, `git reset --hard`, `git clean -f`, force-push, `DROP`/`TRUNCATE`, `docker compose down -v`, `docker volume rm`, `drizzle-kit push`/`drop` (`factory/guards/block-dangerous-commands.mjs`). Never print/copy/stage `.env` (`factory/guards/secrets-guard.mjs`). Never weaken tests/checks for CI.

## 4. Verify before you push
- **Planning, testing, commits:** Plan first (files, tests, req IDs). Test every AC naming ID (`it("RUL-004 AC2: ...")`); Vitest (`packages/rules`, `apps/server` vs real Postgres); Playwright WebKit phone (390×844) + TV (1920×1080). Quote real summary lines; never claim unrun passes.
- **Docs & specs:** Mark delivered reqs `implemented` in `docs/specs/`. Update `README.md` & `docs/guide/` in same PR (FAC-005); don't edit `docs/roadmap.md`. Commands (`lint`, `typecheck`, `db:up`, `test`, `db:generate`, `build`, `e2e`): `docs/workflow.md`.

## 5. The learning loop (ADR 0003)
- Fill **Lessons** honestly in every PR (mechanism, never personal data; no habitual "none").
- After a wave closes, `/retro <wave>` files `factory:lesson` issues; `status:ready` fixes land in separate PRs (prefer hooks/tests/CI over prose). Never fix factory issues in feature PRs.

## 6. Where code goes
Per `docs/architecture.md`: rules in `packages/rules`; server modules in `apps/server/src/modules/<module>/` (routes → service → db; cross-module via `service.ts` only); screens in `apps/web/src/features/<module>/` ported from `design/v0/`.
