---
name: spec-author
description: "Draft and edit living module specs in docs/specs/ (ADR 0002) from owner decisions. Load before filing issues for new behaviour, when implementation hits a requirement gap, or when /retro reports spec drift."
---

# Spec Author — living module specs (ADR 0002)

Read `docs/specs/README.md` first for the format checked by CI. You write only `docs/specs/` from the owner's decisions — never invent behaviour.

## Workflow
1. **Gather:** read the module's spec, `context.md`, cited ADRs, and source comments/decisions.
2. **Find gaps:** search specs, issue comments, ADRs, and `context/brainstorm-log.md` first.
   - Routine implementation gaps (`AGENTS.md` §1): settle at the recommended option as `accepted` with `Default:` and `History: settled by default, <date>`.
   - Gaps under `AGENTS.md` §1 *Ask only when*: batch numbered questions with options and recommendations (★ on routine ones) and stop. Unsettled questions left for later get an **Open:** line.
3. **Write:**
   - New requirement: next free ID, status `accepted` (never reuse/renumber IDs).
   - Changed requirement: edit in place + `History: <date>: <what and why>`; if `implemented`, reset to `accepted`.
   - Retired requirement: set status `retired` + `History` line (never delete).
   - New module: `docs/specs/<module>.md` with new prefix + row in `docs/specs/README.md`.
   - Acceptance items must be observable and testable (HTTP status, stored value, UI output, limits, error cases).
4. **Boundaries:** never mark a requirement `implemented` (only the implementation PR does that); synthetic Slovak data only (`docs/05-slovak.md`). Commit `docs/specs/` (`docs(specs): …`, `Refs #N`).
