---
paths:
  - "packages/rules/**"
---

# Rules package guardrails (pure functions)

`packages/rules` holds every tournament rule (RUL-*), imported by both the server and the phone
(ADR 0005).

1. **Pure.** No I/O, no database, no network, no `Date.now()` or `new Date()` (take times as
   arguments), no `Math.random()` (take a seeded generator as an argument), no globals, no imports
   from `apps/`. Same input, same output.
2. **Runtime-neutral.** No `node:*` imports and no DOM: it runs in Node, the browser and, later,
   Cloudflare Workers.
3. **Typed inputs and outputs**, exported from the package's `index.ts`. Invalid input returns a
   typed error result with a reason; it never throws for an expected rule violation.
4. **Tests from the worked examples** in `docs/01-rules.md` and the spec, named with the requirement
   ID (`it("RUL-004 AC2: group of 4 round 1 is 1-4 and 2-3")`). Property checks for invariants
   (every pair meets once; nobody plays twice in a round; sizes differ by at most one).
5. No user-facing text: return codes and data; the SPA translates.
