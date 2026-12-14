# 0002. Living module specs with numbered requirements are the record of behaviour

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** `docs/specs/factory.md` (FAC-001, FAC-002); Product Spec v0.3

## Context
The product was handed over as one Word spec plus summary docs that already disagree in places
(`context.md` §8 items 12–14). Agents need one unambiguous statement of what to build and a way to
prove each part was built.

## Decision
Behaviour lives in `docs/specs/<module>.md` as numbered requirements (`RUL-004`), each with a status
(`accepted`, `implemented`, `retired`), the issue that delivered it, numbered acceptance items and,
where needed, **Open:**, `Default:` and **History:** lines. The format is `docs/specs/README.md`.
Issues cite requirement IDs and hold no requirements of their own. Tests name the ID they prove.
Where the spec, `context.md`, the design docs (`docs/01`–`05`) or the code disagree, the spec
decides and the disagreement is reported. Only `spec-writer` edits requirement text; an
implementation PR changes only Status and Delivered by.

## Consequences
Every acceptance item is traceable from spec to test. A requirement change is a reviewed spec PR
before any code, which costs a step; in a two-week schedule, routine gaps are settled by default and
recorded (AGENTS.md §1) instead of waiting. The design docs remain as background and may lag; they
never override a spec.

## Verification
No test result was provided. The spec traceability check is FAC-002, not yet built.

## Alternatives considered
- **Acceptance criteria inside each issue:** scattered over closed issues, impossible to read as the
  current behaviour of a module.
- **The Word spec as the source:** not versioned with the code and not addressable by ID.
