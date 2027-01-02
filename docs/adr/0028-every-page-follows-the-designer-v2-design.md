# 0028. Every page follows the designer-v2 design, in Choppa's colours

- **Status:** Accepted
- **Date:** 2027-01-02
- **Source:** the owner's decisions of 2 January 2027, given in the session that made the design. Supersedes the parts of ADRs 0012 and 0015 that name `design/v0/` as the only source of the look.

## Context
The app was ported from the owner's v0 prototype (ADR 0012), and what it lacked was composed from its parts (ADR 0015). The factory's designer then made four pages, the public page, the hall screen, registration and the referee's page, in one new design. The owner wants every page of the app in it, and wants Choppa to stay Choppa.

## Decision
- **`design/designer-v2/` is the design to port.** It is read-only, like `design/v0/`. Each page changes in an issue of its own; until then it keeps its v0 look.
- **A page or state it lacks is composed** from its parts, as ADR 0015 says, and never asked about. For layouts of pages it doesn't have, today's page is the start.
- **Choppa stays:** the name, the paddle logo, the orange `#FF6A13`, dark by default and light with the toggle. No WTT name, logo or artwork.
- **Tables are green** in both modes. PLT-012 is changed for that before anything is built.
- **The new TV design replaces** the two projector designs, `design/choppa-—-práve-pri-stole/` and `design/choppa-tv-mode-2-playoff/`. DSH-007 is changed first.
- **The chop is the animation of the loading screen:** the paddle cuts the grass of the logo.
- **Only the look changes.** What a demo does and no requirement asks for is not built. **The specs and the docs supersede the design:** where a demo differs from `docs/`, in behaviour, terms, data or access, `docs/` wins.

## Consequences
The app looks mixed until the last page is done. The look is matched, so the pages go to `builder` and no issue needs `designer`. For the public page and the hall screen only unpacked code exists: their parts are written anew.

## Verification
Each page's pull request names the parts it was made of and shows it in dark and light, on a phone and a wide screen.

## Alternatives considered
- **Only the four pages:** the app would have two looks for good.
- **Black tables:** closer to the colours of today and no change of PLT-012. The owner chose green.
