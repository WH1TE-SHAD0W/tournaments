---
name: batch-issues
description: "Inspect live startable GitHub issues, organize them into conflict-free parallel tracks (up to 4–6 per stage, max 7 sequential issues per track), and output a ready-to-paste /goal prompt using persistent builder subagents on Model flash, and designer for issues whose look is open. Each stage ends when its PRs' CI is green, then waits for the owner's `continue`. `--max` lifts the batching limits: every open issue, chained on up to 12 non-overlapping tracks, with no stops between issues. `--speed-run` merges the PRs that FAC-012 allows once they are reviewed and green, holds the rest for the owner, and does not stop in between; it combines with `--max`."
argument-hint: "[--max] [--speed-run] [optional: wave, max stages, or explicit issue list]"
disable-model-invocation: true
---

# /batch-issues — generate a staged multi-track `/goal` prompt (`Model: "flash"`)

Input: `$ARGUMENTS`

When the user invokes `/batch-issues`, **do not implement any code**. Instead, inspect live startable issues and output a **ready-to-paste `/goal` prompt** they can drop into a new session.

**Mode:** remove the flags from `$ARGUMENTS` and read the rest as the usual filter. With `--max`, apply §5, which replaces the parts of §1, §2 and §4 it names. With `--speed-run`, apply §6 on top of whichever loop is in use. Ignore the section of a flag that was not given, and never add a flag yourself.

> **Why `invoke_subagent` instead of `/teamwork` (`swarm`):** `swarm` only exposes the `neon`/`hydrogen`/`carbon`/`claude` catalog and has no `flash` tier. `invoke_subagent` supports `Model: "flash"` (and `"flash_lite"`) directly on `builder` while still giving each track an isolated `Workspace: "share"` and persistent `conversationId` via `send_message`.

## 1. Inspect live startable issues

