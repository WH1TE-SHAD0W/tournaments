---
name: batch-issues
description: "Inspect live startable GitHub issues, organize them into conflict-free parallel tracks (up to 4–6 per stage, max 7 sequential issues per track), and output a ready-to-paste /goal prompt using persistent builder subagents on Model flash."
argument-hint: "[optional: wave, max stages, or explicit issue list]"
disable-model-invocation: true
---

# /batch-issues — generate a staged multi-track `/goal` prompt (`Model: "flash"`)

Input: `$ARGUMENTS`

When the user invokes `/batch-issues`, **do not implement any code**. Instead, inspect live startable issues and output a **ready-to-paste `/goal` prompt** they can drop into a new session.

> **Why `invoke_subagent` instead of `/teamwork` (`swarm`):** `swarm` only exposes the `neon`/`hydrogen`/`carbon`/`claude` catalog and has no `flash` tier. `invoke_subagent` supports `Model: "flash"` (and `"flash_lite"`) directly on `builder` while still giving each track an isolated `Workspace: "share"` and persistent `conversationId` via `send_message`.

## 1. Inspect live startable issues

Run:
```bash
node factory/scripts/refresh-roadmap.mjs
```
(If `$ARGUMENTS` names specific issues or a wave filter, filter to those; otherwise include Wave 1 startable issues first, then Wave 2+ startable issues.)

Also check `gh pr list --state open --json number,title,headRefName` so you don't schedule issues that already have an open PR.

When chaining follow-up issues across stages (or when startable issues in the requested wave(s) are sparse), also query `blockedBy` for open issues in those milestones via `gh api graphql` so you can schedule locked issues into later stages once their prerequisites are scheduled in earlier stages.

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
- **Between stages:** **Never kill track builders** between stages (`manage_subagents`). An idle subagent costs 0 tokens; wake each track's existing `builder` for Stage 2+ via `send_message(Recipient: <conversationId>, Message: ...)` so it keeps its codebase context. Only kill builders when all stages are complete.
- **Reviewer:** `invoke_subagent(TypeName: "reviewer", Model: "inherit", Workspace: "inherit", Role: "Stage Reviewer")` (or `"flash"` if the user requests ultra-low cost).

## 4. Output the Stage Table + Ready-to-Paste Prompt

Present:
1. A concise **Stage × Track table** showing each issue number + short title (max 7 stages).
2. A single fenced **`text` code block** starting with `/goal` (no `/teamwork`) that the user can copy directly into a new session, containing:
   - The exact tracks (`track-a`, `track-b`, ... with `#N1 -> #N2 -> ...`, max 7 per track).
   - **Persistent `builder` subagents on `Model: "flash"`:**
     - Spawn 1 `builder` per track when its **first active stage** begins (usually Stage 1; Stage 2+ for tracks unlocked by Stage 1) via `invoke_subagent` with `Model: "flash"` and `Workspace: "share"`, and save each `conversationId`.
     - Subsequent stages on that track: reuse the exact same `conversationId` via `send_message`. Never kill builders between stages.
   - The 5-step Stage Loop:
     1. **Sync `main`:** Coordinator pulls `main`; each track builder runs `git fetch origin && git checkout main && git pull --ff-only origin main` inside its `share` workspace before branching `<type>/<N>-<slug>`.
     2. **Pre-gather once (Coordinator):** run `node factory/scripts/gather-ticket.mjs <N>` for each issue in the current stage and pass **only** the ticket summary, exact AC IDs (`it("ID ACx: ...")`), target paths, and branch name in each builder's prompt/`send_message`.
     3. **Implement & test (Track builders):** builders load `implement` (and `pii-sanitizer`/`docs-sync` only if needed), skip `send_message` progress updates or "ready to implement" turns, run a single pre-report verification command (`git diff --stat main...HEAD` non-empty, `git status --short` clean of tracked edits, and `pnpm --filter <pkg> lint && pnpm --filter <pkg> typecheck && pnpm --filter <pkg> test`), update `docs/specs/` + `README.md` if required, and report their `pwd` (worktree path) + branch name.
     4. **Review & Open PRs (Coordinator + `reviewer`):** Coordinator runs `node factory/scripts/check-branch.mjs <worktree-path> <branch>` to fetch into `refs/heads/pr/<N>-<slug>` and verify `main..<ref>` has commits before spawning `reviewer` (`Model: "inherit"`) -> fix any `BLOCK`s via `send_message` to that track's builder -> Coordinator sets `status:in-review`, pushes, opens 1 PR per issue via `node factory/scripts/open-pr.mjs --title ... --body-file -` (`Closes #N`, full PR template), watches `gh pr checks`, comments PR URL on `#N`. Never merge.
     5. **Wait Gate (0-token sleep):** report the stage PR URLs, set a 5- or 10-minute `schedule` (`*/5` or `*/10`; or wait for the user's "merged" signal when CI is already green) checking `gh pr view <num> --json state` for the stage's PRs, and end turn to sleep; only when all stage PRs are `MERGED` (or skipped by the user), cancel the schedule, pull `main`, and wake the track builders via `send_message` for the next stage.
   - **Post-batch retro (after the final stage completes):**
     - Run a **token usage & waste analysis** across the coordinator and subagent transcripts (`transcript.jsonl`, `invoke_subagent` / `send_message` turns, tool retries, redundant file reads, and wait-gate wakeups).
     - Output a **short report** covering: (a) top sources of wasted tokens/turns, and (b) concrete **factory update suggestions** (`factory/scripts/`, `.agents/skills/`, `AGENTS.md`, or hooks/CI) to feed into `/retro` (never edit factory files inside feature PRs per `AGENTS.md` §5).
   - A closing line naming the exact Stage 1 issues to start immediately.
