---
paths:
  - "apps/web/src/**"
  - "e2e/**"
---

# UI practices from Google's Modern Web Guidance

**Before you build or change UI, load the `modern-web-guidance` skill** and retrieve the guides that fit the task.
The rules below are the ones every screen needs, in short.

**These rules decide how a screen behaves, never how it looks.** The look comes from `design/v0/`
(ADRs 0012, 0015) or, for an open look, from `designer` (ADR 0017); do not bring in Material components, colours, fonts or shapes.
- **A composed screen** follows every rule here.
- **A ported screen** follows each rule that leaves its look unchanged (markup, attributes, focus, timing). Where
  a rule would visibly change the design, keep the design and list it under *Approach* in the PR. The
  minimums in `factory/rules/web.md` (44×44 tap targets, contrast, labels, focus) hold for every screen.

## Forms
1. A real `<form>` with `<button type="submit">`; every other button in it is `type="button"`. One column.
2. The label is visible, above its field and tied to it. A placeholder is never the only label or hint.
   Mark required fields in the label and with `required`.
3. Set `type`, `inputmode` and `autocomplete` on every field: `email`, `tel`, `current-password`,
   `new-password`, `one-time-code`. A numeric code is `type="text" inputmode="numeric"`, never
   `type="number"`. Turn `autocapitalize`, `autocorrect` and `spellcheck` off for emails, usernames and codes.
4. One field per value: never split a code, phone number or person's name. Never block paste.
5. Text in form controls is at least 1rem (16px), or iOS zooms in on focus.
6. Show an error when the user leaves the field or submits, not on each key press; clear it once fixed. It
   says how to fix the problem, sets `aria-invalid`, and is in the field's `aria-describedby` only while invalid.
7. Keep the submit button enabled. After a failed submit, move focus to the first invalid field. After a
   valid one, disable the button until the answer arrives, so nothing is sent twice.
8. The submit button says what happens ("Save changes", not "Submit").

## Touch and keyboard
9. Tap targets are at least 48×48 CSS pixels. Padding may make up the size. Nothing is reachable only by hover.
10. Everything works with the keyboard, in the visual order. Style `:focus-visible` with at least 3:1
    contrast; never remove an outline without a replacement.
11. An open modal takes the focus, makes the page behind it inert and closes with Esc. The shared shadcn/ui
    dialog does this: do not build another one.

## Feedback
12. A blocking dialog is only for an action with consequences, such as deleting, paying or changing personal
    data. Everything else is a message that does not block. In a dialog that confirms a deletion, the focus
    starts on the safe choice.
13. Nothing opens by itself when a page loads, and nothing is inserted above what the user is reading.
14. Announce a result with `role="status"`. Do not announce "Loading…"; show progress with `<progress>` or
    `role="progressbar"`.

## Motion and text
15. Animate only `transform` and `opacity`, inside `@media (prefers-reduced-motion: no-preference)`. Without
    motion the element still ends in its final state.
16. Font sizes in `rem`, not `px`. No fixed height on anything that holds text; use `min-height`.

## Speed
17. Targets at the 75th percentile of visits: LCP at most 2.5 s, INP at most 200 ms, CLS at most 0.1.
18. Every image has `width` and `height`. Reserve the space of anything that loads late. Never lazy-load the
    largest image on the first screen.

## Sources
The skill's guides `forms`, `accessibility`, `dialog`, `content-first-noise-reduction`, `natural-interactions`,
`motion`, `typography` and `performance`. The limits in rule 17 are those of Google's `web-vitals` library.
`.mwgrc` turns off the usage reports the skill's command sends to Google; keep it.
