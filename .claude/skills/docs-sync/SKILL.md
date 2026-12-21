---
name: docs-sync
description: "Public docs and ADR checklist (FAC-005). Load when a change sets a requirement to implemented, alters user-facing behaviour, changes scripts/architecture/schema, or makes a constraining decision."
---

# Docs Sync — public docs & ADR checklist

## Public docs (FAC-005), in the same PR
| When the PR | Update |
|---|---|
| sets a requirement to `implemented` | its line in **What it can do** in `README.md` (ID + title under its module) |
| changes what an admin, referee, player, or spectator can use | the module's page in `docs/guide/` (create on first user-facing req) and `docs/guide/README.md` |
| changes how to install, run, test, or deploy | `docs/guide/quick-start.md` |

Never edit `docs/roadmap.md` in a feature PR (update it in a separate docs PR after merges).

## Internal docs to keep in sync
- Route, event shape, or module added/changed → `docs/architecture.md`
- Schema or migration → `docs/data-model.md` (*Tables as built*)
- Scripts, env vars, compose, CI, or setup → `docs/development.md`
- Labels, templates, process → `docs/workflow.md`

## ADRs
If a change locks in a constraint future contributors must not casually undo, load the `adr` skill and write an ADR under `docs/adr/`, including a **Verification** section with the exact test summary line.

Every non-obvious constraint must cite its source (issue, requirement ID, `context.md`, or `AGENTS.md`). Synthetic examples only.
