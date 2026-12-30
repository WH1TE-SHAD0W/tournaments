# Spec: factory

- **Module:** the software factory: its tool-neutral source in `factory/` and `.agents/skills/`, `AGENTS.md`, `CLAUDE.md`, and the tool configs generated from them (`.claude/`, `.opencode/`, `opencode.json`, the rest of `.agents/`) · **Prefix:** FAC · **Epic:** #38
- **Intent:** `AGENTS.md` · **ADRs:** 0001, 0002, 0003, 0012, 0013, 0014

## Purpose
This app is built by a software factory of AI agents working under one human owner. This
file describes the whole factory: how a change travels from an idea to documented, merged code,
which agent does each step, and the hooks and rules that keep them in line. The requirements at the
end are the factory's promises, at the level you would show a customer.

## How a change travels

```
 Owner decides ─▶ 1 Spec ─▶ 2 Issue ─▶ 3 Code ─▶ 4 Tests ─▶ 5 Review ─▶ 6 Docs ─▶ 7 PR ─▶ Owner merges
                  spec-     issue-     developer  tester    reviewer   documenter pr-manager
                  writer    manager                         (vs spec)             pr-reviewer
                                                                                       │
                     8 Retro after each roadmap wave: factory-steward ◀───────────────┘
                       (lessons, spec drift, docs drift, delivered work re-checked against specs)
```

1. **Spec.** The owner's decision becomes numbered requirements in `docs/specs/<module>.md`, in a
   spec PR. The owner's merge approves it.
2. **Issue.** A work item that cites the requirement IDs it implements and sets the scope.
3. **Code.** Built against the cited requirements only. A gap goes back to step 1.
4. **Tests.** At least one test per acceptance item, named with the requirement ID.
5. **Review against the spec.** Every cited requirement delivered and tested, nothing built that no
   requirement asks for, security and privacy rules kept.
6. **Docs.** The README and the guide are updated in the same PR; the roadmap after the merge.
7. **PR.** Opened with a Lessons section, verified on GitHub. Nobody but the owner merges.
8. **Retro.** When a roadmap wave closes, the factory re-checks the delivered work against the
   specs, collects the lessons, and fixes itself with the owner's approval.

## Two lanes, one rulebook

| Lane | When | How it reads the rules |
|---|---|---|
| Agent sessions | the owner works on the laptop, one session per issue, in any coding tool (Claude Code, OpenCode, Antigravity, …) | `AGENTS.md` and `factory/`, through the tool's generated config (ADR 0013) |
| `/build-feature` | one issue end to end, each step delegated to a subagent | the agents below |

The factory was carried over from another project of the owner's on 2026-12-14 and retargeted to
this stack. Its hooks and agents work from day one; the CI checks its requirements promise (FAC-002,
FAC-005, FAC-008, FAC-014, FAC-016) arrive with the scaffold and later issues.

## Agents (`factory/agents/`)

| Agent | Step | Writes | Limits |
|---|---|---|---|
| `spec-writer` | 1 | `docs/specs/` | asks the owner instead of inventing; never marks a requirement implemented |
| `issue-manager` | 2 | GitHub Issues (the only agent that does) | files nothing without the owner's go-ahead |
| `developer` | 3 | `apps/server/src/`, `apps/server/migrations/`, `apps/web/src/`, `packages/rules/src/`; the status line of delivered requirements | GitHub read-only; never pushes |
| `tester` | 4 | tests | never fixes code; synthetic data only |
| `reviewer` | 5 | nothing | read-only shell; blocks on spec mismatch, stale docs or a broken rule |
| `documenter` | 6 | `docs/` except `docs/specs/`, and the root `README.md` | read-only shell apart from committing docs |
| `pr-manager` | 7 | the PR (push + create) | runs only after the reviewer approves; never merges |
| `pr-reviewer` | 7 | one verification comment on the PR | read-only otherwise |
| `feature-builder` | 2–7 | nothing | supervisor: delegates every step, cannot edit |
| `builder` | 3–6, 8 | code, tests, specs, docs or factory fixes as loaded | GitHub read-only; `design/` read-only; runs pre-report verification gate |
| `factory-steward` | 8 | the factory files (`AGENTS.md`, `CLAUDE.md`, `factory/`, `.agents/skills/` and what they generate, `.github/workflows/`, `.github/ISSUE_TEMPLATE/`) | fixes only lessons the owner approved; never pushes or merges |

