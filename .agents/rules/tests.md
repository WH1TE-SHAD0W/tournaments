---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "e2e/**"
  - "load/**"
---

# Test guardrails

1. `packages/rules`: Vitest unit tests from the worked examples in `docs/01-rules.md`.
   `apps/server`: Vitest against a real Postgres with the migrations applied (`pnpm db:up` locally, a
   service container in CI); test through the service or the route, never a mocked database.
   Screens: Playwright in WebKit at phone (390×844) and TV (1920×1080) size in `e2e/`.
2. Name the requirement ID from `docs/specs/` in each test (`it("RUL-004 AC2: nobody plays twice
   in a round")`), at least one `it` per acceptance item of each requirement delivered (ADR 0002).
3. **Synthetic data only**: the Slovak sample names in `docs/05-slovak.md`, `example.test` emails,
   generated tokens and keys. Never a real player's name, age or contact details.
4. Each test builds its own tournament and records; no shared mutable state, no network beyond the
   local Postgres.
5. Cover the boundary values the spec states (exactly-at and one-over limits), the error statuses,
   diacritics (`Kováčová`, search for `Kovac`), and for public endpoints that no age, sex, contact
   details or hashes are returned.
6. Live tests check the transaction: no event when the write rolls back; events in sequence order.
