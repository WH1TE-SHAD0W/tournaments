# 0008. The whole UI is Slovak, with every string in i18next translation files

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** Product Spec v0.3 §16; `docs/05-slovak.md`

## Context
The event is in Slovakia; every screen, message, date, number format and export must be Slovak, and
other languages may follow (an English switch on the registration form is `context.md` §8 item 6).

## Decision
All user-facing text lives in i18next translation files with Slovak (`sk`) as the default, in
`apps/web/src/locales/sk/`. No component or server response contains prose: the server answers with
error codes that the SPA translates. Slovak plural forms (1 / 2–4 / 5+) are handled by the library;
dates and numbers are formatted with `Intl` for `sk-SK`. Names sort with `Intl.Collator('sk')` and
ICU collation in Postgres; search ignores diacritics through `unaccent`.

## Consequences
Adding a language is adding files. A hard-coded string is a review blocker. Glossary terms in
`docs/05-slovak.md` are used consistently and still need a native speaker's check.

## Verification
No test result was provided.

## Alternatives considered
- **Strings inline, translate later:** there is no later before the event; every string would be
  touched twice.
