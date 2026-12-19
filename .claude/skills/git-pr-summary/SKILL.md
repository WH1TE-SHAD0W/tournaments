---
name: git-pr-summary
description: "Inspects the branch diff against main and writes the pull request description from the skill's template.md (Problem, Approach, Tests, Risk, Exclusions, Questions, Lessons, Closes #N); opens the PR with gh on request."
argument-hint: "[issue number]"
disable-model-invocation: true
---

# Skill: Pull request summary (`git-pr-summary`)

1. `git log --oneline main..HEAD` and `git diff main...HEAD --stat`, then read the diff.
2. Fetch the issue (`$ARGUMENTS` or from commits/branch):
   `gh issue view N --json title,body,comments`.
3. Fill [template.md](template.md): every section, in its order (a copy is
   `.github/pull_request_template.md` for GitHub's web UI; keep the two in sync):
   - **Problem:** what the issue asks, in one or two sentences.
   - **Approach:** what changed and why, files touched, and **Decisions taken** (FAC-012).
   - **Tests:** one line per requirement ID the issue cites → the test that names it, and the
     actual summary line (run it; never guess). Docs-only: say so and quote the check you ran.
   - **Risk**, **Exclusions**, **Questions:** as the template says ("none" where there are none).
   - **Lessons:** what the factory should learn from this branch, or "none" (ADR 0003). Never
     leave it out; the `/retro` loop reads it.
   - **Closing line:** one `Closes #N` per issue the branch delivers. A `docs/<N>-…` branch
     whose issue must stay open (an epic, a feature whose code comes later) ends `Refs #<N>` for
     that same N instead; the `pr-body` check (FAC-013 item 2) accepts nothing else.
   - End with the attribution line your tool adds, if any (Claude Code: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`).
4. Inside `/build-feature`, `pr-manager` follows its own steps from here (push + create, then
   `pr-reviewer` verifies). Used on its own: show it. Only on the human's go-ahead: push the branch and run
   `gh pr create --base main --title "<conventional title>" --body-file <tmp>`, then ask
   `issue-manager` to set `status:in-review` on the issue.
