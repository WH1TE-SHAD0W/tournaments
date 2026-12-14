# Brainstorm log — why decisions were made

Newest first. One entry per decision session. Behaviour lives in `docs/specs/`, technical decisions
in `docs/adr/`; this log keeps the *why* that does not fit there.

## 2026-12-14 — Product Spec v0.3 imported; factory set up
Source: `handover-2026-12-14/` (Product Spec v0.3 and its summary docs).

- **Architecture decided before code.** The first event is 15 days away, with a freeze on 27
  December and no cut list, so the stack was chosen for speed of delivery with the least moving
  parts: one TypeScript codebase, one Node service, one Postgres.
- **Postgres as the only live store.** At 1 to 3 events per second, Redis adds a second place for
  state to drift from. A `NOTIFY` inside the write's transaction means an event never goes out for
  a write that did not commit (ADR 0006).
- **Self-hosting on the DkIT cluster.** Vercel + Supabase cost money every month and cap realtime
  connections (500 on Supabase Pro) for a one-day event; the cluster is available at no cost and
  Cloudflare Tunnel avoids opening inbound ports (ADR 0004).
- **Cloudflare Workers later, not now.** The tooling (Durable Objects per table, Hyperdrive to
  Postgres) is the intended end state but still settling; the event shape and the pure rules
  package are kept transport-neutral so the move is a swap of the transport (ADR 0004, ADR 0005).
- **Rejected stacks.** Next.js: heavy for an app with no search-engine needs, harder to move to
  Workers or wrap with Capacitor. Laravel: the rules would exist twice (PHP and JavaScript), and PHP
  cannot move to Workers. Flutter: a large web runtime is slow to load after a QR scan, and mobile
  would need a second UI. MySQL, SQLite, MongoDB: no built-in transactional pub/sub; SQLite allows
  one instance; MongoDB fits relational data badly (ADR 0005, ADR 0006).
- **Referees have no accounts.** About ten volunteers on one day; a shared PIN with a typed name per
  match is enough, and storing no referee records keeps personal data down (ADR 0007).
- **Only finished sets and matches are history.** Individual points are overwritten in the live
  state; keeping them would cost storage and privacy for no stated use.
- **Software factory carried over.** The agents, skills, hooks and the spec → issue → PR → owner
  merge loop were copied from another project of the owner's and retargeted to this stack
  (`docs/specs/factory.md`). Every requirement starts as `accepted`; nothing is built yet.
- **Disagreements found while importing** (spec v0.3 against its summary docs) were not settled;
  they are `context.md` §8 items 12–14.
