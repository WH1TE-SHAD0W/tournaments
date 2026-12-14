---
paths:
  - "apps/server/src/**"
---

# Server guardrails (Hono on Node, Drizzle, Postgres)

When modifying or generating code in `apps/server/src/`:

1. **Layout** (ADR 0011). One folder per module, `modules/<module>/` with `routes.ts`, `service.ts`,
   `schema.ts`, `validation.ts`. Routes validate and call the service; services hold the logic and
   are the only place that queries; a module uses another only through its `service.ts`. Shared
   infrastructure lives in `lib/`.
2. **Rules come from `packages/rules`** (ADR 0005). Scoring, serve, fixtures, ranking, brackets and
   queue dealing are called, never re-implemented here.
3. **Validate every input** with zod and the limits the module's spec states. Reject with `400` and
   `{ "error": "<code>", "field": "<name>" }`; never echo the input back; never send prose (the SPA
   translates codes, ADR 0008).
4. **Status codes:** `201` create, `200` read and update, `400` invalid input, `401` no valid
   session or cookie, `403` not allowed (closed registration window, wrong key), `404` unknown id or
   token, `409` stale version, out-of-order tap, lock held by another device, `429` rate limited.
5. **Mutations** (PLT-001): carry a request id (a repeat returns the first result) and, for a match,
   its version; write an audit entry in the same transaction.
6. **Live path** (ADR 0006, LIV-001, LIV-007): a tap updates `LiveMatchState` and sends `NOTIFY` on
   the table's channel with the next per-table sequence number in one transaction. Finishing a set
   or match writes its rows, the audit entry and the queue move-up before the events. No in-memory
   state that another instance would need.
7. **Who may call what** (`docs/architecture.md`): admin routes need a Better Auth session with role
   `admin`; referee routes need the signed cookie with the current PIN version; a public route exists
   only if a spec requirement asks for it, returns public fields only (PRV-001) and is rate-limited.
8. **Secrets:** tokens, the registration key and the PIN are compared by hash; never stored, logged
   or returned in clear. Every response sends `Referrer-Policy: no-referrer`.
9. **Privacy and observability:** never log player names, ages, contact details, tokens or the PIN;
   log ids and outcomes. Use `redact()` from the `pii-sanitizer` skill for any free text that must be
   logged; Sentry's `beforeSend` strips names, tokens and query strings.
10. **Testing obligation:** one test per acceptance item, naming the requirement ID, against a real
    Postgres with synthetic data (written by `tester`).
