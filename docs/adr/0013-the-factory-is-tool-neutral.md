# 0013. The factory is tool-neutral: one source in `.agents/`, generated configs per coding tool

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** owner's instruction, 2026-12-14 ("make the factory provider agnostic"), issue #446

## Context
The factory (the agents, skills, path-scoped rules and guard hooks that deliver issues) was written
only in Claude Code's format under `.claude/`, with the repository's rules in `CLAUDE.md`. The owner
wants to run the same factory from other coding tools, OpenCode first, without losing the role
split (who may write code, tests, docs, issues, PRs) or the guardrails (destructive commands,
secrets, `design/` read-only, GitHub write limits). Tools differ in where they read instructions,
how they define subagents, and how they enforce limits: Claude Code runs command hooks; OpenCode
uses ordered permission rules (and plugins); Codex and others read `AGENTS.md` and Agent Skills.
Maintaining a hand-written copy per tool would drift within days.

## Decision
- **One instruction file.** `AGENTS.md` holds every repository rule and the workflow; every tool
  reads it (natively, or through an import). `CLAUDE.md` only imports `AGENTS.md` and `context.md`
  and adds Claude Code specifics.
- **One source for the factory, in `.agents/`:** `agents/*.md` with tool-neutral frontmatter
  (`tools`, `delegates`, `skills`, `shell`, `edit-guard`, `verify-on-stop`, a model tier `inherit` or
  `fast`), `skills/<id>/SKILL.md` in the Agent Skills format (a location OpenCode and Codex read
  natively), `rules/*.md` with `paths:`, and `guards/*.mjs`.
- **Guards with a neutral contract:** JSON on stdin (Claude Code's hook shape or a plain
  `{ command, path, content }`), exit 0 to allow, exit 2 with the reason on stderr to block. Any tool
  that runs command hooks can call them unchanged.
- **Generated configs, never edited by hand.** `node .agents/sync.mjs` writes `.claude/` (agents with
  their hooks, skills, rules, `settings.json`) and `.opencode/` plus `opencode.json` (subagents, a
  primary `feature-builder`, the user-invoked skills as commands, and permission rules that mirror
  each agent's guards with the hard denies repeated last). `--check` fails when a generated file is
  missing, stale or extra.
- **Parity is tested.** `node .agents/guards/selftest.mjs` runs the same cases through the guard
  scripts (both input shapes) and through the generated OpenCode rules; CI runs it with
  `sync.mjs --check`.

## Consequences
Changing an agent, skill, rule or guard means editing `.agents/` and re-running the generator; CI
rejects a hand edit of a generated file. Adding a tool is a new target in `sync.mjs`, not a fork of
the factory.

Enforcement is not equal in every tool, and the difference is recorded rather than hidden:
- Claude Code runs the guard scripts, which inspect each segment of a command line and the content
  written.
- OpenCode's permission rules are globs over the whole command and the file path. They cannot see
  file content (a secret written into a file is caught only by the guard scripts and CI), and a
  chained command that starts with an allowed prefix can slip past a role limit. The hard denies
  (destructive commands, `.env` contents) match anywhere in the command.
- Tools without hooks or permission rules (for example Codex today) get only the text in
  `AGENTS.md` and the skills. CI and the owner's merge stay the last line of defence in every tool.

The end-of-turn check (`verify-on-stop`) is a hook in Claude Code; in OpenCode it is an instruction
in the agent's prompt, because no documented event lets a plugin send the agent back to work.
OpenCode's format was taken from its V2 documentation on 2026-12-14; an older OpenCode may need the
target adjusted.

## Verification
`node .agents/guards/selftest.mjs`: 35 cases, 69 checks, 0 failed. `node .agents/sync.mjs --check`:
up to date.

## Alternatives considered
- **Keep `.claude/` as the source and translate it for other tools:** the source would keep Claude
  Code's hook wiring and tool names, so every other target would parse one vendor's format.
- **Symlink `.claude/` and `.opencode/` to one folder:** the formats differ (frontmatter, permissions,
  hooks), and symlinks break on Windows checkouts.
- **Rely on `AGENTS.md` text alone:** the guardrails would become requests, not limits.
