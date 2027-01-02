# 0021. A stranger uses the whole before it is finished, and the one moment is built first

- **Status:** Accepted, partly superseded by 0025
- **Date:** 2027-01-02
- **Source:** carried over with the factory import; the first three runs of the way of working of ADR 0020: 39 and 39, 39 and 39, 39 and 37 of 45. The owner: "develop the designer to be
  as cool as it could be", and to go on until both critics give 41.

## Context
Message, Original and Colour are at 5. Explains, Motion, Scroll, Interaction, Words and Craft stay at 4, and most findings broke a rule that the designer had read. The critics inside the
process saw single scenes; the first one to use the whole page, in every size and state, was the final critic. Second and third scores of the same scenes lifted nothing (4433, 4344, 4344).
The moment that everybody waits for got no more time than any other, and on a wide screen the content of the phone stood beside a large drawing.

## Decision
- Before `finisher`, the designer hands back a fourth time. A fresh `design-critic`, the stranger, uses the whole: only scrolling, only pressing Next, in the wrong order, reading each
  sentence in each state, at every size. The designer repairs once. The stranger never judges the result, and its scores never count as one.
- A scene is scored once and gets one repair.
- The designer names one moment, shows it in all three directions, and builds it first, at 390 and at 1280 px. It gets the most time, the strongest movement and the largest picture.
- The three directions are rendered at 390 and 1280 px.
- A script writes down every sentence in every state and order (`factory/scripts/sentences.mjs`), and a new agent that never sees the page looks for what is false there.
- What a machine can see of this is a check, not a further rule: a stage that stands still, a control that jumps away when it is pressed, a Next that nobody can follow, typed text that is lost.

## Consequences
One more critic and one more repair for each page; one to two rounds of scene scores less. The critic, its nine rows, the goal and the gate stay as they are.

## Verification
Each new check found the fault on the page on which a critic had found it, and nothing false on the other two. The factory's checks and tests pass. A blind reader found every known false sentence of three pages in two minutes.

## Alternatives considered
- **More rules:** the broken ones were in the skill already.
- **More rounds for the scenes:** measured, no gain.
- **A third final critic, or a milder one:** the number would change, the pages wouldn't.
