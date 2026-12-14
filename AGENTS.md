# AGENTS.md — how an agent works in this repository

For any coding agent (Claude Code, Codex, …). Follow it exactly. When something here conflicts with
your own default workflow, **this file wins**.

## 0. Read before every task

1. `context.md`: what the app is and why. §3 has the dates; §8 lists what is still **undecided**.
2. `CLAUDE.md`: the architecture rules and boundaries (they apply to every agent, not only Claude).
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
  down follows `.claude/skills/feature-breakdown/SKILL.md`.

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
