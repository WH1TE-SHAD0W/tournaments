# 0014. The roadmap refresh workflow writes only its status markers directly to `main`

- **Status:** Accepted
- **Date:** 2026-12-15
- **Source:** `docs/specs/factory.md` (`FAC-015` item 6, `FAC-012` item 6); ADR 0001; owner decision, 2026-12-15

## Context
Issue changes in GitHub must keep the generated status block in `docs/roadmap.md` current
(`FAC-015`). ADR 0001 routes changes through reviewed pull requests. The existing PR workflow adds a
review/merge step for deterministic output. The owner chose a narrow exception for this generated
block; all roadmap prose, tables and other documentation remain outside the workflow's
responsibility.

## Decision
As a narrow exception to ADR 0001, the roadmap refresh workflow uses only the `issues: read` and
`contents: write` permissions and commits the generated status view directly to `main`. It changes
only the content between the
`<!-- roadmap-status:start --> ... <!-- roadmap-status:end -->` markers in `docs/roadmap.md`, and
the committed diff must match the generator output. It creates no refresh branch or pull request,
does not bypass branch protection, and never edits any other file or line. The repository must
permit the workflow token to make this narrowly scoped commit; if branch protection rejects it, the
workflow fails rather than bypassing that protection.

## Consequences
Issue changes update the roadmap status without a refresh branch, pull request or owner merge. This
removes review of each generated update, so the workflow must validate that it is committing only
the generator's marker-bounded output, and it must not bypass branch protection. The owner can
inspect or disable the workflow. Future contributors must not widen its file or marker boundary,
permissions, or ability to bypass repository rules without revisiting this decision.

## Verification
Implemented by #1198 (2026-12-19). `.github/workflows/roadmap-refresh.yml` regenerates the block on
`main`. Before committing, `node factory/scripts/refresh-roadmap.mjs --verify-markers-only` refuses
unless `docs/roadmap.md` is the only changed file and nothing outside its markers changed. The
workflow pushes to `main` without force and, when `main` has moved, regenerates and retries up to
three times. Its job has only `contents: write` and `issues: read`. Issue titles are escaped so
that none can add HTML or a marker. `factory/scripts/refresh-roadmap.test.mjs` tests both checks
and the escaping against a real git work tree, and checks the workflow file for the push to `main`,
the permissions, the absence of any pull request or force push, and its triggers (`FAC-015`). The
retry itself is not exercised by a test.

## Alternatives considered
- **Keep the refresh PR and merge it automatically after CI:** retains branch and PR machinery for
  deterministic output; the owner chose direct commits bounded to the generated status markers.
- **Grant broad write access or allow edits outside the markers:** would let automation overwrite
  roadmap prose or other repository files, contrary to FAC-015 items 3 and 4.
