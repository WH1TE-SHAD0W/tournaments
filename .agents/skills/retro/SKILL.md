---
name: retro
description: "Run the factory learning loop (ADR 0003) after a roadmap wave closes: collect Lessons from merged PRs, draft factory:lesson issues, fix owner-approved (status:ready) lessons via builder, and open PRs. Use when asked for a retro or when a wave closes."
argument-hint: "<wave number>"
disable-model-invocation: true
---

# /retro: learn from one roadmap wave

Wave: `$ARGUMENTS`

## Mode 1: Collect (after a wave closes)
1. **Check the wave (main session).** Verify every issue of the wave in `docs/roadmap.md` is closed (`gh issue view N --json state`). Note the previous retro's date from the Retros table.
2. **Collect (`builder`, or main session for small waves).**
   - List merged PRs since that date: `gh pr list --repo <owner/repo> --state merged --search "merged:>=<date>" --json number,title,body,url`.
   - Inspect `## Lessons`, review comments (`gh pr view N --comments`), and failed CI (`gh pr checks N`); missing `## Lessons` is a lesson itself.
   - Compare against open/closed `factory:lesson` issues (`gh issue list --label factory:lesson --state all --json number,title,state,body`).
   - Group into root-cause lessons (title stating the fix, **What happened**, **Cost**, **Proposed fix** preferring hook → test → CI → prose, **Existing issue** / recurrence).
   - Check **spec drift** (ADR 0002), **delivered work vs specs** (FAC-006), and **docs drift** (FAC-005: `README.md`, `docs/guide/`, `docs/roadmap.md`).
3. **Owner gate.** Present drafts as a numbered list (new, recurrence, duplicate). File nothing without the owner's go-ahead.
4. **File (main session).** Using `github-issues` skill, create approved lessons (`factory:lesson`, `status:triage`) or comment/reopen on recurrences. Owner moves lessons to fix now to `status:ready`.

## Mode 2: Fix `status:ready` lessons
For each `status:ready` lesson, one at a time:
1. **Fix (`builder`):** branch `chore/<N>-<slug>` from `main`; make the smallest lasting fix in `AGENTS.md`, `CLAUDE.md`, `factory/`, `.agents/skills/` (then run `node factory/sync.mjs`), or `.github/`; prove it by running the changed hook/check; commit (`chore(agents): …`, `Refs #N`). (Spec-drift lessons load `spec-author`; docs-drift load `docs-sync`; app/test fixes become normal issues.)
2. **Review (`reviewer`):** audit the branch.
3. **Open PR (main session):** push and open PR with `Closes #<lesson>` via `git-pr-summary`. Update the Retros table in `docs/roadmap.md` (wave, date, lesson issues) in the first fix PR or its own docs PR. Nobody merges.
