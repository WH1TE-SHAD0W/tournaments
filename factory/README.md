# factory/: the factory, written once for every coding tool

The source of the software factory (ADR 0013): the agents, path rules and guards that deliver
issues. The skills' source is `.agents/skills/`, the Agent Skills folder that OpenCode, Codex and
Antigravity read as it is. The full description is `docs/specs/factory.md`; the rules every agent
follows are in `/AGENTS.md`.

**Edit here (or in `.agents/skills/`), then run `node factory/sync.mjs`.** It writes each tool's
config; never edit those by hand (CI runs `node factory/sync.mjs --check` and fails on drift).

## Layout

```
AGENTS.md                 the instructions for every tool (CLAUDE.md only imports it)
factory/
  agents/*.md             the roles, with tool-neutral frontmatter (below)
  rules/*.md              path-scoped instructions (`paths:`)
  guards/*.mjs            the guard scripts, and selftest.mjs
  graphify/               the pinned Graphify version and its hashes (code graph, ADR 0018)
  sync.mjs                the generator
.agents/skills/<id>/      Agent Skills (source, read natively by OpenCode, Codex, Antigravity)
generated:
  .claude/                  agents (with hooks), skills, rules, settings.json           Claude Code
  .opencode/ opencode.json  agents, commands, permission rules                          OpenCode
  .agents/agents/ rules/ agent-hooks/ hooks.json   agents, rules, hooks                 Antigravity
```

`.claude/settings.local.json` and `.claude/worktrees/` stay personal and git-ignored.

## Agent frontmatter

| Field | Meaning | Claude Code | OpenCode | Antigravity |
|---|---|---|---|---|
| `tools` | `read`, `write`, `edit`, `shell`, `web`, `skills` | tool list | permission rules (`edit`, `shell`, `webfetch`, `skill` denied when absent) | `tools:` allowlist (`read_file`, `write_file`, `edit_file`, `run_command`, `search_web`) |
| `delegates` | agents it may start; it has no other tools | `Agent(...)` | `mode: primary`, `subagent` rules | `invoke_subagent` and a line in the prompt naming them |
| `skills` | skills to load first | `skills:` | a line in the prompt | `skills:` paths |
| `shell` | guard mode: `gh-readonly`, `readonly`, `docs-writer`, `pr-writer`, `pr-review` | `bash-guard.mjs <mode>` hook | shell permission rules | `bash-guard.mjs <mode>` in the agent's hooks file |
| `edit-guard` | `design` (never write `design/`) or `temp-only` | `design-guard` / `tmp-write-guard` hook | edit permission rules | the same guard in the agent's hooks file |
| `verify-on-stop` | typecheck and test before finishing | Stop hook | an instruction in the prompt | Stop hook (`decision: continue`) |
| `model` | `inherit`, `fast` or `opus` | `inherit` / `sonnet` / `opus` | the session's model | `inherit` / `flash` / `inherit` |

## Enforcement per tool

| Limit | Claude Code | Antigravity | OpenCode | Other tools (Codex, …) |
|---|---|---|---|---|
| Destructive commands, `.env` contents | guard scripts | guard scripts (fail open) | permission rules | `AGENTS.md` text |
| One `Co-Authored-By:` commit trailer | guard script on the message | guard script on the message (fail open) | not expressible | implement skill text |
| Per-agent shell and GitHub limits | guard scripts, per command segment | guard scripts, per command segment (fail open) | permission rules over the whole command | `AGENTS.md` text |
| `design/` read-only, temp-only writes | guard scripts | guard scripts (fail open) | permission rules | `AGENTS.md` text |
| No real secret written into a file | guard script on content | guard script on content (fail open) | not expressible; CI only | CI |
| Hint to ask the code graph before a search (advice, never blocks) | hook, once per session | `AGENTS.md` text | `AGENTS.md` text | `AGENTS.md` text |
| Typecheck and tests before finishing | Stop hook | Stop hook | prompt instruction | `AGENTS.md` §4 |

"Fail open": Antigravity ignores a workspace hook that crashes or times out instead of blocking the
call. A guard that runs gives the same answer as in Claude Code.

The guard scripts are the reference. `node factory/guards/selftest.mjs` runs the same cases through
them in Claude Code's and Antigravity's input shapes (Antigravity through the generated hook files),
and through the generated OpenCode rules. Add a case there with every guard change.

## The code graph

`graphify-out/` is a graph of the repository's code that agents ask before they search broadly
(FAC-017, ADR 0018): the `graphify` skill says how. `.github/workflows/code-graph.yml` rebuilds it after
each push to `main` with `factory/scripts/code-graph.mjs` and commits it there; pull requests never
change it. A cloud session installs the pinned Graphify itself (`code-graph.mjs --install`, run by
Claude Code's `SessionStart` hook; OpenCode and Antigravity have no session-start event). To move to another Graphify version, change `graphify/requirements.in` and the version in
the skill, then regenerate the hashes:

```bash
uv pip compile --generate-hashes --universal --python-version 3.13 --no-header \
  factory/graphify/requirements.in -o factory/graphify/requirements.txt
```

## Typical flow (any tool)

0. New behaviour: `spec-writer` drafts the requirements in `docs/specs/`, and you merge the spec PR.
1. `/ticket add a search box to the menu page`: issue-manager drafts, you approve, the issue is filed.
2. `/build-feature 12`: gather, developer, tester, documenter, reviewer, PR, PR check, report. Or run
   `feature-builder` as the main agent (Claude Code: `claude --agent feature-builder`; OpenCode and
   Antigravity: pick it as the agent) and give it the issue number.
3. `/git-commit 12`, then `/git-pr-summary 12`: a PR with `Closes #12` and a **Lessons** section.
4. When a roadmap wave closes: `/retro <wave>` files the lessons, you approve them, and the steward
   opens fix PRs.

Parallel batches are capped at 4–6 non-overlapping issues (never >1 PR adding dependencies or touching shared hot files in parallel), with mechanical work routed to `fast` (`flash`/`sonnet`); see `docs/workflow.md`.

How the manager session runs many tracks at once (merge modes, sequence sizes, model sizing): `factory/manager-runbook.md`.

## Origin

Translated from the Copilot structure of the *AI Agent Engineering Workshop*, carried over from the
owner's earlier project and retargeted to this app on 2026-12-14, then made tool-neutral (ADR 0013).
