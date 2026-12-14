# 0005. One pnpm TypeScript monorepo: React SPA, Hono on Node, and a pure rules package

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** Product Spec v0.3 §17.2, §17.8; `context/handover-2026-12-14/CLAUDE.md`

## Context
The same tournament rules (scoring, serve, Berger tables, ranking, brackets, queue dealing) must run
on the referee's phone (offline taps, prompts) and on the server (the authority). The app must load
fast after a QR scan, be a PWA, and later move to Workers or be wrapped with Capacitor.

## Decision
A pnpm monorepo, TypeScript everywhere:
- `apps/web`: React single-page app built with Vite, TanStack Router (typed query params) and
  TanStack Query, Tailwind + shadcn/ui, i18next + react-i18next (Slovak default). A PWA.
- `apps/server`: Hono on Node, zod validation, Hono's typed RPC client, WebSockets; serves the built
  SPA. One process, no state of its own.
- `packages/rules`: pure functions only, shared by phone and server, unit-tested from the worked
  examples in `docs/01-rules.md`.

## Consequences
One language and one set of types end to end; the rules exist once. Everything rule-like must stay
pure (no I/O, clock or unseeded randomness) or it cannot be shared. No server-side rendering, which
is fine: there are no search-engine needs.

## Verification
No test result was provided.

## Alternatives considered
- **Next.js:** heavy for an app with no search-engine needs; harder to move to Workers or wrap with
  Capacitor.
- **Laravel:** the rules would exist twice (PHP and JavaScript), and PHP cannot move to Workers.
- **Flutter:** a large web runtime is slow to load after a QR scan, and mobile would need a second UI.
