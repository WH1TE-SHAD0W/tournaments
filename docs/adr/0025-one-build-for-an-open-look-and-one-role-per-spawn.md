# 0025. A page with an open look has one build, and every spawn has one role

- **Status:** Accepted
- **Date:** 2027-01-02
- **Source:** the decision of the owner of the factory: the helpers that proved useful come back as roles carried by skills, and no critic belongs in a build; it was for the evals.

## Context
ADR 0024 folded fourteen agents into four, and ADR 0023 left a light build in which the `reviewer` judged the page with the evals' scores, after it had seen the page before. Four kinds of look had been worth having: somebody who doesn't know the story, somebody who
uses everything to find faults, somebody new who finishes, and a check of the repairs. A `reviewer` is spawned from scratch each time, so one agent can be each of them, one at a time.

## Decision
- A page with an open look is built in one way: `designer` makes it; a new `reviewer` as **reader** (`page-reader`); a new `reviewer` as **stranger** (`page-stranger`); a new `designer` as **finisher** (`ui-finish`); a new `reviewer` as **code reviewer** (`review-change`), which also checks once that the repairs worked.
- One spawn, one role, and no agent is woken for another role. The orchestrator's runbook says which role each spawn takes, what it is given and what it is not.
- No critic, no scores, no PASS or AGAIN in a build. The owner judges the look at the merge. `design-review` moves to the evals and is not part of a project.
- There is no light and full build any more: what full added was a critic, and the rest is now in every build.
- Neither `designer` decides that a fault stays; a false sentence, a control that fails and something unreadable never stay (kept from ADR 0022).

## Consequences
A page takes five spawns where a light build took two; the cost isn't measured. The eval's scores come from a way of working with critics and say nothing about these builds. The reader knows what is loaded into every session (`AGENTS.md`, `context.md`), so it is less of a stranger than a person would be.

A project that already had the factory keeps its `design-review` folder after an update, because an update deletes nothing: delete `.agents/skills/design-review/` and run `node factory/sync.mjs`.

This supersedes ADR 0023; the light and full builds of 0022; in ADRs 0017, 0020 and 0021 the critic that chooses, scores or judges in a build, and the designer's own repair and finish; and in ADR 0024 that `designer` finishes its own page and `design-review` is the reviewer's.

## Verification
`node --test test/import.test.mjs` and `node --test evals/designer/*.test.mjs` pass. No page has been built this way yet.

## Alternatives considered
- **Keep light and full:** they would differ in one critic that no build wants.
- **A fifth to eighth agent:** four roles stay; a skill carries the difference.
- **One reviewer for all three looks:** it would know the story before it reads, and the faults before it reviews.
