# Spec: factory

- **Module:** the software factory: its tool-neutral source in `factory/` and `.agents/skills/`, `AGENTS.md`, `CLAUDE.md`, and the tool configs generated from them (`.claude/`, `.opencode/`, `opencode.json`, the rest of `.agents/`) · **Prefix:** FAC · **Epic:** #38
- **Intent:** `AGENTS.md` · **ADRs:** 0001, 0002, 0003, 0004, 0012, 0013, 0014, 0015, 0017, 0018, 0020, 0021, 0022, 0023, 0024, 0025

## Purpose
This app is built by a software factory of AI agents working under one human owner. This
file describes the whole factory: how a change travels from an idea to documented, merged code,
which agent does each step, and the hooks and rules that keep them in line. The requirements at the
end are the factory's promises, at the level you would show a customer.

## How a change travels

```
 Owner decides ─▶ 1 Spec ─▶ 2 Issue ─▶ 3 Build ─────────────────▶ 4 Review ─▶ 5 PR ─▶ Owner merges
                  builder    orchestrator  builder: code, tests, docs   reviewer    orchestrator
                                           designer: an open look                       │
                     6 Retro after each roadmap wave: builder ◀─────────────────────────┘
                       (lessons, spec drift, docs drift, delivered work re-checked against specs)
```

1. **Spec.** The owner's decision becomes numbered requirements in `docs/specs/<module>.md`, in a
   spec PR. The owner's merge approves it.
2. **Issue.** A work item that cites the requirement IDs it implements and sets the scope.
3. **Build.** `builder` delivers code, tests and docs together, `designer` a page whose look is open, against the cited requirements only. At least one test per acceptance item, named with the requirement ID. The README and the guide
   are updated in the same PR, the roadmap after the merge. A gap goes back to step 1.
4. **Review against the spec.** Every cited requirement delivered and tested, nothing built that no requirement asks for, security and privacy rules kept. A page with an open look is also used by a reader and a stranger, finished by a new `designer` and checked for its repairs; the owner judges the look (ADR 0025).
5. **PR.** Opened with a Lessons section. Nobody but the owner merges, unless they said so for a run (FAC-012).
6. **Retro.** When a roadmap wave closes, the factory re-checks the delivered work against the specs, collects the lessons, and fixes itself with the owner's approval.

## Two lanes, one rulebook

| Lane | When | How it reads the rules |
|---|---|---|
| Agent sessions | the owner works on the laptop, one session per issue, in any coding tool (Claude Code, OpenCode, Antigravity, …) | `AGENTS.md` and `factory/`, through the tool's generated config (ADR 0013) |
| `/build-feature`, `/batch-issues` | one issue, or a queue in tracks and sequences, end to end | `factory/agents/orchestrator.md` |

The factory was carried over from another project of the owner's on 2026-12-14 and retargeted to
this stack. Its hooks and agents work from day one; the CI checks its requirements promise (FAC-002,
FAC-005, FAC-008, FAC-014, FAC-016) arrive with the scaffold and later issues.

## Agents (`factory/agents/`)

| Agent | Step | Writes | Limits |
|---|---|---|---|
| `orchestrator` | 2, 5 | GitHub: issues, labels, pull requests | the only one that writes there; no code; files nothing without the owner's go-ahead; never merges: its `no-merge` guard refuses it, also in a run the owner allowed to merge (FAC-012) |
| `builder` | 1, 3, 6 | app, tests, docs, specs in a PR of their own, the factory for an approved lesson | GitHub read-only; `design/` read-only; runs the gate before it reports; never pushes |
| `designer` | 3 | the web app's source and public files, for issues whose look is open (ADR 0017) | one role for each spawn: makes the page, by its kind, or finishes one another `designer` made; GitHub read-only; `design/` read-only; never pushes |
| `reviewer` | 4 | nothing | read-only shell, the build, and the factory's own checks and pictures; one role for each spawn: code review (blocks on spec mismatch, stale docs or a broken rule), reader or stranger; no score for a look; it alone says whether a fault may stay (ADRs 0022, 0025) |

## Skills (`.agents/skills/`)

