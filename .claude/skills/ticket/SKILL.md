---
name: ticket
description: "Draft and (after confirmation) file a GitHub issue (feature, bug, chore or epic) from a one-line idea or an epic's tasks in docs/roadmap.md, following the github-issues skill."
argument-hint: "<idea, bug description, or epic number like #57>"
disable-model-invocation: true
---

# /ticket: turn an idea into a GitHub issue

Input: `$ARGUMENTS`

1. Draft the full issue yourself (type, title, labels, milestone, body per the `github-issues` skill), citing requirement IDs from `docs/specs/`. If the input is an epic number, draft its child issues from the epic's spec and
   `docs/roadmap.md`. For something people see, ask whether its look is open: that decides who builds it.
2. Show the draft. Ask exactly what to change, or whether to file as it is.
3. On a clear yes, file it. For more than five issues, say the number first.
4. Report the URLs. Don't start the work: that is `/build-feature <N>`.
