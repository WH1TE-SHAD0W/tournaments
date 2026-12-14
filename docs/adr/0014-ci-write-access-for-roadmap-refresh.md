# 0014. CI writes only to `chore/roadmap-refresh` and the status markers in `docs/roadmap.md`

- **Status:** Proposed
- **Date:** 2026-12-14
- **Source:** `WH1TE-SHAD0W/tournaments#79`; `docs/specs/factory.md` (`FAC-015` item 6, `FAC-012` item 6); ADR 0001

## Context
Issue changes in GitHub (opening, closing, or relabelling issues) must keep the status block in
`docs/roadmap.md` current without an agent opening a PR each time (`FAC-015` item 5). At the same
time, ADR 0001 requires every change to land on `main` through a reviewed pull request and forbids
pushing directly to `main`, while `FAC-015` item 4 reserves all prose, epic tables, wave tables,
and guide pages for the `documenter` agent. Giving a CI workflow broad repository write access or
allowing it to push to `main` or modify other files would let automation bypass branch review and
overwrite human- or agent-authored documentation.

## Decision
The roadmap refresh workflow runs with minimal permissions (`contents: write`, `pull-requests: write`,
`issues: read`) and writes only to the dedicated branch `chore/roadmap-refresh`, committing only
updates inside the `<!-- roadmap-status:start --> ... <!-- roadmap-status:end -->` markers in
`docs/roadmap.md` and opening or updating a pull request from `chore/roadmap-refresh` to `main`.
It never pushes to `main` or any other branch, never creates or updates any other pull request, and
never edits any file outside `docs/roadmap.md` or any line outside those markers. Under `FAC-012`
item 6, once all CI checks pass (including verification that the diff stays strictly within the
markers and matches the generator output), that refresh pull request is eligible to squash-merge
without reviewer approval or a cited requirement; no other branch, file, or pull request may be
modified or merged by CI.

## Consequences
CI keeps the roadmap status table and unblocked-task list current automatically when issues change,
with a clear audit trail on `chore/roadmap-refresh` and a strict diff boundary enforced before merge.
Workflow runs cannot silently edit roadmap prose, specs, code, or factory files, and the owner can
inspect or disable the workflow in one place. Until the `FAC-012` auto-merge gate and the refresh
workflow (`#93`) are implemented, the owner merges `chore/roadmap-refresh` pull requests manually
(ADR 0001). Future contributors must not widen the workflow's permissions, add other target
branches or files to its commits, or allow it to merge pull requests that touch anything outside the
`<!-- roadmap-status:start --> ... <!-- roadmap-status:end -->` block without superseding this
record.

## Verification
No test result was provided by `tester`; this is a CI-permissions and governance decision (the
refresh script and workflow implementation live in `#93`).

## Alternatives considered
- **Push directly to `main` from GitHub Actions:** violates ADR 0001, bypasses CI checks on the
  committed diff, and requires exempting CI from `main` branch protection.
- **Grant repo-wide `contents: write` without a branch and diff-marker restriction:** exposes every
  branch and file in the repository to accidental or unintended workflow writes, breaking the split
  between generated status (`FAC-015` items 1–3) and `documenter` prose (`FAC-015` item 4).
- **Have an agent open a manual PR after every issue change:** adds token cost, latency, and queue
  noise for deterministic output that a script can compute directly (`FAC-013`).
