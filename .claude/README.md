# .claude/ — Claude Code setup

Translated from the Copilot structure of the *AI Agent Engineering Workshop* (`.github/` there), then
carried over from the owner's earlier project and retargeted to this app on 2026-12-14. The full
description of the factory is `docs/specs/factory.md`.

## Map: Copilot → Claude Code

| Workshop (Copilot) | Here (Claude Code) | Notes |
|---|---|---|
| `.github/copilot-instructions.md` | `/CLAUDE.md` | Always loaded |
| `.github/instructions/reviews.instructions.md` (`applyTo:`) | `.claude/rules/*.md` (`paths:`) | Loaded only when matching files are touched: `server`, `rules-package`, `migrations`, `web`, `tests` |
| `.github/agents/developer.agent.md` | `agents/developer.md` | Scope: `packages/rules`, `apps/server`, `apps/web` source |
| `.github/agents/tester.agent.md` | `agents/tester.md` | xUnit → Vitest |
| `.github/agents/documenter.agent.md` | `agents/documenter.md` | "no execute tool" → read-only shell hook |
| `.github/agents/reviewer.agent.md` | `agents/reviewer.md` | No Edit/Write + read-only shell hook |
| `.github/agents/feature-builder.agent.md` | `agents/feature-builder.md` + `skills/build-feature` | `tools: Agent(...)` works when run as main agent; the skill runs the same loop from any session |
| *(new)* | `agents/issue-manager.md` + `skills/github-issues`, `skills/ticket` | The only agent that writes to GitHub Issues |
| *(new)* | `agents/spec-writer.md` | Owns `docs/specs/`: the living module specs (ADR 0002) |
| *(new)* | `skills/feature-breakdown` | Feature → epic + tasks: the owner's questions, spec PR, tasks citing IDs, blocked-by links, roadmap |
| *(new)* | `agents/factory-steward.md` + `skills/retro` | The learning loop (ADR 0003): Lessons → `factory:lesson` issues → fix PRs |
| `github-issues-readonly` / `github-repos-readonly` MCP | `gh` CLI + `hooks/bash-guard.mjs gh-readonly` | Read-only enforced per agent in frontmatter `hooks:` |
| `.github/skills/adr` | `skills/adr` | |
| `.github/skills/git-commit` | `skills/git-commit` | `/git-commit` |
| `.github/skills/git-pr-summary` | `skills/git-pr-summary` | `/git-pr-summary` |
| `.github/skills/pii-sanitizer` | `skills/pii-sanitizer` | C# regex → TypeScript `redact()` |
| `.github/hooks/guardrails.json` `preToolUse` | `settings.json` → `PreToolUse` → `hooks/block-dangerous-commands.mjs` | One Node script replaces the `.sh` + `.ps1` pair |
| *(new)* | `settings.json` → `PreToolUse` → `hooks/secrets-guard.mjs` | Keeps `.env` contents and real-looking secrets out of output and commits (FAC-016) |
| `.github/hooks/guardrails.json` `agentStop` (`dotnet test`) | `settings.json` `Stop` + developer/tester frontmatter `Stop` → `hooks/verify-on-stop.mjs` | `pnpm typecheck` + `pnpm test` when `apps/` or `packages/` changed and the workspace is scaffolded; exits 2 on failure |
| `.vscode/mcp.json` | — | Not needed: `gh` is already authenticated |

## Layout

```
CLAUDE.md                     repository instructions (root)
.claude/
  settings.json               shared permissions + hooks (commit this)
  settings.local.json         your personal overrides (git-ignored)
  agents/                     subagents
  skills/                     /ticket /build-feature /git-commit /git-pr-summary /adr + background skills
  rules/                      path-scoped instructions
  hooks/                      Node hook scripts
context/                      the hand-over and brainstorm record (intent is `context.md`)
design/v0/                    the owner's v0 screen designs; agents port, never design (ADR 0012)
docs/                         how it works + ADRs
```

## Typical flow

0. New behaviour: `spec-writer` drafts the requirements in `docs/specs/` → you merge the spec PR.
1. `/ticket add a search box to the menu page` → issue-manager drafts → you approve → issue filed.
2. `/build-feature 12` → gather → developer → tester → documenter → reviewer → report.
   (Or `claude --agent feature-builder` and give it the issue number.)
3. `/git-commit 12` → `/git-pr-summary 12` → PR with `Closes #12` and a **Lessons** section.
4. When a roadmap wave closes: `/retro <wave>` → lessons filed → you approve → steward fix PRs.
