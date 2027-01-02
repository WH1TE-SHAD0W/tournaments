---
name: implement
description: "Implementation and QA checklist for tournament app features and fixes (packages/rules, apps/server, apps/web, migrations, and Vitest/Playwright tests). Load when writing application code or tests."
---

# Implement — code & test checklist

## Code rules (ADRs 0005, 0006, 0008, 0010, 0011, 0012)
- **Scope:** `packages/rules/src/`, `apps/server/src/`, `apps/server/migrations/`, `apps/web/src/` (including `locales/sk/`). Smallest change that satisfies the cited requirements; no speculative features.
- **Rules (`packages/rules`):** pure functions only (no I/O, clock, or randomness except injected RNG). Server and SPA call them, never re-implement.
- **Server (`apps/server`):** routes call services; services own queries; cross-module calls go through `service.ts`. Tap writes `LiveMatchState` + same-tx `NOTIFY`. One Drizzle schema file per module; never edit applied migrations (use `pnpm --filter server db:generate`). Ask instead of defaulting unsettled DB schema (`AGENTS.md` §1).
- **Privacy & text:** never log names, ages, contact details, tokens, keys, or PIN; use the `pii-sanitizer` skill on free-text logs/errors. Public endpoints return public fields only. UI strings only in `apps/web/src/locales/sk/`; server returns error codes.
- **v0 screens (ADRs 0012, 0015):** a screen whose look the issue opens is `designer`'s (ADR 0017). Port the others from `design/v0/` (`design/v0/README.md`). Keep layout, components, classes, colours, and copy; replace only Next.js APIs, mocks, and fake handlers. Missing design → compose it from the prototype's existing parts and the spec; list the parts used in the PR.
- **UI behaviour:** before building or changing UI, load the `modern-web-guidance` skill and follow `factory/rules/ui-practices.md`.
- **Ported inputs (#951):** before porting a screen, list every input the prototype collects (fields, selects, checkboxes, free text). Port only the inputs a cited requirement asks for; list the others in the PR under *Exclusions* as omitted unasked elements. A new stored free-text field (column, audit detail, JSON payload, note) needs a requirement and a line in the PR saying how PRV-004 deletion reaches it.
- **Spec status:** set each delivered requirement's **Status** to `implemented` and fill **Delivered by** in `docs/specs/`; for a routine gap, add its `Default:` and a **History** line (FAC-012); change nothing else in the spec.

## Test rules (`factory/rules/tests.md`)
- **`packages/rules`:** Vitest unit tests from worked examples in `docs/01-rules.md`.
- **`apps/server`:** Vitest integration tests against real Postgres (`pnpm db:up`), never a mocked DB.
- **`apps/web` (`e2e/`):** Playwright WebKit at phone (390×844) and TV (1920×1080).
- **Traceability (ADR 0002):** at least one test per acceptance item naming the requirement ID (`it("RUL-004 AC2: ...")`).
- **Synthetic data only:** Slovak sample names from `docs/05-slovak.md` and `example.test` emails.
- **Adversarial cases (apply what fits):** empty/whitespace strings, boundary/over-limit values, unknown IDs (404), SQL metacharacters & `%`/`_`, diacritics search (`unaccent`), HTML/script payloads as plain text, 401/403 auth/PIN/key checks, public response leak checks (PRV-001), out-of-order taps / stale match version / duplicate request IDs.
- **No chatter:** never send `send_message` progress updates or "I am ready to implement" turns; start implementing immediately and send one final report when done (or if blocked).
- **Commit trailer (#949):** every commit ends with exactly one `Co-Authored-By:` line, naming the model that wrote the commit, as the session's attribution note gives it. A brief that names another model does not change it; never ask about it in a report. The `commit-trailer` guard refuses a commit with no such line or with two different ones.
- **Pre-report verification gate:** run a single pre-report command verifying `git diff --stat main...HEAD` is non-empty, `git status --short` is clean of uncommitted tracked edits, and `pnpm --filter <pkg> lint && pnpm --filter <pkg> typecheck` (plus `pnpm e2e` if UI changed) pass. Then run `node factory/scripts/run-tests.mjs <package>` (`server`, `web` or `rules`) instead of `pnpm test`; it repeats only a known Windows worker crash and records the result for your HEAD commit (#772). Quote its `RESULT:` line and the Vitest summary lines, and its last `REASON:` line when the record is not a pass. In a linked worktree it tests against its own database, `tournaments_<worktree folder>`, created on the server `DATABASE_URL` names (the role needs `CREATEDB`), so parallel worktrees never share one; the main checkout keeps its own (#948).

## Docs, in the same PR (FAC-005)
| When the PR | Update |
|---|---|
| sets a requirement to `implemented` | its line in *What it can do* of `README.md` |
| changes what a user can use | the module's page in `docs/guide/` and its `README.md` |
| changes how to install, run, test or deploy | `docs/guide/quick-start.md`, `docs/development.md` |
| adds or changes a route, an event or a module | `docs/architecture.md` |
| changes labels, templates or the process | `docs/workflow.md` |
| decides something that binds later work | an ADR, with the `adr` skill |

Every constraint names where it comes from: an issue, a requirement ID, `context.md` or `AGENTS.md`. Never edit `docs/roadmap.md` in a feature PR: it gets its own docs PR after a batch.

## An upgrade or a new page
`node factory/scripts/check-upgrade.mjs compare` against the old version, and `check-findable.mjs --page </page/>` on the built site: 100% each, or the PR says what is missing and why (`factory/rules/upgrade.md`, `findable.md`).
