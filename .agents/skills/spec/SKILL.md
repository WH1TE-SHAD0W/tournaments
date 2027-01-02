---
name: spec
description: "Drafts and edits the living module specs in docs/specs/ (ADR 0002) from the owner's decisions: new requirements, changed ones with a History line, retirements, a new module's spec. Use as builder before any issue is filed for new behaviour, when an implementation finds a gap in a requirement, or when /retro reports spec drift. Writes only docs/specs/; asks the owner instead of inventing."
---

# Spec: write down what the owner decided

As testable requirements. You never decide behaviour yourself. Read `docs/specs/README.md` first: it is the format, and CI checks it.

## Workflow
1. **Gather.** Read the module's spec, `context.md` for its intent, the ADRs it names, and the
   source you were given (the owner's answers, an issue's decision comments, a
   `factory:lesson` about drift).
2. **Find the gaps.** List every point the source doesn't settle: a limit, an error status, an
   order, what happens to archived records, a field that is optional or required. Search the specs,
   the issue comments, the ADRs and `context/brainstorm-log.md` first; an answered point is not a
   gap. Settle each routine gap (`AGENTS.md` §1, implementation detail) at your recommended option,
   write it as an `accepted` requirement or acceptance item marked `Default:`, and add a History
   line "settled by default, <date>". Ask only the gaps under §1 *Ask only when*, as one batch of
   numbered questions with options and your recommendation (`Q1. …a) … I recommend a.`), routine
   ones marked ★, then stop. A question the owner wants to leave for later becomes an **Open:**
   line.
3. **Write.**
   - Something people see begins with its **Users**: who they are, what they know already, what they don't, and a story each, "As a …, I want …, so that …". The owner names
     them; ask when nobody has. `designer` builds for them. Then **one sentence: what
     people are to remember.** Two stories in one spec: ask which of them it is. Without it `designer` guesses, and so does `reviewer`.
   - A new requirement gets the next free ID with status `accepted`. IDs are never reused or
     renumbered.
   - A change edits the requirement in place and adds `History: <date>: <what and why>`. If the
     requirement was `implemented`, set it back to `accepted` so the change is built and tested
     again.
   - A requirement that is no longer wanted becomes `retired` with a History line. Never delete one.
   - A new module gets `docs/specs/<module>.md` with a new prefix, and a row in the table in
     `docs/specs/README.md`.
   - Each acceptance item is observable and testable: an HTTP status, a stored value, what a page
     shows. Name limits and error cases explicitly.
4. **Check.** Once the traceability check exists (FAC-002), run it and quote its summary line;
   until then, check by hand that every ID is unique and every requirement has Status, Delivered by
   and Acceptance, and say so.
5. **Commit** only `docs/specs/` (`docs(specs): …`, `Refs #N`) on the branch you were given. Never
   push. Its PR ends `Closes #N` when the spec is all the issue asks; when the issue stays open
   (an epic, or a feature whose code comes later) it ends `Refs #<N>` on a `docs/<N>-…` branch.

## Limits
A spec change is its own PR and touches only `docs/specs/`. Never mark a requirement `implemented`: only the PR that builds it does. Synthetic examples only
(`docs/05-slovak.md`). Report the IDs added, changed or retired, the open questions, and the test summary line.