## Skills (`.agents/skills/`)

| Skill | What it does |
|---|---|
| `/ticket` | drafts an issue from a one-line idea and files it after confirmation |
| `/build-feature` | runs steps 2–7 for one issue through the agents |
| `/batch-issues` | organizes live startable issues into conflict-free parallel tracks and outputs a staged `/goal` prompt |
| `/retro` | runs step 8 for one roadmap wave |
| `feature-breakdown` | turns a feature into an epic and its tasks: the owner's questions, a spec PR, then the tasks citing requirement IDs, blocked-by links and the roadmap |
| `implement` | implementation and QA checklist for tournament app features and fixes (code, tests, pre-report verification gate) |
| `/git-commit`, `/git-pr-summary` | write the commit message and the PR body |
| `adr` | writes an Architecture Decision Record |
| `github-issues` | issue, label and status conventions |
| `pii-sanitizer` | privacy rules and the redaction helper |
| `graphify` | how to ask the code graph (`graphify-out/`) where code lives and what connects to what, and how to rebuild it locally (FAC-017) |
| `tasteofux` | a short UX intake to help the owner prepare a v0 design brief, and a review of a ported screen; never used to design a screen (ADR 0012) |

## Guards (`factory/guards/`) and rules (`factory/rules/`)

The guards are Node scripts with a tool-neutral contract (JSON on stdin; exit 2 blocks). Claude Code
and Antigravity run them as hooks; for OpenCode, `node factory/sync.mjs` turns the same limits
into permission rules, and `node factory/guards/selftest.mjs` checks that all three give the same
answers (ADR 0013).

| Guard | What it enforces |
|---|---|
| `block-dangerous-commands` | blocks destructive shell commands (deletes, force pushes, dropping data, volumes, `drizzle-kit push`) for every agent |
| `secrets-guard` | blocks printing, copying or staging a `.env` file, and putting real-looking secrets into committed config (FAC-016) |
| `commit-trailer` | refuses an agent's `git commit` whose message (`-m`, a heredoc, `-F <file>`) has no `Co-Authored-By:` line, or two different ones; the rule for which one is in the implement skill (#949). OpenCode's rules cannot see the message |
| `bash-guard` | per-agent shell modes: GitHub read-only, fully read-only, docs-only commits, branch push only, PR comments only; a `gh` write is refused even inside a loop, `if`, brackets, `$(...)`, backticks, after an assignment or after `command` |
| `tmp-write-guard` | lets `pr-manager` and `pr-reviewer` write only temp files |
| `design-guard` | stops `developer` and `tester` from writing under `design/`, the owner's v0 designs (ADR 0012) |
| `verify-on-stop` | runs typecheck and tests when a session or agent stops with uncommitted changes in `apps/` or `packages/`, once per changed state (the same state is not checked again); a missing or unreachable database is reported as not verified and does not send the agent back |
| `graphify-hint` | advice, never a block: once per session, before a search (`grep`, `find`, `cat`, `sed`, the search and read tools), it points a Claude Code agent at the code graph; silent when Graphify or `graphify-out/` is missing (FAC-017). The other tools have `AGENTS.md` for it |
| `sync.mjs --check` | fails CI when a generated tool config (`.claude/`, `.opencode/`, `opencode.json`, `.agents/` except skills) no longer matches its source (ADR 0013) |
| `scripts/check-factory-drift.mjs` | fails CI when a factory file names another project or stack, describes another product, or cites a missing file, folder, ADR or `AGENTS.md` section (FAC-014) |
| `rules/server.md`, `web.md`, `rules-package.md`, `migrations.md`, `tests.md` | path-scoped instructions loaded when those files are touched; `web.md` also carries the v0 porting rules (ADR 0012) |

## Scripts (`factory/scripts/`)

