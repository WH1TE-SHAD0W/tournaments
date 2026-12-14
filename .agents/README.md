# .agents/: the factory, written once for every coding tool

The source of the software factory (ADR 0013): the agents, skills, path rules and guards that
deliver issues. The full description is `docs/specs/factory.md`; the rules every agent follows are
in `/AGENTS.md`.

**Edit here, then run `node .agents/sync.mjs`.** It writes each tool's config; never edit those by
hand (CI runs `node .agents/sync.mjs --check` and fails on drift).

## Layout

```
AGENTS.md                 the instructions for every tool (CLAUDE.md only imports it)
.agents/
  agents/*.md             the roles, with tool-neutral frontmatter (below)
  skills/<id>/SKILL.md    Agent Skills; OpenCode and Codex read this folder natively
  rules/*.md              path-scoped instructions (`paths:`)
  guards/*.mjs            the guard scripts, and selftest.mjs
  sync.mjs                the generator
generated:
  .claude/                agents (with hooks), skills, rules, settings.json   Claude Code
  .opencode/ opencode.json  agents, commands, permission rules               OpenCode
```

`.claude/settings.local.json` and `.claude/worktrees/` stay personal and git-ignored.

## Agent frontmatter

| Field | Meaning | Claude Code | OpenCode |
|---|---|---|---|
| `tools` | `read`, `write`, `edit`, `shell`, `web`, `skills` | tool list | permission rules (`edit`, `shell`, `webfetch`, `skill` denied when absent) |
| `delegates` | agents it may start; it has no other tools | `Agent(...)` | `mode: primary`, `subagent` rules |
| `skills` | skills to load first | `skills:` | a line in the prompt |
| `shell` | guard mode: `gh-readonly`, `readonly`, `docs-writer`, `pr-writer`, `pr-review` | `bash-guard.mjs <mode>` hook | shell permission rules |
| `edit-guard` | `design` (never write `design/`) or `temp-only` | `design-guard` / `tmp-write-guard` hook | edit permission rules |
| `verify-on-stop` | typecheck and test before finishing | `verify-on-stop` Stop hook | an instruction in the prompt |
| `model` | `inherit` or `fast` | `inherit` / `sonnet` | the session's model |

## Enforcement per tool

| Limit | Claude Code | OpenCode | Other tools (Codex, …) |
|---|---|---|---|
| Destructive commands, `.env` contents | guard scripts | permission rules | `AGENTS.md` text |
| Per-agent shell and GitHub limits | guard scripts, per command segment | permission rules over the whole command | `AGENTS.md` text |
| `design/` read-only, temp-only writes | guard scripts | permission rules | `AGENTS.md` text |
| No real secret written into a file | guard script on content | not expressible; CI only | CI |
| Typecheck and tests before finishing | Stop hook | prompt instruction | `AGENTS.md` §4 |

The guard scripts are the reference. `node .agents/guards/selftest.mjs` runs the same cases through
them and through the generated OpenCode rules. Add a case there with every guard change.

## Typical flow (any tool)

0. New behaviour: `spec-writer` drafts the requirements in `docs/specs/`, and you merge the spec PR.
1. `/ticket add a search box to the menu page`: issue-manager drafts, you approve, the issue is filed.
2. `/build-feature 12`: gather, developer, tester, documenter, reviewer, PR, PR check, report. Or run
   `feature-builder` as the main agent (Claude Code: `claude --agent feature-builder`; OpenCode: pick
   it as the primary agent) and give it the issue number.
3. `/git-commit 12`, then `/git-pr-summary 12`: a PR with `Closes #12` and a **Lessons** section.
4. When a roadmap wave closes: `/retro <wave>` files the lessons, you approve them, and the steward
   opens fix PRs.

## Origin

Translated from the Copilot structure of the *AI Agent Engineering Workshop*, carried over from the
owner's earlier project and retargeted to this app on 2026-12-14, then made tool-neutral (ADR 0013).
