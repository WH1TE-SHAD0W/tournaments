# 0017. A designer agent designs pages whose look is open, and an independent critic judges them

- **Status:** Accepted, partly superseded by 0025
- **Date:** 2027-01-02
- **Source:** carried over with the factory import; the owner's comments on two test builds of one page. Supersedes the parts of
  ADRs 0012 and 0015 that keep agents from designing, for issues that open the look.

## Context
ADR 0012 has the owner design every screen in v0, and ADR 0015 lets agents compose what is missing from existing parts, with
no new colours, fonts or animation. In a test, the factory built the same page twice from the
same facts: held to existing parts it was correct and unremarkable, and with the look opened it was original, but only
because the prompt supplied a design process that the factory did not have. The owner wants pages that explain by
interaction and motion, with little text and real logos, and that don't look generated.

## Decision
An issue says whether the look is **matched** or **open**. Matched is the default and stays as ADRs 0012 and 0015 say, with
`developer`. When the issue opens it, `designer` designs and builds the page with the `ui-design` skill, and
`design-critic`, who sees only the running page, sends it back until it passes, three times at most. New fonts,
drawings, motion and interaction are then expected. The colours stay the project's theme colours, where it has them, unless the owner asks for new ones. The owner's taste is recorded in `factory/taste.md`. Tools and companies a
page names appear as their own unaltered logos.

## Consequences
Pages can be original without the owner drawing them first. They cost more: several prototypes and critique rounds instead of
one build. Open pages can drift apart in style, which is accepted when an issue opens the look; a site that should look like one
keeps its issues matched. Taste is judged by an agent, so the owner's comments must reach `factory/taste.md` or it stays an
agent's taste. Pictures and filmstrips need Playwright on the machine; CI does not make them.

## Verification
The factory's checks and tests pass.

## Alternatives considered
- **Extend `developer` with design instructions:** building to a spec and searching for an idea pull in opposite
  directions, and the same agent would judge its own work.
- **Let `reviewer` judge design:** it reads code for compliance and has no eyes on the running page.
- **Generate designs in Stitch or v0 and port them:** a static layout can't show the interaction and motion that carry
  the explanation.
