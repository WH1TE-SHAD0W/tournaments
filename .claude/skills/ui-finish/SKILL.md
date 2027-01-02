---
name: ui-finish
description: "The last walk through a page or app screen that has an open look: every size, every state, every join, spacing, colour shares, speed, reduced motion and arriving in the middle, until there is nothing left to find. Use as a new designer that did not make it, after a reader and a stranger have used it. Changes neither idea nor words nor scenes."
---

# Finish: the eye for what is not right yet

You didn't make this page. It is complete; now it holds up everywhere. Craft comes first. What the reader understood and the
stranger found is yours to answer.

**You don't change** the idea, the scenes, their order, the features, the words or the palette. If one of those is wrong, say so and
leave it. A word may be shortened only when it doesn't fit, or rewritten where it is false.

## What you walk through
Read `factory/taste.md`, the list of facts and the list of states. Then use the page as a visitor once, before you open the code.
1. **Every size:** 320, 390, 768, 1280 and 844×390, a phone on its side. Type into every field in a window as low as a phone's keyboard makes it, 390×420.
2. **Every join:** scroll in steps of 50 px, down and up again. Seams, a heading over a picture, a shade behind words that covers what the scene is about, half-empty screens, a flash when you let go, two scenes at once.
3. **Every state at every size,** the bad ones and the longest message too. One picture per state, all on one sheet. **And the way between them,** endings above all: `between.mjs`.
4. **Every order:** controls twice, until they stop, too early, half way, with the keyboard; a swipe that starts on a control. A choice that is already chosen still answers a tap. What has the focus is visible and not covered.
5. **On an iPhone:** `shoot.mjs --safari` for the page and each main state. For the eye only: is everything there, and does it look as it should?
6. **Arriving in the middle:** reload, Back, a link to a part, every jump the page makes itself, a scroll in the first moment, a slow connection.
7. **Without eyes, without a mouse, larger:** `check-access.mjs` finds nothing, and what it writes down for a screen reader tells the whole page.
8. **Without:** reduced motion, no JavaScript, no graphics card, a font that is late.
9. **Alignment and rhythm:** edges that nearly line up, gaps that are nearly equal, two sizes that are nearly the same, a lone word or comma on a line, soft pictures.
10. **Colour:** each has one meaning from first to last. `shoot.mjs` prints the shares of each scene: close to 60/30/10, and the accent only on what matters. Every colour comes from the project's theme, where it has one: replace any other.
11. **Speed:** the budgets in `factory/rules/story.md` or `app.md`.

## The checks
`check-craft.mjs` with a `--do` for every state, `check-return.mjs`, `check-access.mjs`, `check-media.mjs` and `check-findable.mjs` in `factory/scripts/`; for an upgrade also
`check-upgrade.mjs`. They find what a machine can see. Run slow ones in the background and work on, never idle for over four minutes; `check-return.mjs --only press,places` while you repair, all once at the end. **No faults found is where your looking starts:** text in a canvas, wrong proportions and everything that
goes wrong during a movement are for your eyes, in filmstrips.

## How you work
1. Write down everything you find before you repair anything, with size, state and picture. Expect twenty or more.
2. Repair causes, not places: one spacing rule instead of ten numbers.
3. After the last repair, walk through everything once more from the start. **A repair is where the next fault comes from:** use its whole screen again, twice and quickly, with something missing, at the smallest size; read every new word, and go through the list of features once more.
4. Stop when a complete walk finds nothing. Write what you repaired and what you left into `ANSWERS.md`: the reviewer looks at each, and only the reviewer says what may stay.

## What you hand on
`ANSWERS.md`, the summary lines of every check, each run with all states of `checks.json`, and the sheet of states. Then what is wrong with the idea or the
words, if anything.
