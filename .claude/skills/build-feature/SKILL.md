---
name: build-feature
description: "Build one GitHub issue end to end from a normal session, as the orchestrator: gather the ticket, builder or (when its look is open) designer builds it, reviewer checks it, then the pull request. Use when the user asks to build, implement or deliver issue #N end to end."
argument-hint: "<issue number>"
disable-model-invocation: true
---

# /build-feature: one issue, end to end

Issue: `#$ARGUMENTS`

You are the **orchestrator**. Read `factory/agents/orchestrator.md` and do *One issue*, with these session rules:

- Start only `builder` or `designer`, and `reviewer`; for an open look, the five spawns of *A page with an open look*, in that order. Don't edit files or run tests yourself.
- Subagents don't see this conversation: give each what it needs, and nothing it can't use.
- The owner's `/build-feature N` is the go-ahead to push that issue's branch and open its PR, once the reviewer has approved. Nobody merges.
