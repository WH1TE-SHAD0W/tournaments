---
name: build-feature
description: "Run the end-to-end delivery loop for one GitHub issue: main session gathers & handles GitHub/PRs; builder implements, tests, and documents in one context; reviewer audits before and after PR creation. Use when asked to build, implement, or deliver issue #N."
argument-hint: "<issue number>"
disable-model-invocation: true
---

# /build-feature — deliver one issue end to end

Issue: `#$ARGUMENTS`

The **main session** coordinates and handles GitHub (`gh`); **`builder`** writes code/tests/docs; **`reviewer`** audits. Pass explicit inputs (issue number, `gather-ticket.mjs` output, previous report) to subagents since they do not see this conversation.

1. **Gather (main session).** Run `node factory/scripts/gather-ticket.mjs <N>` to fetch the issue, cited requirement IDs, and verbatim acceptance items from `docs/specs/` (ADR 0002).
   - If a cited requirement is not `accepted` or has an **Open:** line, delegate to `builder` (loading `spec-author`) to settle it in a spec PR first.
   - Sort ambiguities per `AGENTS.md` §1: settle routine implementation details at the recommended option (list under **Decisions taken**); stop and ask the owner in one batch only for *Ask only when* items.
2. **Mark in progress (main session).** Set `status:in-progress` on `#N` (`gh issue edit N --add-label status:in-progress --remove-label status:ready`).
3. **Build, test, and document (`builder`).**
   - **Small / single-slice issue (fast path):** one `builder` call on branch `<type>/<N>-<slug>` with the numbered criteria. Instruct it to load `implement` (and `docs-sync` if public docs or ADRs are affected), implement + write AC-named tests (`it("ID ACx: ...")`) + update `docs/specs/` status + commit slices + report exact `pnpm typecheck` and `pnpm test -- --run` summary lines.
   - **Large / multi-slice issue:** split into coherent `builder` calls (implementation + tests, then `docs-sync` if needed).
4. **Review (`reviewer`).** Delegate to `reviewer` with `#N`, the criteria, and `builder`'s test summary. On **BLOCK**, return to `builder` with findings verbatim (max 3 rounds, then stop and ask the human).
5. **Open PR (main session).** Only after `APPROVE` / `APPROVE WITH NITS`: set `status:in-review` on `#N`, push the branch, and open the PR using the `git-pr-summary` skill (include exact test summary, `Closes #N`, and honest **Lessons** per ADR 0003).
6. **Verify PR (`reviewer`, optional for trivial fixes).** Delegate to `reviewer` loading `pr-verify` with the PR number, `#N`, test summary, and review verdict. **Flow ends here** — nobody merges.
7. **Report** to the human: files changed, exact test summary, ADR/docs path (if any), review outcome, PR URL, verification verdict, and **Decisions taken**.
