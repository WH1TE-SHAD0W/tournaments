---
name: retro
description: "Run the factory learning loop (ADR 0003) after a wave of docs/roadmap.md closes: collect the Lessons sections of the merged PRs, file factory:lesson issues, the owner approves, then builder fixes each approved lesson in its own PR. Use when the user asks for a retro, when the last issue of a roadmap wave has merged, or as builder for one approved lesson."
argument-hint: "<wave number>"
disable-model-invocation: true
---

# /retro: learn from one roadmap wave

Wave: `$ARGUMENTS`. `orchestrator` runs it; `builder` collects and fixes; `reviewer` checks each fix.

1. **Check the wave.** In `docs/roadmap.md`, every issue of it is closed. If not, list the open ones and stop. The Retros table has the date of the last retro.
2. **Collect** (below), by one `builder`, which writes nothing.
3. **Show the drafts to the owner** as a numbered list. They may edit, merge or drop any. Nothing is filed without their go-ahead.
4. **File** each new lesson with the labels `factory:lesson` and `status:triage` (`github-issues` skill); for a recurrence comment on the existing issue, and reopen it if it was closed.
5. **Approve.** The owner moves the lessons to fix now to `status:ready`. Never set it yourself.
6. **Fix** (below) one `status:ready` lesson at a time, then `reviewer`, then a PR with `Closes #<lesson>`. What needs application code or tests becomes a normal issue, spec drift a spec PR, docs drift a docs PR.
7. **Record** a row in the Retros table (wave, date, lesson issues), and report. Nobody merges.

## Collect
1. List the PRs merged since that date:
   `gh pr list --repo <owner/repo> --state merged --search "merged:>=<date>" --json number,title,body,url`.
2. For each PR read the `## Lessons` section, the review comments
   (`gh pr view N --comments`) and failed CI runs (`gh pr checks N`). A PR without the section
   counts as a lesson itself ("Lessons section missing").
3. Read the open and closed `factory:lesson` issues
   (`gh issue list --label factory:lesson --state all --json number,title,state,body`).
4. Group what you found into lessons. One lesson is one root cause, not one symptom. For each:
   - a title that states the fix, e.g. `Run vitest once in the test scripts`;
   - **What happened:** where (PR, session, card) and how often, in plain words;
   - **Cost:** retries, re-asked questions, owner time;
   - **Proposed fix:** the smallest lasting change, preferring a hook, then a test, then a CI check,
     and only then rule text; name the file;
   - **Existing issue:** the matching `factory:lesson` issue if there is one. A closed one that
     happened again is a **recurrence**: its fix did not hold.
5. **Spec drift** (ADR 0002): list every requirement the wave found missing, wrong or changed
   (a gap sent back to a spec PR, a reviewer BLOCK on spec match, an implemented requirement whose
   code changed). Each becomes a draft lesson whose fix is a spec PR (`spec` skill).
6. **Delivered work re-checked against the specs** (FAC-006): for each requirement set to
   `implemented` in the wave, read its acceptance items and the code and tests that claim it;
   anything not actually met is a draft lesson.
7. **Docs drift** (FAC-005): the README capability list against the `implemented` requirements,
   the guide against what the owner can use, the quick start against the scripts, and
   `docs/roadmap.md` against GitHub's issue states and "blocked by" links
   (`gh issue list --state all`, `gh api repos/<owner/repo>/issues/<n>/dependencies/blocked_by`).
   Each difference is a draft lesson whose fix is a docs PR.
8. Write nothing to GitHub. Return the numbered drafts, each marked new, recurrence (issue #) or duplicate (issue #), and the PRs read.


## Fix one approved lesson
Only the factory's own files: `AGENTS.md`, `CLAUDE.md` (never `context.md`), `factory/`, `.agents/skills/` (then `node factory/sync.mjs`), `.github/workflows/`, `.github/ISSUE_TEMPLATE/`.
1. Read the issue and its comments. If it is not `status:ready`, stop and say so.
2. Branch `chore/<N>-<slug>` from an up-to-date `main`.
3. Make the smallest change in your files that would have prevented every occurrence listed. A fix
   that needs application code or tests is out of your scope: stop and say it needs a normal issue.
4. Prove it where you can: run the changed hook against a sample input, or the check that failed.
   Quote the output.
5. Stage only your files and commit (`chore(agents): …`, `Refs #N`). Never push.


Lessons are public: no secrets and no personal data, only the mechanism. Never weaken a hook, test or check to make a lesson go away.
