# Table tennis tournament app

A phone-first web app that runs a one-day table tennis tournament: players register by QR code,
referees score by tapping on their phones, admins run everything, and a live dashboard with a TV
mode shows every table, the group standings and the playoff bracket. The whole UI is in Slovak.
The app name and logo are still open (`context.md` §8 item 7).

First event: **29 December 2026**, Slovakia, about 70 players. Code freeze 27 December.

- What and why: [`context.md`](context.md)
- Requirements: [`docs/specs/`](docs/specs/README.md) · Plan: [`docs/roadmap.md`](docs/roadmap.md) ·
  Decisions: [`docs/adr/`](docs/adr/README.md) · All docs: [`docs/`](docs/README.md)
- How work is done here: [`AGENTS.md`](AGENTS.md), [`docs/workflow.md`](docs/workflow.md)

## Stack
pnpm monorepo, TypeScript: React SPA (Vite, TanStack Router and Query, Tailwind, shadcn/ui,
i18next) · Hono on Node with WebSockets · PostgreSQL with Drizzle, live events by `LISTEN/NOTIFY` ·
pure rules in `packages/rules` · Docker Compose behind Cloudflare Tunnel.

## What it can do
Nothing yet: the scaffold is wave 1. Each delivered requirement is listed here by module and ID
(FAC-005).

## Quick start
Arrives with the scaffold: [`docs/guide/quick-start.md`](docs/guide/README.md).
