# 0001. Work is tracked in GitHub Issues; one issue, one branch, one PR; only the owner merges

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** the factory carried over from the owner's earlier project; `AGENTS.md`, `docs/workflow.md`

## Context
Most of the code is written by AI agents under one owner, against a hard freeze on 27 December
2026. The owner needs one place to see what is planned, in progress and done, and one gate where
every change is looked at before it lands.

## Decision
GitHub Issues in the repository behind `origin` is the only ticket system. Each issue is built on
its own branch `<type>/<N>-<slug>` and delivered in one pull request whose body says `Closes #N`.
Agents push their own branch and open the PR; they never merge, push to `main` or force-push. The
owner squash-merges. Only `issue-manager` writes to issues.

## Consequences
Every change has a ticket, a branch, a reviewable diff and a CI run. The owner is the bottleneck for
merging, which matters in a two-week schedule: keep PRs small so they are quick to read. FAC-012
(an implementation PR that meets its gate merges without the owner) would remove that bottleneck
once built, and only through a reviewed change to the factory.

## Verification
No test result was provided; this is a process decision.

## Alternatives considered
- **Jira or another tracker:** a second place to look, and agents already have the `gh` CLI.
- **Agents merge their own PRs:** nothing would stop a wrong change reaching `main` before the owner
  sees it.
