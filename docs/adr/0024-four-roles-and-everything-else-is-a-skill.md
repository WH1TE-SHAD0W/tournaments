# 0024. Four roles, and everything else is a skill

- **Status:** Accepted, partly superseded by 0025
- **Date:** 2027-01-02
- **Source:** carried over with the factory import; the decision of the owner of the factory.

## Context
There were fourteen agents. `/build-feature` handed one ticket through ten of them, and each read the ticket, the spec and the rules again. `/batch-issues`, which the owner uses, had long shown that one `builder` and one `reviewer` are enough. The
designer's process had grown eight helpers of its own, because it was made while it was being tested.

## Decision
- **Four roles:** `orchestrator`, `builder`, `designer`, `reviewer`. The orchestrator gives an issue whose look is open to `designer`, and every other one to `builder`.
- **`designer` runs its whole process itself,** by the kind of page, to the last polish. It stops once, for the choice of a direction.
- **What the other agents knew is a skill:** `spec`, `ui-finish`, `design-review`; the rest went into `implement`, `retro`, `github-issues`, `ticket` and `git-pr-summary`.
- **Only the orchestrator writes to GitHub.** The guards of the three others refuse it.
- Nine rules on tokens stand in the orchestrator's runbook.

## Consequences
One agent writes code and its tests, so nobody else tries to break it before the review; the reviewer checks that every acceptance item has a test. A page is finished by the one who made it, which was worse in the evals than a fresh pair of eyes: a full build
still takes a new `designer` for that. This supersedes the split into agents in ADRs 0001, 0003, 0017, 0020, 0021 and 0022; what they decide about the work itself stays.

## Verification
`node factory/guards/selftest.mjs`, `check-factory-docs.mjs`, `check-factory-drift.mjs`, `sync.mjs --check` and the scripts' own tests pass. What it saves isn't measured yet.

## Alternatives considered
- **Keep the fourteen, and load them less:** the cost is in the hand-overs, not in the files.
- **`designer` as a skill of `builder`:** it needs a stronger model, and reads about 4,400 words that no other work needs.