| Skill | What it does |
|---|---|
| `/ticket` | drafts an issue from a one-line idea and files it after confirmation |
| `/build-feature` | runs one issue end to end: `builder` or `designer`, then `reviewer`, then the PR |
| `/batch-issues` | organizes live startable issues into conflict-free parallel tracks and outputs a staged `/goal` prompt |
| `/retro` | runs step 6 for one roadmap wave: collect, file, fix |
| `feature-breakdown` | turns a feature into an epic and its tasks: the owner's questions, a spec PR, then the tasks citing requirement IDs, blocked-by links and the roadmap |
| `implement` | implementation and QA checklist for tournament app features and fixes (code, tests, pre-report verification gate) |
| `/git-commit`, `/git-pr-summary` | write the commit message and the PR body |
| `adr` | writes an Architecture Decision Record |
| `github-issues` | issue, label and status conventions |
| `graphify` | answers questions about the repository from the code graph in `graphify-out/` (FAC-017) |
| `modern-web-guidance` | Google Chrome's guides to modern web UI, looked up with a pinned command before UI work; decides behaviour, never the look (`factory/rules/ui-practices.md`) |
| `pii-sanitizer` | privacy rules and the redaction helper |
| `ui-design` | how `designer` works on a page whose look is open: the message in text first, one interactive moment, three rendered directions, a motion script, one 60/30/10 palette, a word budget; what holds only for a story, an app, an upgrade, a real event or something near realistic stands in files of their own (ADRs 0017, 0020, 0021, 0023) |
| `ui-finish` | the last walk through a page with an open look, by a `designer` that did not make it: every size, state, join and order, and what the reader and the stranger said (ADR 0025) |
| `page-reader` | the role of `reviewer` as one of the people a page is for: sees only the running page and says what it understood |
| `page-stranger` | the role of `reviewer` as a stranger: uses the whole page in every order and size and lists its faults; no code, no notes, no scores |
| `review-change` | the role of `reviewer` as code reviewer: the checklist, and the one check that repairs worked |
| `spec` | writes and changes the specs from what the owner decided (ADR 0002) |
| `blender` | how to make near-photorealistic 3D objects for a page, moved live in the browser, and stills of them: light, lens, surfaces, baked light, look tests first; no films |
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
| `bash-guard` | per-agent shell modes: GitHub read-only, fully read-only with the build and the factory's own checks, or everything but merging, approving, closing, deleting and pushing to main; a `gh` write is refused even inside a loop, `if`, brackets, `$(...)`, backticks, after an assignment or after `command` |
| `design-guard` | stops `builder` and `designer` from writing under `design/`, the owner's v0 designs (ADR 0012) |
| `verify-on-stop` | runs typecheck and tests when a session or agent stops with uncommitted changes in `apps/` or `packages/`, once per changed state (the same state is not checked again); a missing or unreachable database is reported as not verified and does not send the agent back |
| `graph-hint` | blocks nothing: before the first search of a session or subagent, advises asking the code graph; silent when `graphify` or `graphify-out/` is missing (FAC-017). Claude Code only; the other tools have the line in `AGENTS.md` |
| `design-tools-hint` | blocks nothing: when a session starts `designer`, says once what the environment lacks for design work (sites that are not allowed, Safari's engine) and how to ask the person for it; silent when all is there. Claude Code only; elsewhere `designer` runs `factory/scripts/design-tools.mjs` first and reports it |
| `sync.mjs --check` | fails CI when a generated tool config (`.claude/`, `.opencode/`, `opencode.json`, `.agents/` except skills) no longer matches its source (ADR 0013) |
| `scripts/check-factory-drift.mjs` | fails CI when a factory file names another project or stack, describes another product, or cites a missing file, folder, ADR or `AGENTS.md` section (FAC-014) |
| `rules/server.md`, `web.md`, `findable.md`, `ui-practices.md`, `rules-package.md`, `migrations.md`, `tests.md`, and `story.md`, `app.md`, `upgrade.md`, `pictures.md`, `real-event.md` | path-scoped instructions loaded when those files are touched; the last five (`load: named`) are never loaded by themselves, only read by the agents that are told to: `designer`, `builder`, `reviewer`; `findable.md` is the requirement for search engines and AI agents; `upgrade.md` says that a new version of an existing page or app loses and invents nothing; `story.md` and `app.md` say what holds for one kind of work, so that a designer reads only its own; `pictures.md` says when a picture is real, rendered or generated, and how a logo is used; `real-event.md` says how a page tells of an event in which people were hurt; `web.md` also carries the v0 porting rules (ADR 0012); `ui-practices.md` holds the rules from Google's Modern Web Guidance that every screen needs, and never changes the look |

## Scripts (`factory/scripts/`)

| Script / check | Step (FAC-013) | What it does |
|---|---|---|
| `factory/scripts/next-issues.mjs` | before item 1 (pick the next issue) | Lists the open, unblocked issues in pick order from their labels, with `gh api` REST only (#1071): `priority:high`, `medium`, `low`; within one, features, bugs and `area:web` before chores and docs, `factory:lesson` last; then the earlier wave, then the lower number. Leaves out epics, `owner:action`, `status:blocked`/`in-progress`/`in-review`, lessons without `status:ready`, Stripe (#449, #450), Wave 7, issues with an open PR and issues with an open `Depends on:` or blocked-by issue |
| `factory/scripts/gather-ticket.mjs` | item 1 (gather a ticket) | Fetches a GitHub issue from `origin`, extracts cited requirement IDs, loads their full sections from `docs/specs/`, and flags any missing, not `accepted`, or with an **Open:** line |
| `factory/scripts/check-pr-body.mjs` (the `pr-body` job of `.github/workflows/pipeline.yml`) | item 2 (PR-body check) | Fails a PR whose body lacks a non-empty `## Lessons` section, a `Closes #N` line (except `chore/roadmap-refresh` under FAC-012 item 6, and `Refs #N` for the branch's own issue on a `docs/<N>-…` branch), or a test line in `## Tests` for every requirement ID its linked issue cites |
| `factory/scripts/refresh-roadmap.mjs` (`.github/workflows/roadmap-refresh.yml`) | FAC-015 (roadmap refresh) | Generates and checks the roadmap status view between `<!-- roadmap-status:start -->` and `<!-- roadmap-status:end -->` in `docs/roadmap.md` from live GitHub Issues and spec **Open:** lines |
| `factory/scripts/graph.mjs` (`.github/workflows/graph-refresh.yml` and the `factory` job of `.github/workflows/pipeline.yml`) | FAC-017 (code graph) | `install` installs the pinned Graphify with `uv`; `build` builds `graphify-out/` from scratch from the tracked files, without a language model, and removes the date and build path, so the same commit gives the same bytes; `check-pr` fails a pull request that changes `graphify-out/`; `session-start` is Claude Code's `SessionStart` hook, which in a cloud session without the pinned version installs it in the background (`session-install`) |
| `factory/scripts/run-tests.mjs` (the `factory` job of `.github/workflows/pipeline.yml`) | #772 (test record) | Runs one package's Vitest suite (`server`, `web`, `rules`) on a clean worktree and writes a record for its HEAD commit into the worktree's git folder. Repeats only the test files named after the known Windows worker crash (exit code 3221226505) when the run had no other failure; any other failure is `failed`, and a crashed file that crashes again alone is `not-proven`. Restores `apps/web/src/routeTree.gen.ts` when its only change is line endings or end-of-line whitespace (before the clean check and after each run), and, saying so in one line each, links a linked worktree's missing `node_modules` folders to the main checkout's and a package's missing `node_modules/vitest` to the root's real Vitest (#946). In a linked worktree it tests against `tournaments_<worktree folder>` on the server `DATABASE_URL` names, created when missing; a failed record with no failed test names the file that failed to run or never reported (from Vitest's JSON report) and the crash class, in the record and on the last output line (#948) |
| `factory/scripts/check-findable.mjs` | SEO and AI readiness (`factory/rules/findable.md`) | Scores each page of a built site from its HTML as served: title, description, headings, canonical link, sitemap, social preview, alt text; structured data, plain summary, text without a script, `llms.txt`, crawler access. Fails for a page named with `--page` that misses anything. `builder` or `designer` runs it for the pages an issue changes; CI runs only its tests, because older pages don't meet it yet |
| `factory/scripts/check-upgrade.mjs` | an upgrade against the version it replaces (`factory/rules/upgrade.md`) | `read` opens a built version in a browser, presses everything and lists its numbers, names, quotes, links, films, pictures, addresses, controls and fields; `compare` fails unless each is in the new version or answered for in a ledger (changed, already told by something else, without information, or dropped with the owner's approval), nothing is shown twice, and each number, name and quote in the new version has a source. `builder` or `designer` runs it for an upgrade; CI runs only its tests |
| `factory/scripts/make-image.mjs` | generated pictures (`factory/rules/pictures.md`) | Calls Google's image models (Gemini API) with a prompt and up to 14 pictures to start from, refuses contact details in a prompt, writes the picture and a record of how it was made. The key is a network secret or `GEMINI_API_KEY`; never in the repository, and nothing in the built site calls it |
| `factory/scripts/blender.mjs` and `factory/blender/kit.py` | realistic objects (`blender` skill) | `setup` installs Blender as a Python module outside the repository, `run` runs a scene script, `size` says what a model costs the visitor and fails above 3 MB; the kit has light, camera, materials and bodies, computes light into pictures (`bake`), keys movements (`clip`) and writes models and stills. It makes no films |
| `factory/scripts/check-craft.mjs` | finishing faults (`ui-design` step 8) | Walks a built page at five sizes, in every state it is told to click to, and finds text or controls that are covered, cut off, over the edge or on top of each other, tiny lettering in drawings, empty screens, targets to press that lie outside the screen, also after each step, a stage that shows the same picture for more than a screen of scrolling (at 390 and 1280 px), and typed text that a link names and loses. A state that one of several pages doesn't have is skipped there and named. What only passes by while scrolling is no fault. Needs Playwright; CI runs only its tests without a browser |
| `factory/scripts/check-return.mjs` | arriving in the middle (`ui-design` step 8) | At four places of a built page, compares the texts that can be read after scrolling there with those after a reload, after Back and after a scroll in the first moments; presses every link and button that moves the scroll and compares text and picture with arriving there by hand; films the first five seconds and finds a picture that vanishes and comes back; presses each control where it is met and finds what jumps away from under the finger, and, as advice, a Next that is too fast to watch; opens the page as two phones do, again and again, from the cache and with slow pictures while the window changes its size, and compares it with a quiet load; reports every error. What a page with a clock changes by itself isn't called missing. Needs Playwright; CI runs only its tests without a browser |
| `factory/scripts/between.mjs` | the way between states (`ui-design` step F, `ui-finish`) | Films what happens after the last press of every state, at two sizes, and puts the films below each other, a row for each press, with only the pictures in which something had changed; names the presses after which nothing moved. It judges nothing. Needs Playwright; CI runs only its tests without a browser |
| `factory/scripts/check-access.mjs` | accessibility (`ui-finish`) | axe-core for WCAG 2.0 to 2.2 A and AA at two sizes, with and without movement, light and dark, in every state it is told to click to (skipped and named where one of several pages doesn't have it); a walk with Tab and back, with Enter, Space and Escape; 200 % zoom and wide text spacing; and what a screen reader is given, as a text to read. It says at its top what only people can judge. Needs Playwright and axe-core; CI runs only its tests without a browser |
| `factory/scripts/check-media.mjs` | pictures and films (`factory/rules/pictures.md`) | Weight on opening and after a full scroll, pictures that are enlarged until soft, missing alt text, films that start with sound, requests to other sites. Needs Playwright; CI runs only its tests without a browser |
| `factory/scripts/sentences.mjs` and `sentences-task.md` | sentences that are false in one state (`ui-design` step 6) | Writes down every sentence that can be read or is told to a screen reader, after each press and in each order, with a picture, and what still stands after a press. With `--facts` the folder is ready for a new agent that never sees the page and looks for what is false there. It judges nothing itself. Needs Playwright; CI runs only its tests without a browser |
| `factory/scripts/built-site.mjs` | shared by those above that open a page | Finds Playwright and serves a built folder |
| `factory/scripts/shoot.mjs` | seeing the page (ADR 0017) | Serves a built site and takes screenshots per size and theme, filmstrips of a scripted scroll or interaction, and measurements: the share of each colour, sideways overflow, visible words, text contrast, smallest text, tap areas under 44 px, script errors and outside requests; `--safari` takes pictures only, in Safari's engine and at the height an iPhone leaves free. Needs Playwright on the machine; CI runs only the tests of its argument and path handling |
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
  3. A page with an open look is also used, before the owner sees it, by a reviewer as one of the people it is for and by another that looks for faults, then finished by a designer that did not make it, and its
     repairs are checked once. No score or verdict is given for its look: the owner judges it.
- **History:** 2027-01-02: item 3 added with software factory 2.2.0 (ADR 0025, #1737).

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
     edit the roadmap: a docs PR updates the roadmap prose after the merge, in one PR per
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
  project's secrets (`.env` on each VM, ADR 0026). 2026-12-14: the factory made tool-neutral (ADR 0013): paths moved from `.claude/` to `factory/`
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
  (ADR 0026). 2026-12-15: staging/production stack documentation, Cloudflare Tunnel, deploy and rollback fully detailed in `docs/development.md` by #203.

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
  9. Item 6 also holds for the graph refresh workflow (FAC-017), when its diff changes only the
     generated files in `graphify-out/`.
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
     (command-center, džingel), describes another stack (D1, R2, Wrangler, Svelte, workerd), the rules of
     another product (habits, meals, recipes), or cites a repository file, folder, ADR or `AGENTS.md` section
     that does not exist. The names stand in `staleNames` of `factory/project.json`.
  2. A CI check fails on any of these and names the file and the stale text.
- **History:** 2026-12-14: the list of stale names retargeted to what the source factory carried.
  2026-12-14: the factory made tool-neutral (ADR 0013): paths moved from `.claude/` to `factory/`
  (skills to `.agents/skills/`). 2027-01-02: the names moved from the script to `factory/project.json`; Cloudflare Workers
  and Astro are no longer on the list, because the check has no way to allow a later target and `designer` names Astro
  for pages made from nothing (#1737).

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
  4. Everything else is written by `builder` under FAC-005: the README's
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

### FAC-017 Agents find their way with a code graph that CI keeps current
- **Status:** implemented
- **Delivered by:** `factory/scripts/graph.mjs`, `.github/workflows/graph-refresh.yml` (items 1, 2, 5), `.graphifyignore` (item 1), `.agents/skills/graphify/` and `AGENTS.md` (item 3), `factory/guards/graph-hint.mjs` (item 4), the `factory` job of `.github/workflows/pipeline.yml` (item 6), `factory/scripts/graph.mjs` and the `SessionStart` hook `factory/sync.mjs` writes (item 7)
- **Acceptance:**
  1. `graphify-out/` is committed: `graph.json`, `graph.html` and `GRAPH_REPORT.md`, a map of the repository's
     files, symbols and headings made by Graphify. It covers only tracked files, never a git-ignored file,
     a `.env` file or a key; `.graphifyignore` lists what else is left out.
  2. The graph is built from the files alone, with no language model and no API key, by one pinned version of
     Graphify and of everything it depends on. The same commit gives the same graph, byte for byte.
  3. A `graphify` skill says how to ask the graph, and `AGENTS.md` tells every agent to read the report or
     ask the graph before a broad search.
  4. A guard gives the same advice before an agent's first search (a search command, or a tool that
     searches or reads files). It never blocks a call, and is silent when Graphify is not installed or
     there is no graph.
  5. After a push to `main`, CI rebuilds the graph and commits it directly to `main` when it
     changed. The commit touches only `graphify-out/` and starts no further run, and the job that
     runs Graphify cannot write to the repository.
  6. A pull request that changes `graphify-out/` fails CI.
  7. A cloud session installs the pinned Graphify by itself: a session-start hook from the factory (Claude
     Code's `SessionStart`, generated by the factory's sync) runs only in a cloud session
     (`CLAUDE_CODE_REMOTE=true`), only when `graphify` at the pinned version is missing, installs it with `uv`
     (`pip` when `uv` is missing) and never fails or blocks the session start. A local session is left alone
     (its developer installs it once).
- **Default:** the guard speaks once per session and once per subagent, not before every search.
- **History:** 2026-12-30: new, owner's request (#1729): "implement graphify into the repo"; the skill with the
  pre-search hook and committing the whole graph are the owner's answers; item 2 (code-only graph), item 4 (advisory
  hook) and item 5 (CI commits to `main`, as FAC-015 does) settled by default. The same goes into the software-factory
  template. 2026-12-30: renumbered from FAC-016, which the secrets rule already had (#1729).
  2026-12-30: delivered by #1729.
  2026-12-30: owner's request (#1734): item 7, the cloud session installs Graphify from the repository; status back to accepted until its build.
  2026-12-30: delivered by #1734.
  2027-01-02: taken over from software factory 2.2.0 in place of this repository's own build of the same requirement: `graph.mjs`,
  `graph-refresh.yml` and `graph-hint` replace `code-graph.mjs`, `code-graph.yml` and `graphify-hint`; ADR 0004 replaces ADR 0018 (#1737).

FAC-010 and FAC-011 were retired in the source factory before this repository existed; their
IDs are not reused.
