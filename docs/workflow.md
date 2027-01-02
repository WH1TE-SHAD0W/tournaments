# Workflow: issues, branches, PRs

> Agents follow `AGENTS.md` (the operational version of this page). This page is the owner's side.

## The loop

```
Owner: decides the behaviour → builder drafts a spec PR in docs/specs/ → owner merges it
   │
Owner: files or approves an issue that cites the requirement IDs ("Implements: RUL-004")
   │   "/build-feature N" in an agent session (Claude Code, OpenCode, …), or "work on #N"
   ▼
Agent: reads the issue + AGENTS.md + docs → branch <type>/<N>-<slug>
       → commits (Conventional Commits, "Refs #N") → local checks
       → pushes the branch → opens a PR ("Closes #N") → watches CI
       → comments the PR link on the issue → STOPS
   │   routine gap: settles it at the recommendation and records it under "Decisions taken"
   │   gated gap (AGENTS.md §1): comments one batch of numbered questions on the issue and waits
   ▼
Owner: reviews the PR → squash-merges → the branch is deleted → the issue closes via "Closes #N"
   ▼
GitHub Actions builds the image and pushes it to GHCR → the owner deploys by changing the image tag
on staging, then production (ADR 0026)
```

## Rules

| Topic | Rule |
|---|---|
| Branch name | `<type>/<N>-<slug>`; types: `feat`, `fix`, `refactor`, `docs`, `test`, `ci`, `chore` |
| Commits | Conventional Commits; `Refs #N` in the body |
| PR | one issue = one PR; the title is a Conventional Commit; body sections: Problem, Approach, Tests, Risk, Exclusions, Questions, Lessons; `Closes #N` |
| Who merges | **the owner only**; agents never merge |
| Merge method | squash, then delete the branch |
| `main` | changed through PRs, except the roadmap refresh workflow may commit only its generated status block directly to `main` (FAC-012, FAC-015, ADR 0014), and the graph refresh workflow only `graphify-out/` (FAC-017, ADR 0004; a PR that changes that folder fails CI); the initial import of the specs and factory is also exempt |
| CI | must be green before merging: one pipeline (PLT-008 item 7), defined once in `.github/workflows/pipeline.yml`; a pull request runs its checks and tests stages from `.github/workflows/pr.yml`, a push to `main` runs them, pushes the image and deploys staging from `.github/workflows/main.yml` |
| Undecided design | routine gaps are settled at the recommendation and listed under **Decisions taken**; the owner vetoes in a PR comment. Only product, contradiction, gated, schema or privacy gaps are asked, once, in one batch on the issue |
| Freeze | from 27 December 2026: fixes only, no migrations; anything else waits until after the event |

## A page with an open look

`designer` makes it (you choose one of three sketches). A new `reviewer` reads it as one of the people it is for, another uses it as a stranger to find faults, a new `designer`
repairs and finishes, and a new `reviewer` reviews the code and checks the repairs once (ADR 0025). Nobody scores it: **you judge the look when you merge.**

## What makes an issue ready for an agent

- Says which module and which ADRs apply.
- Cites requirement IDs from `docs/specs/` that are `accepted` and have no **Open:** line (or names
  the one acceptance item it leaves out because of it). The acceptance criteria live in the spec
  (ADR 0002).
- For a screen: its v0 design is in `design/v0/` (see its screen map) (ADR 0012). A screen without
  one is composed from the prototype's parts (ADR 0015); it does not wait.
- Names anything explicitly **out of scope**.
- For a page that should have its own look, or explain by interaction and motion: say **"the look is open"** (ADR 0017).
- Leaves no open design choice. If one exists, decide it in the issue first, or say "propose
  options in the PR".

## Agent execution & PR recipe

Resolve the repository from `origin` (`gh repo view --json nameWithOwner -q .nameWithOwner`) and follow this end-to-end flow for one issue `<N>`:

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

# 1. Gather ticket + cited spec sections in one script run (or inspect comments)
node factory/scripts/gather-ticket.mjs <N>
gh issue view <N> --repo "$REPO" --comments

# 2. Start from an up-to-date main
git fetch origin && git checkout main && git pull --ff-only origin main

