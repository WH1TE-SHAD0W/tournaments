# Docs

| Page | What it holds |
|---|---|
| [specs/](specs/README.md) | **The requirements**: one living spec per module with numbered IDs (ADR 0002). Where anything else disagrees, the spec decides. |
| [adr/](adr/README.md) | Binding technical and process decisions, with the alternatives rejected. |
| [roadmap.md](roadmap.md) | Waves from 14 to 29 December, which requirements each delivers, retros. |
| [architecture.md](architecture.md) | As built: repository layout, server modules, every route and who may call it, a tap end to end, the event shape. |
| [data-model.md](data-model.md) | The schema as built: every table, column, stored value and index, and which columns hold personal data and when they are removed. |
| [development.md](development.md) | Running, checking, environments, event-day operations, approvals. |
| [runbooks/](runbooks/README.md) | Step-by-step pages the owner follows by hand, such as setting up the servers, Cloudflare and secrets. |
| [workflow.md](workflow.md) | The owner's side of issue → branch → PR → merge. |
| [guide/](guide/README.md) | How to use each module, written as features land. |
| `graphify-out/` | A generated map of the code and docs: open `graph.html` in a browser, or read `GRAPH_REPORT.md` (FAC-017). CI writes it; it appears after the first push to `main`. |
| [../design/v0/](../design/v0/README.md) | The owner's v0 screen designs: the source of the app's look (ADRs 0012, 0015). |
| [01-rules.md](01-rules.md) | Background: rules and algorithms (match format, divisions, groups, Berger tables, standings, brackets, queues). |
| [02-flows.md](02-flows.md) | Background: roles, screens and flows. |
| [03-data-and-api.md](03-data-and-api.md) | Background: planned entities, actions, public reads, privacy, exports. |
| [04-live-system.md](04-live-system.md) | Background: live scoring over Postgres events and WebSockets. |
| [05-slovak.md](05-slovak.md) | Background: language rules and the glossary. |

The `01`–`05` pages were imported verbatim from the 14 December hand-over (the originals are in
`context/handover-2026-12-14/`). Intent is `context.md` at the repository root.
