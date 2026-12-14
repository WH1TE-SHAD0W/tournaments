# 0003. The factory learns from every pull request

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** `docs/specs/factory.md` (FAC-006); carried over from the owner's earlier project

## Context
Agents repeat mistakes (wrong assumptions, re-asked questions, tool friction) unless something
changes in the files they read or the checks they run. With a 2-day wave cadence, a mistake that
recurs across waves costs days.

## Decision
Every PR has a **Lessons** section. When a wave in `docs/roadmap.md` closes, `/retro <wave>` has
`factory-steward` collect the lessons, spec drift and docs drift into `factory:lesson` issues; the
owner approves the ones to fix (`status:ready`); the steward fixes each in its own PR, preferring a
hook, then a test, then a CI check, and only then more rule text. Only `factory-steward` edits the
factory files (`CLAUDE.md`, `AGENTS.md`, `.claude/`, `.github/workflows/`, `.github/ISSUE_TEMPLATE/`).

## Consequences
The factory improves through ordinary reviewed PRs. A feature PR never fixes a factory problem; it
records it under Lessons. Retros cost owner time once per wave; skip one only by the owner's choice.

## Verification
No test result was provided; this is a process decision.

## Alternatives considered
- **Fix the instructions on the spot during a feature:** mixes concerns in one PR, and the fix is
  never reviewed as a factory change.