| Script / check | Step (FAC-013) | What it does |
|---|---|---|
| `factory/scripts/next-issues.mjs` | before item 1 (pick the next issue) | Lists the open, unblocked issues in pick order from their labels, with `gh api` REST only (#1071): `priority:high`, `medium`, `low`; within one, features, bugs and `area:web` before chores and docs, `factory:lesson` last; then the earlier wave, then the lower number. Leaves out epics, `owner:action`, `status:blocked`/`in-progress`/`in-review`, lessons without `status:ready`, Stripe (#449, #450), Wave 7, issues with an open PR and issues with an open `Depends on:` or blocked-by issue |
| `factory/scripts/gather-ticket.mjs` | item 1 (gather a ticket) | Fetches a GitHub issue from `origin`, extracts cited requirement IDs, loads their full sections from `docs/specs/`, and flags any missing, not `accepted`, or with an **Open:** line |
| `factory/scripts/check-pr-body.mjs` (the `pr-body` job of `.github/workflows/pipeline.yml`) | item 2 (PR-body check) | Fails a PR whose body lacks a non-empty `## Lessons` section, a `Closes #N` line (except `chore/roadmap-refresh` under FAC-012 item 6, and `Refs #N` for the branch's own issue on a `docs/<N>-…` branch), or a test line in `## Tests` for every requirement ID its linked issue cites |
| `factory/scripts/refresh-roadmap.mjs` (`.github/workflows/roadmap-refresh.yml`) | FAC-015 (roadmap refresh) | Generates and checks the roadmap status view between `<!-- roadmap-status:start -->` and `<!-- roadmap-status:end -->` in `docs/roadmap.md` from live GitHub Issues and spec **Open:** lines |
| `factory/scripts/code-graph.mjs` (`.github/workflows/code-graph.yml`; the `factory` job of `.github/workflows/pipeline.yml`) | FAC-017 (code graph) | Builds the code graph of one commit with the pinned Graphify, the same bytes every time; refuses the CI commit when anything but the graph's three files changed; fails a pull request that changes `graphify-out/` |
| `factory/scripts/run-tests.mjs` (the `factory` job of `.github/workflows/pipeline.yml`) | #772 (test record) | Runs one package's Vitest suite (`server`, `web`, `rules`) on a clean worktree and writes a record for its HEAD commit into the worktree's git folder. Repeats only the test files named after the known Windows worker crash (exit code 3221226505) when the run had no other failure; any other failure is `failed`, and a crashed file that crashes again alone is `not-proven`. Restores `apps/web/src/routeTree.gen.ts` when its only change is line endings or end-of-line whitespace (before the clean check and after each run), and, saying so in one line each, links a linked worktree's missing `node_modules` folders to the main checkout's and a package's missing `node_modules/vitest` to the root's real Vitest (#946). In a linked worktree it tests against `tournaments_<worktree folder>` on the server `DATABASE_URL` names, created when missing; a failed record with no failed test names the file that failed to run or never reported (from Vitest's JSON report) and the crash class, in the record and on the last output line (#948) |
| `factory/scripts/check-branch.mjs` (the `factory` job of `.github/workflows/pipeline.yml`, tests) | #772 (test record gate) | Before review, refuses a branch that changes `apps/` or `packages/` unless its record is a `passed` record for exactly the branch's tip commit. Compares with `origin/main`, fetched first, so a stale local `main` never adds commits the branch already has (#947); `--base <ref>` compares with another ref |
| `factory/scripts/merge-squashed-base.mjs` (the `factory` job of `.github/workflows/pipeline.yml`) | #760 (squashed bases) | On a stacked branch, after a base pull request was squash-merged: proves the squash `M` is its last commit `S` merged into `M^`, then `git merge M^` and `git merge -s ours M`. A real conflict is left for a person. It never rebases, resets or pushes |

## Requirements

### FAC-001 Every change is specified before it is built
- **Status:** accepted
- **Delivered by:** issue templates: `.github/ISSUE_TEMPLATE/` (#74); spec-first and ticket-check enforcement wait for their issues
- **Acceptance:**
  1. New or changed behaviour exists first as numbered requirements in a module spec, approved by
     the owner.
  2. Work starts only from an issue that cites approved requirements with no open questions.

### FAC-002 Every requirement is proven by a test
- **Status:** accepted
- **Delivered by:** waits for its issue
- **Acceptance:**
  1. Each delivered requirement has at least one test that names it.
  2. CI fails when a delivered requirement has no test, or a test names a requirement that doesn't
     exist or isn't delivered.

### FAC-003 Every change is reviewed against its spec before the owner sees it
- **Status:** accepted
- **Delivered by:** `.github/pull_request_template.md` (item 2, #73); item 1 waits for its issue
- **Acceptance:**
  1. A separate review agent checks each change against the requirements it cites, the security and
     privacy rules, and the docs, and blocks it when anything is missing or extra.
  2. The PR states which requirement each test proves.

### FAC-004 The owner decides and merges; agents implement
- **Status:** accepted
- **Delivered by:** waits for its issue
- **Acceptance:**
  1. Every design decision is the owner's, who sets the default and vetoes by exception. An agent
     settles a routine implementation gap at its recommended option and records it; it asks, once
     and in one batch with numbered options, only about product behaviour the spec lacks, a
     contradiction of the spec, an ADR or an earlier answer, a gated change, any unsettled database
     schema choice, or personal data. It never re-asks a question the specs, issue, ADRs or an earlier answer already settle.
  2. No agent deploys or changes infrastructure settings on its own, and an agent merges only a
     change that FAC-012 allows.

### FAC-005 The public docs always describe the app as it is today
- **Status:** accepted
- **Delivered by:** `README.md` capability list (items 1, 4 — #80); guide pages (item 2), roadmap view (item 3), and README coverage CI check (item 4) wait for their issues
- **Acceptance:**
  1. The README lists everything the app can do today, by module and requirement, and links to the
     guide, the roadmap and the specs.
  2. The guide has a quick start from a fresh clone to a running app, and a page for each module the
     owner can use.
  3. The roadmap shows every issue's state and what can start next.
  4. Each change keeps the README list and the guide current in the same PR. A feature PR does not
     edit the roadmap: the documenter agent updates the roadmap prose after the merge, in one PR per
     batch, and CI keeps the roadmap's status view current as FAC-015 says. CI catches a delivered
     requirement missing from the README.

### FAC-006 The factory learns after every phase
- **Status:** accepted
- **Delivered by:** `.github/pull_request_template.md` (item 1, #73); items 2–3 wait for their issues
- **Acceptance:**
  1. Every PR records its lessons.
  2. When a roadmap wave closes, the delivered work is re-checked against the specs, and the
     lessons, spec drift and docs drift become tracked issues.
  3. The owner approves each fix, and the factory changes itself through a normal reviewed PR,
     preferring an automatic check over more instructions.

### FAC-007 Personal data never enters the repository
- **Status:** accepted
- **Delivered by:** waits for its issue
- **Acceptance:**
  1. Specs, tests, fixtures, issues, PRs, lessons and logs use synthetic data only.

### FAC-016 Secrets files are never committed, printed or copied
- **Status:** implemented
- **Delivered by:** the guard (`factory/guards/secrets-guard.mjs`) ships with the factory; CI check in the `checks` job of `.github/workflows/pipeline.yml` (#138, #1301)
- **Acceptance:**
  1. A guard blocks every agent, in every supported tool, from printing, copying, sending or staging a `.env` file
     (any `.env*` except `.env.example`), and from writing a value that looks like a real secret
     (a Sentry DSN, a Turnstile secret, a database URL with a password) into a committed file.
  2. CI fails when a `.env` file other than `.env.example` is tracked. This also covers people, who
     run no hook.
- **History:** 2026-12-14: retargeted from the other project's local-login-bypass guard to this
  project's secrets (`.env` on each VM, ADR 0004). 2026-12-14: the factory made tool-neutral (ADR 0013): paths moved from `.claude/` to `factory/`
  (skills to `.agents/skills/`). 2026-12-15: item 2 delivered by #138.

### FAC-008 The whole factory is described in one place
- **Status:** implemented
- **Delivered by:** `factory/scripts/check-factory-docs.mjs`, the `factory` job of `.github/workflows/pipeline.yml` (#1301)
- **Acceptance:**
  1. Every agent, skill, guard and rule in `factory/` and `.agents/skills/` is described in this file, and a test fails when
     one is missing.
- **History:** 2026-12-14: the factory made tool-neutral (ADR 0013): paths moved from `.claude/` to `factory/`
  (skills to `.agents/skills/`).

### FAC-009 Running the app from its Compose files is documented
- **Status:** accepted
- **Delivered by:** `docs/guide/quick-start.md` (#150); `docs/development.md` (#203)
- **Acceptance:**
  1. `docs/guide/quick-start.md` takes a fresh clone to a running app locally (Postgres in Docker,
     migrations, seed, dev servers), and `docs/development.md` describes the staging and production
     Compose stacks, the Cloudflare Tunnel and how a deploy and a rollback are done, from the files in
     `compose/`.
- **History:** 2026-12-14: retargeted from Cloudflare infrastructure as code to Docker Compose
  (ADR 0004). 2026-12-15: staging/production stack documentation, Cloudflare Tunnel, deploy and rollback fully detailed in `docs/development.md` by #203.

### FAC-012 A change that meets its spec merges without waiting for the owner
- **Status:** accepted
- **Delivered by:** item 6: `.github/workflows/roadmap-refresh.yml` (#1198); items 1–5, 7 and 8 wait for their issues
- **Acceptance:**
  1. An implementation pull request is merged without the owner when all of these hold: it is not a
     draft; every requirement it cites is `accepted` on `main` with no **Open:** line; CI is green on its head
     commit; the reviewer's verdict on that same commit is approve; and it changes no gated area:
     schema or migrations, authentication or authorisation, a new public route, a deploy or
     infrastructure setting (`compose/`, `Dockerfile`, workflows), or the factory's own files
     (`AGENTS.md`, `CLAUDE.md`, `factory/`, `.agents/skills/` and the configs they generate), so the gate cannot rewrite
     itself.
  2. Any other pull request, including every change that is only to the specs, waits for the owner
     to merge it. The spec lines an implementation pull request writes (**Status**, **Delivered by**,
     **History** and `Default:` entries) do not hold it back, and neither does its **Decisions
     taken** list: the owner overrules a decision with a later change.
  3. The merge is a squash, and the issue closes through its `Closes #N` line.
  4. The pull request carries a comment naming the checks and the verdict the merge relied on, so
     the owner can find and revert it.
  5. A new commit after the verdict withdraws it: the pull request waits for a new verdict.
  6. Exception to the pull-request path in ADR 0001: the roadmap refresh workflow (FAC-015) may
     commit directly to `main` when its diff changes only the generated status view between the
     roadmap markers and matches the generator output. It does not open or merge a pull request.
     Any other change, including a wider roadmap diff, follows items 1 to 5.
  7. The reviewer's verdict is recorded as a check run on the head commit.
  8. The owner holds a pull request back by turning it into a draft.
- **History:** 2026-12-14: carried over from the source factory; gated areas retargeted to this stack.
  Not built: until it is, the owner merges every pull request (ADR 0001). 2026-12-14: the factory made tool-neutral (ADR 0013): paths moved from `.claude/` to `factory/`
  (skills to `.agents/skills/`). 2026-12-19: item 6 delivered by #1198.

### FAC-013 A step with a fixed answer is a script or a check, not an agent
- **Status:** implemented
- **Delivered by:** ticket gatherer: `factory/scripts/gather-ticket.mjs` (items 1, 4 — #76); PR-body check: the `pr-body` job of `.github/workflows/pipeline.yml` (`factory/scripts/check-pr-body.mjs`, item 2 — #92, #1301); status labels: `.github/workflows/issue-status.yml` (`factory/scripts/issue-status-labels.mjs`, items 3, 5 — #75)
- **Acceptance:**
  1. Gathering a ticket is one script run. It returns the issue's body and comments, the
     requirement IDs it cites, and each requirement's full text from the specs, and it flags a cited
     requirement that is not `accepted` or still has an **Open:** line. It fails when the issue
     cannot be fetched. Its output is handed to the later steps, so the issue is read once per run.
  2. A CI check fails a pull request whose body has no **Lessons** section, no `Closes #N` line, or
     no test line for a requirement ID its issue cites. A docs or spec PR whose issue stays open (an
     epic, or a feature whose code comes later) may end `Refs #N` instead, only on a `docs/<N>-…`
     branch and for that same N; it then needs no test lines.
  3. The `status:*` label of an issue follows its pull request without an agent: in review when a
     pull request that closes it is open, and cleared when it closes.
  4. This file names the script or check that does each of these steps.
  5. Agents set `status:in-progress` and `status:blocked`; the workflow sets only
     `status:in-review`, and clears the status labels when the work closes.
- **History:** 2026-12-18: item 2 accepts `Refs #N` on a `docs/<N>-…` branch, so a spec or
  roadmap PR need not close an epic or a feature still to be built (owner, #1120).

### FAC-014 The factory files describe this repository
- **Status:** implemented
- **Delivered by:** factory/scripts/check-factory-drift.mjs, the `factory` job of .github/workflows/pipeline.yml (#1301)
- **Acceptance:**
  1. No file in `factory/`, `.agents/skills/`, `CLAUDE.md` or `AGENTS.md` names another project as the one it works on
     (command-center, džingel), describes another stack (Cloudflare Workers as today's runtime, D1,
     R2, Wrangler, Astro, Svelte, workerd), the rules of another product (habits, meals, recipes), or
     cites a repository file, folder, ADR or `AGENTS.md` section that does not exist. Cloudflare
     Workers may be named as the later target (ADR 0004).
  2. A CI check fails on any of these and names the file and the stale text.
- **History:** 2026-12-14: the list of stale names retargeted to what the source factory carried.
  2026-12-14: the factory made tool-neutral (ADR 0013): paths moved from `.claude/` to `factory/`
  (skills to `.agents/skills/`).

### FAC-015 CI keeps the roadmap's status current; an agent writes the rest of the public docs
- **Status:** implemented
- **Delivered by:** write-access boundary recorded in ADR 0014 (`docs/adr/0014-roadmap-refresh-writes-status-to-main.md`); status generator and workflow: `factory/scripts/refresh-roadmap.mjs`, `.github/workflows/roadmap-refresh.yml` (#93); not-planned closures (#1196); item 6, the direct commit to `main` with its marker-only check (#1198)
- **Acceptance:**
  1. The roadmap's status view is produced by a script from the GitHub issues: each issue's state
     and labels, its "blocked by" links, whether a cited requirement still has an **Open:** line,
     the groups (done, startable, needs the owner's decision, locked) and the dependency graph. CI
     fails when the committed status view differs from the script's output.
  2. When an issue closes, the refresh loads the issues that list it under "blocked by", and any of
     them with no open blocker moves from the locked group to the startable group. An open blocker is
     a "blocked by" issue that is still open. An issue with any open blocker stays in the locked group.
  3. The status view sits between markers. A change inside the markers that the script did not make
     fails CI, and the script never changes anything outside them.
  4. Everything else is written by an agent, the `documenter` agent under FAC-005: the README's
     **What it can do** list, the roadmap's prose, its epic and wave tables, the wave notes, the
     Retros table and the guide pages. No script generates them.
  5. A change to the issues refreshes the status view without an agent editing it.
  6. The refresh workflow commits the generated status view directly to `main`; its diff changes
     only the content between the roadmap markers and matches the generator output. It creates no
     refresh branch or pull request. The workflow retains only the permissions needed to read issues
     and write repository contents.
- **Default:** an issue closed as not planned or as a duplicate is dropped work: it is in no group
  and no count, and no box in the dependency graph; it is listed on one "Not planned" line by wave.
  As a blocker it counts as closed.
- **History:** 2026-12-14: carried over from the source factory, where ADRs recorded CI's write
  access; this repository has no such ADR yet, so building it needs one. 2026-12-14: ADR 0014
  (requested by #79) proposed for owner acceptance to record the refresh branch, pull request,
  marker boundary, and minimal workflow permissions.
  2026-12-15: the owner chose the direct-to-`main` exception for this generated status view; ADR
  0014 records the updated boundary.
  2026-12-19: not-planned and duplicate closures leave the counts (settled by default, 2026-12-19; #1196).
  2026-12-19: item 6 delivered: the workflow commits to `main` instead of opening refresh pull
  requests, and also runs on pushes to `main` that change the specs, the roadmap or the generator (#1198).

### FAC-017 Agents read a committed code graph before searching broadly
- **Status:** implemented
- **Delivered by:** `factory/scripts/code-graph.mjs`, `.github/workflows/code-graph.yml`, the `factory` job of `.github/workflows/pipeline.yml`, the `graphify` skill and the `graphify-hint` guard (#1729, ADR 0018); the `SessionStart` hook in `factory/sync.mjs` running `code-graph.mjs --install` (#1734)
- **Acceptance:**
  1. The repository carries a code graph built by Graphify (Graphify-Labs/graphify, PyPI `graphifyy`): the folder
     `graphify-out/` with `graph.json`, `graph.html` and `GRAPH_REPORT.md`, committed, covering the public content of
     the repository (folders, modules, code, docs, UI). It never covers secrets or ignored files: `.env` files,
     `node_modules/`, build output, test results and anything `.gitignore` leaves out stay out (a `.graphifyignore`
     lists them).
  2. The graph that is committed is built from the code alone (Graphify's local syntax pass, no language model, no API
     key, `GRAPHIFY_BACKEND=none`), so the same commit always gives the same graph and building it costs nothing.
  3. A skill `graphify` (in `.agents/skills/`, generated into each tool's config by `node factory/sync.mjs`) tells an
     agent how to query the graph (`graphify query`, `graphify path`, reading `GRAPH_REPORT.md`) and how to rebuild it
     locally (`graphify update .`). `AGENTS.md` says to read `graphify-out/GRAPH_REPORT.md` before broad questions
     about where code lives or how modules connect.
  4. A guard in `factory/guards/`, wired as a hook before search-style tool calls (the shell's grep, find, cat, sed
     and the tools' own search and read tools), points the agent at the graph first. It only advises: it never blocks
     a call, and it does nothing when Graphify is not installed or `graphify-out/` is missing.
  5. CI keeps the graph current: after each push to `main` it rebuilds the graph and, when it differs, commits it
     directly to `main` like the roadmap's status view (FAC-015 item 6, ADR 0014): the commit changes only
     `graphify-out/`, and the workflow keeps only the permissions it needs. Pull requests do not commit the graph, so
     parallel pull requests never conflict on it.
  6. A pull request that changes `graphify-out/` by hand fails CI, like a hand edit of the roadmap's status view.
  7. A cloud session installs the pinned Graphify by itself: a session-start hook from the factory (Claude Code's
     `SessionStart`, generated by `node factory/sync.mjs`) runs only in a cloud session (`CLAUDE_CODE_REMOTE=true`),
     only when `graphify` at the pinned version is missing, installs it with uv (pip when uv is missing) and never fails
     or blocks the session start; a local session is left alone (its developer installs it once, item 3).
- **History:** 2026-12-30: new, owner's request (#1729): "implement graphify into the repo"; the skill with the
  pre-search hook and committing the whole graph are the owner's answers; item 2 (code-only graph), item 4 (advisory
  hook) and item 5 (CI commits to `main`, as FAC-015 does) settled by default. The same goes into the software-factory
  template. 2026-12-30: renumbered from FAC-016, which the secrets rule already had (#1729).
  2026-12-30: delivered by #1729.
  2026-12-30: owner's request (#1734): item 7, the cloud session installs Graphify from the repository; status back to accepted until its build.
  2026-12-30: delivered by #1734.

FAC-010 and FAC-011 were retired in the source factory before this repository existed; their
IDs are not reused.
