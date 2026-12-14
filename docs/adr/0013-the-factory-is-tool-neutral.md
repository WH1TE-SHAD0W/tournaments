# 0013. The factory is tool-neutral: one source in `factory/`, generated configs per coding tool

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** owner's instructions, 2026-12-14 ("make the factory provider agnostic"; "add" the
  Antigravity target), issue #446

## Context
The factory (the agents, skills, path-scoped rules and guard hooks that deliver issues) was written
only in Claude Code's format under `.claude/`, with the repository's rules in `CLAUDE.md`. The owner
wants to run the same factory from other coding tools (OpenCode and Antigravity first) without
losing the role split (who may write code, tests, docs, issues, PRs) or the guardrails (destructive
commands, secrets, `design/` read-only, GitHub write limits). Tools differ in where they read
instructions, how they define subagents, and how they enforce limits: Claude Code and Antigravity
run command hooks, with different input and output formats; OpenCode uses ordered permission rules;
Codex and others read `AGENTS.md` and Agent Skills. Antigravity also reads its own agents, rules and
hooks from `.agents/`, so a neutral source there would be loaded as broken Antigravity config.
Maintaining a hand-written copy per tool would drift within days.

## Decision
- **One instruction file.** `AGENTS.md` holds every repository rule and the workflow; every tool
  reads it (natively, or through an import). `CLAUDE.md` only imports `AGENTS.md` and `context.md`
  and adds Claude Code specifics.
- **One source, in `factory/`:** `agents/*.md` with tool-neutral frontmatter (`tools`, `delegates`,
  `skills`, `shell`, `edit-guard`, `verify-on-stop`, a model tier `inherit` or `fast`), `rules/*.md`
  with `paths:`, and `guards/*.mjs`. The skills' source stays in `.agents/skills/<id>/SKILL.md`, the
  Agent Skills location that OpenCode, Codex and Antigravity read as it is.
- **Guards with a neutral contract:** JSON on stdin in Claude Code's, Antigravity's or a plain
  `{ command, path, content }` shape. To block, they exit 2 with the reason on stderr, or, when the
  input is Antigravity's, print its `{ "decision": "deny" }` (or `"continue"` from a Stop hook).
- **Generated configs, never edited by hand.** `node factory/sync.mjs` writes:
  - `.claude/`: agents with their hooks, skills, rules, `settings.json`;
  - `.opencode/` and `opencode.json`: subagents, a primary `feature-builder`, the user-invoked
    skills as commands, and permission rules that mirror each agent's guards with the hard denies
    repeated last;
  - `.agents/agents/`, `.agents/rules/` (`trigger: glob`), `.agents/hooks.json` and
    `.agents/agent-hooks/<agent>.json` for Antigravity, using only tool names its documentation lists.
  `--check` fails when a generated file is missing, stale or extra.
- **Parity is tested.** `node factory/guards/selftest.mjs` runs the same cases through the guard
  scripts in Claude Code's shape, through the generated Antigravity hook files in its shape, and
  through the generated OpenCode rules; CI runs it with `sync.mjs --check`.

## Consequences
Changing an agent, rule or guard means editing `factory/` (a skill: `.agents/skills/`) and re-running
the generator; CI rejects a hand edit of a generated file. Adding a tool is a new target in
`sync.mjs`, not a fork of the factory.

Enforcement is not equal in every tool, and the difference is recorded rather than hidden:
- Claude Code runs the guard scripts, which inspect each segment of a command line and the content
  written; a failing hook blocks.
- Antigravity runs the same scripts, but ignores a workspace hook that crashes or times out instead
  of blocking. How an agent's own `hooks:` files combine with `.agents/hooks.json` is not documented.
- OpenCode's permission rules are globs over the whole command and the file path. They cannot see
  file content (a secret written into a file is caught only by the guard scripts and CI), and a
  chained command that starts with an allowed prefix can slip past a role limit. The hard denies
  (destructive commands, `.env` contents) match anywhere in the command.
- Tools without hooks or permission rules (for example Codex today) get only the text in
  `AGENTS.md` and the skills. CI and the owner's merge stay the last line of defence in every tool.

The end-of-turn check (`verify-on-stop`) is a Stop hook in Claude Code and Antigravity; in OpenCode
it is an instruction in the agent's prompt, because no documented event lets a plugin send the agent
back to work. The OpenCode format follows its V2 documentation and the Antigravity format its
documentation, both read on 2026-12-14; neither was run in the tool before this decision, and an
older version may need its target adjusted.

## Verification
`node factory/guards/selftest.mjs`: 35 cases, 104 checks, 0 failed. `node factory/sync.mjs --check`:
up to date.

## Alternatives considered
- **Keep `.claude/` as the source and translate it for other tools:** the source would keep Claude
  Code's hook wiring and tool names, so every other target would parse one vendor's format.
- **Keep the source in `.agents/`:** Antigravity reads `.agents/agents/` and `.agents/rules/` as its
  own config, and the neutral frontmatter would be loaded as invalid agents (an unknown tool name
  can hang a subagent).
- **Symlink the tool folders to one folder:** the formats differ (frontmatter, permissions, hooks),
  and symlinks break on Windows checkouts.
- **Rely on `AGENTS.md` text alone:** the guardrails would become requests, not limits.
