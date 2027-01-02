# 0022. Every repair is looked at again, and its maker doesn't decide what may stay

- **Status:** Accepted, partly superseded by 0025
- **Date:** 2027-01-02
- **Source:** carried over with the factory import; the third round of the designer evals. The owner asked why rules aren't followed, and whether "is it good enough" shouldn't belong to the reviewer
  that is in the runbook already.

## Context
The stranger of ADR 0021 finds what is wrong, and the designer "repairs or answers" it, once. Nobody looked at the repairs before the final critics. On four pages in a row a repair had brought
in what stopped them, or a fault came back in another form: a false sentence on a screen in a hall, two quick presses that counted three times after the finisher had mended one that counted
twice, a form that looked ready after it had been refused, five of ten findings on a story. Other faults were known to the designer or the finisher and were kept as "a known limit".

## Decision
- After `finisher`, a `design-critic` goes through every finding of the stranger and of the one who read the sentences, and says: gone, open, or may stay. It is the stranger itself, or a new one with its
  findings. It also tries what came in with each repair.
- Neither designer nor finisher decides that a fault stays. A false sentence, a control that fails and something unreadable never stay.
- Every sentence that is new since the first reading, or stands in a situation where it didn't stand, is read by an agent that never sees the page.
- What is open goes back to `finisher`, word for word, and is looked at once more. Twice at most, then the page goes to the judge with what is still open named.
- No new agent and no new skill: the role exists.

## Consequences
One or two more looks for each page, and a shorter reading of sentences. The critic, its nine rows, the goal and the gate stay as they are, and whoever looked at the repairs never judges the result.

## Verification
Six fresh pages were made this way. Nine in ten of their findings were gone or could stay after it, and three to twelve new faults were caught on each page. Scores didn't rise: 39.2 on average after 39.7. What was
wrong from the start and named by nobody stayed wrong, and some repairs broke something else on their screen. So the look is kept, and goes through the whole screen of a repair.

## Alternatives considered
- **A further rule, or a skill of its own:** the same eyes read it. The broken rules were in the skill already, and sentences that the designer checked itself were explained as true.
- **The `reviewer` at the end of the flow:** it reads the change, after tests and documents. A fault in the look would be found when all of that has to be done again.
- **More repairs without a look:** they are where the faults came from.
