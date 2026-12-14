---
paths:
  - "apps/web/src/**"
---

# Frontend guardrails (React SPA, Vite, TanStack, Tailwind + shadcn/ui, i18next)

The interface is Slovak, phone-first, with a TV mode for a 1920×1080 projector. Colours come from
the theme file (PLT-012).

1. **No hard-coded user-facing text** (ADR 0008): every string through `t()` with a key in
   `locales/sk/`; plurals with i18next plural forms; dates and numbers with `Intl` for `sk-SK`.
2. **Render user content as text** through React's escaping. Never `dangerouslySetInnerHTML`,
   `innerHTML` or `insertAdjacentHTML` with user data.
3. **Phone first:** tap targets at least 44×44 CSS pixels; the referee's scoring panels fill the
   screen; no hover-only actions. **TV mode:** large type, high contrast, no controls.
4. **Accessibility:** every input has a visible label or `aria-label`; visible focus styles; colour
   contrast ≥ 4.5:1; errors announced in text, not colour alone; no `prompt()`, `alert()` or
   `confirm()` — confirmations are in-app dialogs.
5. **Colours only from CSS variables** in the theme file; never the WTT name, logo or artwork.
6. **No third-party requests** except Cloudflare Turnstile on the registration form and Sentry: no
   external fonts, CDNs or analytics. Self-host fonts that render every Slovak diacritic.
7. **Data access** only through the Hono typed RPC client and TanStack Query; live data through the
   shared subscription in `lib/live` (subscribe to the tables on screen, disconnect when hidden,
   poll every 3 s while the socket is down). Timers are computed from server timestamps.
8. **Public screens** never show age or sex; the player page reads its token from the query string
   and the app never puts it anywhere else (no logs, no analytics, `Referrer-Policy: no-referrer`).
9. **Frontend validation mirrors the server** (the limits in the module's spec) but is never the
   only check.
