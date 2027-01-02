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
  scripts/*.mjs           ticket gathering, CI checks, checks of a built page, test record, roadmap refresh, code graph
  taste.md                what the owner liked and disliked in pages the factory made
  blender/                what every Blender scene needs (light, camera, materials, baked light, models)
  project.json            this project's name, language, held issues and stale names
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
| `delegates` | agents it may start | `Agent(...)` | `mode: primary`, `subagent` rules | `invoke_subagent` and a line in the prompt naming them |
| `skills` | skills to load first | `skills:` | a line in the prompt | `skills:` paths |
| `shell` | guard mode: `gh-readonly`, `readonly`, `no-merge` | `bash-guard.mjs <mode>` hook | shell permission rules | `bash-guard.mjs <mode>` in the agent's hooks file |
| `edit-guard` | `design` (never write `design/`) | `design-guard` hook | edit permission rules | the same guard in the agent's hooks file |
| `verify-on-stop` | typecheck and test before finishing | Stop hook | an instruction in the prompt | Stop hook (`decision: continue`) |
| `model` | `inherit`, `fast` or `opus` | `inherit` / `sonnet` / `opus` | the session's model | `inherit` / `flash` / `inherit` |

## Enforcement per tool

| Limit | Claude Code | Antigravity | OpenCode | Other tools (Codex, …) |
|---|---|---|---|---|
| Destructive commands, `.env` contents | guard scripts | guard scripts (fail open) | permission rules | `AGENTS.md` text |
| One `Co-Authored-By:` commit trailer | guard script on the message | guard script on the message (fail open) | not expressible | implement skill text |
| Per-agent shell and GitHub limits | guard scripts, per command segment | guard scripts, per command segment (fail open) | permission rules over the whole command | `AGENTS.md` text |
| `design/` read-only | guard scripts | guard scripts (fail open) | permission rules | `AGENTS.md` text |
| No real secret written into a file | guard script on content | guard script on content (fail open) | not expressible; CI only | CI |
| Advice to ask the code graph before searching (never blocks) | guard script | `AGENTS.md` text | `AGENTS.md` text | `AGENTS.md` text |
| Typecheck and tests before finishing | Stop hook | Stop hook | prompt instruction | `AGENTS.md` §4 |

"Fail open": Antigravity ignores a workspace hook that crashes or times out instead of blocking the
call. A guard that runs gives the same answer as in Claude Code.

The guard scripts are the reference. `node factory/guards/selftest.mjs` runs the same cases through
them in Claude Code's and Antigravity's input shapes (Antigravity through the generated hook files),
and through the generated OpenCode rules. Add a case there with every guard change.

## The code graph

`graphify-out/` is a map of the repository that agents ask before they search broadly (FAC-017, ADR 0004): the
`graphify` skill says how. `.github/workflows/graph-refresh.yml` rebuilds it after each push to `main` with
`factory/scripts/graph.mjs` and commits it there; pull requests never change it. A cloud session installs the pinned
Graphify itself. The version is pinned at the top of `graph.mjs`.

## Updating the factory

These files come from the software factory, a repository of its own. `factory/import.json` holds the version and the hash of
each file as it was offered; `factory/project.json` holds this project's answers. To update, run the factory repository's
`import.mjs` on a clean branch of this one: files this project never changed are updated, and a new version of a changed
file lands in `.factory-new/` to merge by hand.

## Typical flow (any tool)

0. New behaviour: `builder` drafts the requirements in `docs/specs/` (`spec` skill), and you merge the spec PR.
1. `/ticket add a search box to the menu page`: a draft, you approve, the issue is filed. Say "the look is open" when it should have its own design.
2. `/build-feature 12`: gather, `builder` or `designer`, `reviewer`, PR, report. An open look takes more spawns: a reader, a stranger, a finisher, the code review. `/batch-issues` for many. Or run `orchestrator` as the main agent
   (Claude Code: `claude --agent orchestrator`; OpenCode and Antigravity: pick it as the agent) and give it the issue numbers.
3. `/git-commit 12`, then `/git-pr-summary 12`: a PR with `Closes #12` and a **Lessons** section.
4. When a roadmap wave closes: `/retro <wave>` files the lessons, you approve them, and `builder`
   fixes each in its own PR.

Parallel batches are capped at 4–6 non-overlapping issues (never >1 PR adding dependencies or touching shared hot files in parallel), with mechanical work routed to `fast` (`flash`/`sonnet`); see `docs/workflow.md`.

How the manager session runs many tracks at once (merge modes, sequence sizes, model sizing): `factory/manager-runbook.md`.

## Origin

Translated from the Copilot structure of the *AI Agent Engineering Workshop*, carried over from the
owner's earlier project and retargeted to this app on 2026-12-14, then made tool-neutral (ADR 0013).
