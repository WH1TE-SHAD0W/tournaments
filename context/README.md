# context/ — the record of intent

`context.md` (repository root) is the owner's statement of what the app is and why. This folder
keeps the material it was built from, so a later reader can see what was decided and when.

| Path | What it is |
|---|---|
| `handover-2026-12-14/` | The documents handed over on 14 December 2026, kept **verbatim**: Product Spec v0.3 (converted from the Word file to Markdown), the seven summary docs (`01`–`06`, `decisions.md`) and the original `CLAUDE.md` for Claude Code. Never edit them; a change of mind goes into `context.md`, a spec or an ADR. |
| `brainstorm-log.md` | Why each decision was made, newest first. |

Where these files and `docs/specs/` disagree, the spec decides the behaviour (ADR 0002).
