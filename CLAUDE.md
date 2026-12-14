# tournaments — Claude Code entry point

The repository's instructions are tool-neutral and live in `AGENTS.md` (ADR 0013); `context.md` is
the intent. Both are imported here.

@AGENTS.md
@context.md

## Claude Code specifics
- `.claude/agents/`, `.claude/skills/`, `.claude/rules/` and `.claude/settings.json` are generated
  from `.agents/` by `node .agents/sync.mjs`. Never edit them; edit `.agents/` and re-run it.
- The hooks in `.claude/settings.json` and the agents' frontmatter run the guard scripts in
  `.agents/guards/`.
