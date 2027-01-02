---
paths:
  - "apps/web/src/**"
  - "design/**"
---

# Frontend guardrails (React SPA, Vite, TanStack, Tailwind + shadcn/ui, i18next)

The interface is Slovak, phone-first, with a TV mode for a 1920×1080 projector. Colours come from
the theme file (PLT-012).

## The look
**Open** (the issue says so, ADR 0017): `designer` follows the `ui-design` skill; items 0 to 6 don't apply.
**Matched** (every other issue, ADRs 0012, 0015) comes from v0: port what it has, compose the rest from its parts.
0. **Source.** The prototype is in `design/v0/`; read the screen map and the known differences in
   `design/v0/README.md` first. `design/` is read-only: never edit, add or delete anything there (hook-enforced for `builder` and `designer`).
1. **Port faithfully.** Keep the structure, shadcn/ui components, Tailwind classes, spacing,
   colours, icons, order of elements and copy exactly as designed. Put the port in
   `apps/web/src/features/<feature>/`; shadcn components the design uses go in the shared
   `components/ui/` once.
2. **Change only what cannot run here** (and add what `factory/rules/ui-practices.md` asks, where the look stays
   the same): `next/link` → TanStack Router `Link`; `next/image` → `img`;
   `next/navigation` hooks → TanStack Router hooks; drop `"use client"` and server-component code;
   mock arrays and `useState` fixtures → the typed RPC client with TanStack Query; fake handlers →
   real mutations. Fonts and assets are self-hosted.
3. **Don't invent, translate.** Every visible string, `aria-label`, placeholder and alt text becomes
   a key in `locales/sk/`. Slovak text from the design is kept verbatim. English or lorem-ipsum text
   is translated into Slovak with the glossary in `docs/05-slovak.md`, keeping the meaning.
   Only a composed piece (item 4) gets new copy: short, plain Slovak with the same glossary. Mock values (names, scores) are data, not text: they come from the API.
4. **Compose what the design lacks (ADR 0015); don't ask and don't wait.** The spec says what the
   screen or state does. Start from the closest prototype screen and build it from the prototype's
   shells, panels, forms, tables, buttons, dialogs, badges, icons, spacing and theme variables. No new
   colours, fonts, icon sets, animations or UI libraries, and nothing no requirement asks for. If the
   prototype has no such part (bracket lines, a full-screen countdown), build the simplest form that
   meets the requirement. List each composed piece and the prototype parts it uses under *Approach*
   in the PR.
5. **The spec is the source of truth, the prototype is the look.** If the design differs from a
   requirement (shows age or sex publicly, lacks a required field, uses `window.confirm`, names a
   thing differently), follow the spec and change only what the requirement forces; that is correct,
   not a deviation. Don't build prototype elements no requirement asks for. List both under
   *Approach* in the PR.
6. **Responsive as designed.** Check the port at phone (390×844) and TV (1920×1080) size against the
   design's screenshots or the v0 preview; differences are bugs in the port. Check a composed screen at
   the same sizes, next to the prototype screens it borrows from.

## Engineering rules

1. **No hard-coded user-facing text** (ADR 0008): every string through `t()` with a key in
   `locales/sk/`; plurals with i18next plural forms; dates and numbers with `Intl` for `sk-SK`.
2. **Render user content as text** through React's escaping. Never `dangerouslySetInnerHTML`,
   `innerHTML` or `insertAdjacentHTML` with user data.
3. **Phone first:** tap targets at least 44×44 CSS pixels; the referee's scoring panels fill the
   screen; no hover-only actions. **TV mode:** large type, high contrast, no controls.
4. **Accessibility:** every input has a visible label or `aria-label`; visible focus styles; colour
   contrast ≥ 4.5:1; errors announced in text, not colour alone; no `prompt()`, `alert()` or
   `confirm()` — confirmations are in-app dialogs.
5. **Colours only from CSS variables**, in the theme file; an open page's own styles may only reuse them, unless the
   owner asked for a new palette. Never the WTT name, logo or artwork. Another tool or company the page names is shown by
   its own logo, unaltered, with its source beside it; never as decoration, never as if it endorsed the page.
6. **No third-party requests** except Cloudflare Turnstile on the registration form and Sentry: no
   external fonts, CDNs or analytics. Self-host fonts that render every Slovak diacritic.
7. **Data access** only through the Hono typed RPC client and TanStack Query; live data through the
   shared subscription in `lib/live` (subscribe to the tables on screen, disconnect when hidden,
   poll every 3 s while the socket is down). Timers are computed from server timestamps.
8. **Public screens** never show age or sex; the player page reads its token from the query string
   and the app never puts it anywhere else (no logs, no analytics, `Referrer-Policy: no-referrer`).
9. **Frontend validation mirrors the server** (the limits in the module's spec) but is never the
   only check.
