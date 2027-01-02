# 0023. A page with an open look is built light by default, and full when the owner says so

- **Status:** Superseded by 0025
- **Date:** 2027-01-02
- **Source:** carried over with the factory import; what full builds cost, and the decision of the owner of the factory.

## Context
ADRs 0020, 0021 and 0022 each added somebody who looks. Each was worth it for a page that is judged, and together a page needs about eight agents and up to fifteen starts. The six pages of the fourth
eval round that were finished first came to about 378 dollars at list price, 37 to 83 each, with a second critic, readers and testers that only evals have. Part of it was waiting: an agent with
half a million tokens in its context waited for a check of half an hour, its cache ran out after five minutes, and everything was read anew, several times.

## Decision
- **Light is the default:** `designer`, `finisher` and one `design-critic`. The owner chooses one of three sketches, the critic uses the whole as a stranger, looks at the repairs once and gives the verdict.
- **Full is what ADRs 0020 to 0022 describe.** It is used when the owner says so.
- Every check of a script runs in both.
- What the last look calls serious is repaired all the same. In the fourth round faults that the last look had named went out with three pages, and failed one of them.
- No agent waits idle for more than four minutes. `check-return.mjs` does several looks side by side.

## Consequences
In a light build the one who judges has seen the page before, so its verdict is milder than a fresh one; the owner's look at the merge weighs more. How many more faults a light build leaves, and what
it costs, isn't measured yet: about a third is a guess. Scores of the evals are those of full builds and say nothing about light ones.

## Verification
The first light builds show whether the guess holds; then this line is replaced by the numbers.

## Alternatives considered
- **Full for everything:** too dear for most pages.
- **No critic in light:** in every round the designer and the finisher called pages clean in which a stranger found ten to twenty faults.
- **Cheaper models for the critic:** not tried.
