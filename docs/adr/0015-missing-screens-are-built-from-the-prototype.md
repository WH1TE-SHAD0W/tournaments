# 0015. Screens the v0 design lacks are built from the prototype's existing parts

- **Status:** Accepted; the design whose parts are used is now the one of 0028
- **Date:** 2026-12-16
- **Source:** owner's instruction, 2026-12-16 (no v0 credits are left and the deadline is close, so
  agents use what is already made); design issues #55 to #69. Supersedes the part of ADR 0012 that
  forbids agents to build what the v0 design lacks.

## Context
ADR 0012 makes every missing screen or state the owner's work in v0. Fifteen design issues (#55 to
#69) are still open, 86 build issues wait for them, and the owner can make no more v0 designs. The
freeze is on 27 December. Without those screens there is no admin console and no scoring by referees.

## Decision
A screen or state that `design/v0/` has is still ported as ADR 0012 says. One that it lacks is
**composed** by the agent that builds it, without asking the owner:
- **What it does** comes from `docs/specs/`. Nothing is added that no requirement asks for.
- **How it looks** comes from the prototype: its page shells, panels, cards, forms, tables, buttons,
  dialogs, badges, icons, spacing, type scale and theme variables, starting from the closest existing
  screen. No new colours, fonts, icon sets, animations or UI libraries. Where the prototype has no such
  part at all (bracket connector lines, a full-screen countdown), the simplest form that meets the
  requirement is built from the theme variables.
- **Copy** is short, plain Slovak with the glossary in `docs/05-slovak.md`, in `locales/sk/`. A fact
  that only the owner knows, such as a contact address, is still asked, never invented.
- The PR lists, under *Approach*, each composed screen or state and the prototype parts it is made of.

The colours, the name and the logo stay the owner's (PLT-012), and `design/` stays read-only. If a v0
design for a composed screen arrives later, it replaces the composed one in an ordinary issue.

## Consequences
A screen task no longer waits for a design, and there is no **design pending** state. The owner first
sees a composed screen in its PR or in the running app, so a look they dislike costs a follow-up
change. Composed screens can drift apart in style, so reviewers compare each one with the prototype
parts it names. Requirements for contrast, tap size, and phone and TV size apply as before.

## Verification
No test result was provided.

## Alternatives considered
- **Wait for the v0 designs (ADR 0012 as written):** no credits are left, so the admin console and the
  referee screens would miss the freeze.
- **Compose only the admin screens:** the referee, TV and public designs cannot be made in v0 either.
- **Bring in a ready-made UI kit:** it would look different from the ported screens and add a
  dependency days before the freeze.
