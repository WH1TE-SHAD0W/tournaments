---
name: git-pr-summary
description: "Inspects the branch diff against main and writes a short pull request description from the skill's template.md (what changed, Closes #N, test summary, Lessons, checklist); opens the PR with gh on request."
argument-hint: "[issue number]"
disable-model-invocation: true
---

# Skill: Pull request summary (`git-pr-summary`)

1. `git log --oneline main..HEAD` and `git diff main...HEAD --stat`, then read the diff.
2. Fetch the issue (`$ARGUMENTS` or from commits/branch):
   `gh issue view N --json title,body,comments`.
3. Fill [template.md](template.md) and keep it short (when CI is scaffolded, a copy goes to
   `.github/pull_request_template.md` for GitHub's web UI; keep the two in sync):
   - **What:** 1–2 sentences. One `Closes #N` line per issue.
   - **Tests:** the actual summary line from `pnpm test` (run it; never guess).
   - **Lessons:** what the factory should learn from this branch, or "none" (ADR 0003). Never
     leave it out; the `/retro` loop reads it.
   - **Checklist:** tick only what you verified.
   - Optional, only if needed: a `## Notes` section of at most 3 bullets (risks, open decisions).
   - End with the attribution line your tool adds, if any (Claude Code: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`).
4. Inside `/build-feature`, `pr-manager` follows its own steps from here (push + create, then
   `pr-reviewer` verifies). Used on its own: show it. Only on the human's go-ahead: push the branch and run
   `gh pr create --base main --title "<conventional title>" --body-file <tmp>`, then ask
   `issue-manager` to set `status:in-review` on the issue.
