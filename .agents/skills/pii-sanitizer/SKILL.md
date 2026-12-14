---
name: pii-sanitizer
description: "Privacy rules and the standard TypeScript redaction helper for the tournament app: keep player data (names, ages, sex, phone, email, personal-link tokens) and secrets (registration key, referee PIN) out of logs, errors, Sentry and third parties; redact emails and phone numbers from any free text that must be logged; synthetic data in tests. Use when writing logging, error handling, Sentry set-up, validation of free-text input, or test fixtures."
---

# Skill: PII sanitizer (`pii-sanitizer`)

GDPR applies and some players are minors (`context.md` §6, ADR 0009, `docs/specs/privacy.md`).
Player names are public on the dashboard, but they still never go into logs or error reports.

## Rules
1. **Never log** player names, ages, sex, phone numbers, emails, personal-link tokens, the
   registration key, the referee PIN, cookies or query strings. Log ids and outcomes instead:
   `player.registered id=42`, `match.tap match=17 seq=33 ok`.
2. **Errors are codes** to the client (`{ "error": "invalid_age", "field": "age" }`); never echo the
   input back.
3. If free text *must* reach a log, pass it through `redact()` first.
4. **Sentry** (PLT-006): `beforeSend` drops request bodies, cookies and query strings and runs
   `redact()` on messages; never attach user objects with names.
5. **No other third parties:** only Cloudflare Turnstile (registration) and Sentry. No external
   fonts, CDNs or analytics.
6. **Tests, fixtures, docs, issues, PRs and commits use synthetic data**: the Slovak sample names in
   `docs/05-slovak.md`, emails under `example.test`, generated tokens. Never a real player.

## Standard helper — `apps/server/src/lib/redact.ts` (create on first use)

```ts
const EMAIL = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const TOKEN = /([?&](t|token)=)[^&\s]+/gi;

/** Mask personal identifiers and secrets in free text before it is logged. */
export function redact(input: string): string {
  return input
    .replace(TOKEN, "$1[redacted]")
    .replace(EMAIL, "[redacted-email]")
    .replace(PHONE, "[redacted-phone]");
}
```

Keep it runtime-neutral (no `node:*` imports) so the SPA's Sentry set-up can use the same function.
Cover it with tests: an email, a phone number with spaces, a `?token=` URL, Slovak diacritics left
intact.
