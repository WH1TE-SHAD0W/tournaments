# Workflow: issues, branches, PRs

> Agents follow `AGENTS.md` (the operational version of this page). This page is the owner's side.

## The loop

```
Owner: decides the behaviour → spec-writer drafts a spec PR in docs/specs/ → owner merges it
   │
Owner: files or approves an issue that cites the requirement IDs ("Implements: RUL-004")
   │   "/build-feature N" in an agent session (Claude Code, OpenCode, …), or "work on #N"
   ▼
Agent: reads the issue + AGENTS.md + docs → branch <type>/<N>-<slug>
       → commits (Conventional Commits, "Refs #N") → local checks
       → pushes the branch → opens a PR ("Closes #N") → watches CI
       → comments the PR link on the issue → STOPS
   │   routine gap: settles it at the recommendation and records it under "Decisions taken"
   │   gated gap (AGENTS.md §1): comments one batch of numbered questions on the issue and waits
   ▼
Owner: reviews the PR → squash-merges → the branch is deleted → the issue closes via "Closes #N"
   ▼
GitHub Actions builds the image and pushes it to GHCR → the owner deploys by changing the image tag
on staging, then production (ADR 0004)
```

## Rules

| Topic | Rule |
|---|---|
| Branch name | `<type>/<N>-<slug>`; types: `feat`, `fix`, `refactor`, `docs`, `test`, `ci`, `chore` |
| Commits | Conventional Commits; `Refs #N` in the body |
| PR | one issue = one PR; the title is a Conventional Commit; body sections: Problem, Approach, Tests, Risk, Exclusions, Questions, Lessons; `Closes #N` |
| Who merges | **the owner only**; agents never merge |
| Merge method | squash, then delete the branch |
| `main` | changed only through PRs (the one exception is the initial import of the specs and the factory) |
| CI | must be green before merging (GitHub Actions; arrives with the scaffold in wave 1) |
| Undecided design | routine gaps are settled at the recommendation and listed under **Decisions taken**; the owner vetoes in a PR comment. Only product, contradiction, gated, schema or privacy gaps are asked, once, in one batch on the issue |
| Freeze | from 27 December 2026: fixes only, no migrations; anything else waits until after the event |

## What makes an issue ready for an agent

- Says which module and which ADRs apply.
- Cites requirement IDs from `docs/specs/` that are `accepted` and have no **Open:** line (or names
  the one acceptance item it leaves out because of it). The acceptance criteria live in the spec
  (ADR 0002).
- For a screen: its v0 design is in `design/v0/` (see its screen map) (ADR 0012); otherwise the issue is
  **design pending**.
- Names anything explicitly **out of scope**.
- Leaves no open design choice. If one exists, decide it in the issue first, or say "propose
  options in the PR".