**Pick order (#1071):** `node factory/scripts/next-issues.mjs` lists the open, unblocked issues in the order to take them, from their labels alone (priority, then features and frontend, then chores, then approved factory lessons; epics, `owner:action`, blocked, in-review, unapproved lessons, Stripe, Wave 7, issues with an open PR or an open dependency left out; `--json` also gives each left-out issue's reason). Fill tracks in that order, and whenever a track frees up, give it the first listed issue that touches none of a running track's files. Never keep a queue of your own in notes.

Then run `node factory/scripts/refresh-roadmap.mjs` for the wave and dependency picture. If `$ARGUMENTS` names specific issues or a wave filter, keep only those, still in the script's order.

Also check the open pull requests (`gh api repos/{owner}/{repo}/pulls?state=open`) so you don't schedule issues that already have one; the script leaves those out too.

When chaining follow-up issues across stages, read each open issue's blockers with `gh api repos/{owner}/{repo}/issues/<N>/dependencies/blocked_by` and its `Depends on:` lines (GraphQL is blocked in cloud sessions), so you can schedule locked issues into later stages once their prerequisites are scheduled in earlier stages.

## 2. Group into conflict-free tracks (up to 4–6 tracks, max 7 stages)

Create as many **non-overlapping tracks** as the startable issues naturally split into (typically **3–6 tracks**, capped at **4–6 parallel issues per stage** per `AGENTS.md` §2), with **at most 7 sequential issues per track** (Stages 1–7):

- **Isolation rule:** No two tracks in the same stage may touch the same module/files. Common natural tracks:
  - `packages/rules` (pure rules & unit tests — no DB, no `app.ts`, no `apps/web`)
  - `apps/server/src/db` (schema tables & `db:generate` — **strictly 1 DB track / 1 migration per stage** so `schema.ts` and `migrations/meta/_journal.json` never collide)
  - `apps/web` (SPA routes & components)
  - `apps/web/src/locales/sk` (i18n)
  - `apps/server` (non-DB helpers/routes)
  - `infra` / `docs` (CI, Compose, docs)
- **Hard constraints (`AGENTS.md` §2):**
  - Cap at **4–6 parallel workers** per stage (1 issue per track per stage).
  - Never >1 issue adding deps (`package.json`/`pnpm-lock.yaml`) or editing `apps/server/src/app.ts` or `factory.md` in the same stage.
  - Order dependencies within a track (e.g., Compose before quick-start docs, root layout before dependent screens).
  - **Chaining across stages:** Only schedule a locked issue in Stage $k$ if **every** open blocker in its `blockedBy` list is scheduled in Stage $< k$. Mark chained issues with their prerequisite(s) (e.g. `*(after #119)*`) so the coordinator verifies they are unlocked before dispatching Stage $k$.

## 3. Model routing (`invoke_subagent`)

- **Track builders:** `invoke_subagent(TypeName: "builder", Model: "flash", Workspace: "share", Role: "Track <X> Builder")` — 1 persistent subagent per track. Save each returned `conversationId`.
- **Who gets a slot** (`factory/agents/orchestrator.md`): an issue that says **"the look is open"** goes to `designer` (`Model: "inherit"`), every other one to `builder`. Put design issues on a track of their own: `designer` stops once for the owner's choice of three sketches, and no other track may wait for that. After it hands over, the coordinator runs the rest of *A page with an open look* (a reader, a stranger, a new `designer` to finish, then the review), each a new agent; these replace step 4's single review and are written into the prompt. Work that both need, such as shared styles, comes first, on one track.
- **Between stages:** **Never kill track builders** between stages (`manage_subagents`). An idle subagent costs 0 tokens; wake each track's existing `builder` for its next issue via `send_message(Recipient: <conversationId>, Message: ...)` so it keeps its codebase context. Only kill builders when all stages are complete.
- **Reviewer:** `invoke_subagent(TypeName: "reviewer", Model: "inherit", Workspace: "inherit", Role: "Stage Reviewer")` (or `"flash"` if the user requests ultra-low cost).

## 4. Output the Stage Table + Ready-to-Paste Prompt

Present:
1. A concise **Stage × Track table** showing each issue number + short title (max 7 stages).
2. A single fenced **`text` code block** starting with `/goal` (no `/teamwork`) that the user can copy directly into a new session, containing:
   - The exact tracks (`track-a`, `track-b`, ... with `#N1 -> #N2 -> ...`, max 7 per track).
   - **Persistent `builder` subagents on `Model: "flash"`:**
     - Spawn 1 `builder` per track when its **first active stage** begins (usually Stage 1; Stage 2+ for tracks unlocked by Stage 1) via `invoke_subagent` with `Model: "flash"` and `Workspace: "share"`, and save each `conversationId`.
     - Subsequent stages on that track: reuse the exact same `conversationId` via `send_message`. Never kill builders between stages.
   - The 6-step Stage Loop:
     1. **Sync `main`:** Coordinator pulls `main`; each track builder runs `git fetch origin && git checkout main && git pull --ff-only origin main` inside its `share` workspace before branching `<type>/<N>-<slug>`.
     2. **Pre-gather once (Coordinator):** run `node factory/scripts/gather-ticket.mjs <N>` for each issue in the current stage and pass **only** the ticket summary, exact AC IDs (`it("ID ACx: ...")`), target paths, and branch name in each builder's prompt/`send_message`.
     3. **Implement & test (Track builders):** builders load `implement` (and `pii-sanitizer`/`spec` only if needed), skip `send_message` progress updates or "ready to implement" turns, run a single pre-report verification command (`git diff --stat main...HEAD` non-empty, `git status --short` clean of tracked edits, and `pnpm --filter <pkg> lint && pnpm --filter <pkg> typecheck`, then `node factory/scripts/run-tests.mjs <package>` for the tests), update `docs/specs/` + `README.md` if required, and send the builder's fixed final report (at most 15 lines: branch and commit, files changed, quoted test summary lines, decisions taken, open questions). The coordinator relays only what the owner needs from it, never the whole report.
     4. **Review & Open PRs (Coordinator + `reviewer`):** Coordinator runs `node factory/scripts/check-branch.mjs <worktree-path> <branch>` to fetch into `refs/heads/pr/<N>-<slug>` and verify `origin/main..<ref>` (fetched first; `--base main` for the local branch) has commits before spawning `reviewer` (`Model: "inherit"`) -> fix any `BLOCK`s via `send_message` to that track's builder -> Coordinator sets `status:in-review`, pushes, opens 1 PR per issue via `node factory/scripts/open-pr.mjs --title ... --body-file -` (`Closes #N`, full PR template), comments PR URL on `#N`. Never merge.
     5. **CI loop (until green):** wait on each PR with `gh pr checks <num> --watch`.
        - Red: send the failing log (`gh run view <run-id> --log-failed`) to that track's builder, re-run `check-branch.mjs` on the fix, push, and wait again. Repeat until every check on every PR of the stage passes. Never weaken a test or check to get there (`AGENTS.md` §3).
        - "No checks reported" is not green: wait and retry; if none appear, check `gh pr view <num> --json mergeable`, because a PR that conflicts with `main` gets no CI run. The builder then merges `origin/main` into the branch.
        - The same failure after 3 fixes: stop retrying that PR and report it as red, with its cause, at the stop in step 6.
     6. **Stop for the owner:** report the stage's PR URLs with their CI result and the next stage's issues, then **end the turn and wait for the owner to say `continue`**. Set no `schedule`, and never poll for merges. On `continue`, check the PR states once (`gh pr view <num> --json state`), pull `main`, and start the next stage with every issue whose blockers and previous issue on its track are in `main`. Name any issue held back and the PR it waits for; it moves to the following stage.
   - **Post-batch retro (after the final stage's CI is green):**
     - Run a **token usage & waste analysis** across the coordinator and subagent transcripts (`transcript.jsonl`, `invoke_subagent` / `send_message` turns, tool retries, redundant file reads, and CI-fix rounds).
     - Output a **short report** covering: (a) top sources of wasted tokens/turns, and (b) concrete **factory update suggestions** (`factory/scripts/`, `.agents/skills/`, `AGENTS.md`, or hooks/CI) to feed into `/retro` (never edit factory files inside feature PRs per `AGENTS.md` §5).
   - A closing line naming the exact Stage 1 issues to start immediately.

## 5. `--max`: every open issue, up to 12 tracks, no stops

`--max` lifts the **batching** limits only: the 4–6 worker cap, the 7-issue and 7-stage caps, the startable-only and wave-order filters, and the stop after each stage. `AGENTS.md` §3 (never merge, no force-push, privacy, destructive commands), one issue = one PR, review, and green CI all still apply (only `--speed-run` lifts "never merge", and only for what FAC-012 allows, §6).

**Scope (replaces the §1 filter).** Take every open issue that matches the remaining arguments, including `status:triage` and locked ones; fetch them all with `blockedBy` via `gh api graphql --paginate`. Leave out `type:epic`, issues with an open PR, and `owner:action` issues, plus anything that depends on an `owner:action` issue. List what you left out and why under the table.

**Tracks (replaces §2).** Build up to **12** tracks by **file ownership**:
- Predict each issue's files from its ticket, its spec and `docs/architecture.md`. Each path belongs to exactly one track, and issues that touch the same path go on the same track. Split by module: `packages/rules`, each `apps/server/src/modules/<module>`, each `apps/web/src/features/<module>`, infra, docs.
- Use fewer than 12 when the files do not split further. Never split a module across tracks just to reach 12.
- One track owns `apps/server/src/db/schema.ts`, `apps/server/src/modules/*/schema.ts` and `apps/server/migrations/`. Every issue that needs a migration goes there.
- **Shared files** that no single track can own (`package.json`/`pnpm-lock.yaml`, `apps/server/src/app.ts`, `apps/web/src/routeTree.gen.ts`, `packages/rules/src/index.ts`, `README.md`, `docs/guide/`, a shared `docs/specs/*.md` or `locales/sk` file) have **one holder at a time**. The coordinator keeps the list. A track asks for all the shared files an issue needs at once, before starting it, and waits if any is taken (so two tracks never wait on each other). It first merges the last green branch that changed them, and releases them when its PR is green or parked.
- Order each track so that blockers come first. A blocker may sit on another track (`*(after #119, track-c)*`). Check that the whole plan has no cycle, counting both `blockedBy` and the order within each track.

**Loop (replaces the §4 stage table and Stage Loop).** Show a **Track table** (one row per track: owned paths, then `#N1 -> #N2 -> ...` in full). The prompt must state that the owner ran `--max`, that this lifts the `AGENTS.md` §2 batching cap for this run, and the limits that still apply. It must also contain the ownership map, the shared-file rule, the builder setup from §3, the retro, a closing line naming each track's first issue, and this loop. Tracks run it independently, with no shared stages:
1. **Start** the track's next issue once the previous PR on the track and all of the issue's blockers are green or merged. Otherwise the track idles until they are.
2. **Branch** `<type>/<N>-<slug>` from the track's previous branch (the first issue branches from `origin/main`), then `git fetch origin` and merge `origin/<branch>` of each blocker on another track that is not in it yet. Record `git rev-parse HEAD` as the issue's **start SHA**.
3. **Build, review, open the PR** as in §4 steps 2–4, with the start SHA in place of `main`: `git diff --stat <start-sha>...HEAD`, `check-branch.mjs ... --base <start-sha>`, and the reviewer reads only `<start-sha>..<ref>`. The diff may touch only paths the track owns or shared files it holds. Open every PR with `--base main`, because the PR pipeline (`pr.yml`) runs only for PRs into `main`. Under *Approach*, name the PRs that must merge first and link the compare view `<start-sha>...<branch>`, since the PR's own diff includes those PRs.
4. **CI loop** as in §4 step 5. When green, go straight to the next issue: no stop, no `continue`, no merge check.
5. **Park** an issue instead of stopping the run when it is red after 3 fixes, or needs an owner answer (`AGENTS.md` §1 "Ask only when"). Park everything that depends on it too. The track continues from its last green branch.

**Finish** when every issue is green or parked. Report the PRs in merge order across all tracks, the parked issues with one numbered list of questions, then run the retro and end the turn. On a later `continue`:
- Check the PR states once and take up parked issues the owner has answered.
- Squash merges leave the later branches holding the unsquashed commits. For each open PR whose prerequisites are all merged, its builder, in the branch's worktree and with the branch checked out, runs once per merged base, in the order they were merged: `node factory/scripts/merge-squashed-base.mjs <S> <M>`, where `S` is that PR's `headRefOid` and `M` its `mergeCommit.oid` (`gh pr view <num> --json headRefOid,mergeCommit`). The script stops unless the worktree is clean, `S` is in the branch and `M` is exactly `S` merged into `M^`, then merges `M^` and records `M` with the ours strategy (#760). Then it runs `git merge origin/main` (a normal merge and push, never a rebase or force-push). A conflict the script or that merge stops on is a real one: the builder resolves it so that the branch's own change and everything in `main` both survive, then takes the branch back to green.
- Report which PRs are ready to merge and end the turn.

## 6. `--speed-run`: merge what FAC-012 allows, without stopping

By typing `--speed-run` the owner authorises the coordinator to merge this run's PRs without asking, **within FAC-012** (`docs/specs/factory.md`). The prompt must say so in those words, because `AGENTS.md` §3 otherwise forbids it, and must carry the gate, the merge steps and the loop changes below. If this section and FAC-012 differ, FAC-012 wins.

Lifted: "never merge", for PRs that this run opened and that pass the gate, and the stop for `continue` (§4 step 6). Everything else in `AGENTS.md` still applies. An issue that needs an owner answer (§1 "Ask only when") is **parked** with everything that depends on it, and the run carries on with the rest.

**Gate.** A PR may be merged only when all of these hold. Otherwise it is **held**: left open, reviewed and green, for the owner to merge.
- It is not a draft (the owner holds a PR back by making it one), and it is not a change to the specs only.
- Every requirement it cites is `accepted` on `main` with no **Open:** line.
- The `reviewer` approved its exact head commit. Any later commit, including a CI fix or a merge of `main`, needs a new verdict.
- Every check on that commit is green.
- It changes no **gated area**. Check the paths with `gh pr diff <num> --name-only`, and have the reviewer state in its verdict whether the change touches one:
  - schema or migrations (`apps/server/src/db/schema.ts`, `apps/server/src/modules/*/schema.ts`, `apps/server/migrations/`)
  - authentication or authorisation
  - a new public route
  - deploy or infrastructure (`compose/`, `Dockerfile`, `.github/workflows/`)
  - the factory's files (`AGENTS.md`, `CLAUDE.md`, `factory/`, `.agents/skills/` and the configs they generate)

  In doubt, hold it.

**Merge steps (Coordinator only, one PR at a time).** `main` has no branch protection, so GitHub will not stop a wrong merge; these steps are the only gate:
1. `gh pr view <num> --json headRefOid,isDraft,mergeable,state`: `OPEN`, not a draft, `MERGEABLE`, and `headRefOid` is the approved commit. On `UNKNOWN`, ask again. On `CONFLICTING`, the builder merges `origin/main` into the branch, and the PR goes back through review and the CI loop.
2. `gh pr checks <num>` exits 0, with `ci`, all three `playwright-webkit (N/3)` shards, `factory` and `pr-body` passed. Pending, missing, cancelled or skipped is not green for any of them.
3. Comment on the PR: the commit, the checks and the reviewer's verdict that the merge relies on, so the owner can find and revert it.
4. `gh pr merge <num> --squash --match-head-commit <headRefOid>`. Never use `--admin` or `--auto`.
5. Confirm the state is `MERGED`, then pull `main`.

**Effect on the loops:**
- **Without `--max`:** replace §4 step 6. Merge or hold each PR of the stage once it is green, then start the next stage at once. An issue that depends on a held PR, or changes the same files, is not started; list it in the report.
- **With `--max`:** an issue starts when the previous PR on its track and all of its blockers are merged, or held and green.
  - If those are all merged, it branches from a fresh `origin/main`, which is also its start SHA.
  - If it depends on a held PR, or changes the same files, it stacks on that branch as in §5 step 2. Its own PR then contains the held commits, so **it is held too**, whatever it changes itself.
  - Any other issue on the track branches from `origin/main` and can still be merged.
  - Shared files are released when the PR is merged, held or parked. While a held branch has changed one, the next issue that needs that file stacks on it.
- **Red after 3 fixes:** park the PR unmerged, with everything that depends on it.
- **`main` itself broken:** CI does not run on `main`. If PRs on different tracks fail with the same error outside their own changes, stop merging, file an issue for the breakage, and have one builder fix it in its own PR (`pr-body` requires `Closes #N`). That PR passes the same gate. Then the others merge `origin/main`.

**Finish** (also replaces §5's Finish) with one report: PRs merged; PRs held, in merge order, each with the gated area or the held PR it stacks on; issues not started; and parked issues with their questions. Then run the retro and end the turn. On a later `continue`, check the PR states once, take up answered and unblocked issues, and refresh held PRs from `origin/main` as in §5's Finish. A held PR whose own change is not gated can then be reviewed again and pass the gate.