# 3. Branch: <type>/<N>-<short-slug>
#    types: feat, fix, refactor, docs, test, ci, chore
git checkout -b feat/<N>-<slug>

# 4. Work in small commits (Conventional Commits, issue in the body)
git add <only the files you changed>          # never `git add -A` / `git add .`
git commit -m "feat(rules): add Berger fixtures" -m "Refs #<N>"

# 5. Verify locally (see Verification commands below); everything must pass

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

**PR title:** a Conventional Commit, `<type>(<scope>): <what>`, scope one of `rules`, `server`, `web`, `db`, `i18n`, `infra`, `docs`, `agents`. It becomes the squash commit on `main`.

**PR body sections**, in this order:
```markdown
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

A docs or spec PR whose issue must stay open (an epic, or a feature whose code comes later) is on a
`docs/<N>-…` branch and ends `Refs #<N>` for that same N instead of `Closes #<N>`. The
`pr-body` check accepts that line only there, and then needs no test lines (FAC-013 item 2).

## Verification commands

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck
pnpm --filter web run check:i18n  # Slovak keys and code agree both ways (I18N-001)
pnpm db:up && pnpm test           # Vitest: packages/rules + apps/server + apps/web; the server tests need Postgres and DATABASE_URL
node factory/scripts/run-tests.mjs server   # one package's suite, recorded for HEAD; in a linked worktree on its own
                                            # database tournaments_<folder> (the role needs CREATEDB), see docs/development.md
pnpm --filter server db:generate && git status --porcelain apps/server/migrations   # must print nothing
pnpm exec vitest run --dir load   # the load test's report arithmetic, a CI step
pnpm build
pnpm e2e                          # when apps/web changed: Playwright WebKit, phone and TV size
# For a built page, each with --dir <the built folder>; --help says the rest
node factory/scripts/check-findable.mjs    # SEO and AI readiness of a public page
node factory/scripts/check-craft.mjs       # covered, cut-off and overlapping text at every size
node factory/scripts/check-access.mjs      # WCAG, keyboard, zoom, and what a screen reader is given
node factory/scripts/check-return.mjs      # is a page whole after a reload in the middle?
node factory/scripts/between.mjs           # films of the way from one state to the next, for the eye
node factory/scripts/check-media.mjs       # weight and sharpness of pictures and films
node factory/scripts/check-upgrade.mjs     # what an upgrade lost or invented, against the old version
node factory/scripts/sentences.mjs         # what is said in every state, for somebody who looks for what is false
node factory/scripts/make-image.mjs        # a generated picture (needs a Gemini API key, costs money)
node factory/scripts/blender.mjs setup     # Blender for realistic 3D objects and stills
```

Useful dev commands:
```bash
pnpm install
pnpm db:up                       # local Postgres in Docker
pnpm --filter server db:migrate  # apply migrations locally
pnpm seed                        # Slovak sample data
REFEREE_PIN=… pnpm auto-play -- --seed 7   # rehearsal: plays the called matches through the referee endpoints (PLT-011)
pnpm dev                         # server on :3000, Vite on :5173 (proxies /api and /ws)
```

## Token efficiency: parallel batching & model routing

1. **Parallel batching:** Cap parallel PR batches to **4–6 non-overlapping issues**. Never run more than one PR in parallel that adds npm dependencies (`package.json` + `pnpm-lock.yaml`) or modifies shared hot files (`apps/server/src/app.ts`, `docs/specs/factory.md`, `.github/workflows/pipeline.yml`). Prefer disjoint modules (`packages/rules`, separate `apps/server/src/modules/*`, separate `apps/web/src/features/*`, `docs/`).
2. **Model routing:** Use `model: fast` (`flash` in Antigravity, `sonnet` in Claude Code) — or `flash_lite` for trivial edits — for mechanical tasks (conflict resolution, docs/ADR/README updates, templates, small utilities, PR management). Reserve `inherit` for planning, rules/schema design, and complex features; the reviewer (security reviews) runs on `opus`.
3. **Context hygiene:** Never re-read `AGENTS.md` (already injected into every session). Use `node factory/scripts/gather-ticket.mjs <N>` or targeted `StartLine`/`EndLine` slices instead of full spec files. Run `/compact` between merge batches.

