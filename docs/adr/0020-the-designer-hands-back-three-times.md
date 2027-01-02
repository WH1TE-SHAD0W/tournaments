# 0020. The designer hands back three times, someone else finishes, and it makes pages, not films

- **Status:** Accepted, partly superseded by 0021 (a fourth hand-back, and one score for each scene) and 0025
- **Date:** 2027-01-02
- **Source:** carried over with the factory import; the owner: "it's a pattern that the designer can achieve 37s but not more so there must be flaw in the designer", "the
  designer should use the blender for web animation objects … it is not a video maker", and of stories in different looks: "it doesnt matter".

## Context
Seven new versions of three projects, judged by different critics, landed between 34 and 38 of 45; an eighth reached 39 after three rounds of fixes. Every row but one
had been a 5 at least once, never together, and Craft never. Fix rounds moved the score by one to three points in both directions, because the next critic found other
things. The critics praised the first half of nearly every work and named a weaker second one. One agent chose its idea, built it, judged it and polished it, in one long run.

## Decision
- The designer first lists the features the source asks for, makes at most four scenes, and builds the whole thing rough before any part is fine.
- It hands back three times: a fresh `design-critic` chooses among its three directions, another scores each scene alone, and the lowest gets the next round.
- A new agent, `finisher`, does the finish. It changes neither idea, scenes nor words.
- The critic who judges the result has seen none of this. The rows and the pass mark stay as they are.
- A story is one kind of work, whatever its look. Blender makes the 3D objects that the browser shows and the visitor moves. The designer makes no films.

## Consequences
A page costs more: up to three more critics and one more agent. Whether it lifts the score isn't known yet; the designer's evals in the factory's
own repository show it. A film for a screen at an event needs another agent, which doesn't exist.

## Verification
The factory's checks and tests pass. The kit made a model with a baked picture and an animation, and `blender.mjs size` read it back.

## Alternatives considered
- **More rules for the designer:** they were followed, and the score stayed.
- **More fix rounds:** measured, plus or minus three points.
- **A milder critic:** the number would rise, the pages wouldn't.
