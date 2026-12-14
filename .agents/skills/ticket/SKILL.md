---
name: ticket
description: "Draft and (after confirmation) file a GitHub issue — feature, bug, chore or epic — from a one-line idea or an epic's tasks in docs/roadmap.md, using the issue-manager agent."
argument-hint: "<idea, bug description, or epic number like #57>"
disable-model-invocation: true
---

# /ticket — turn an idea into a GitHub issue

Input: `$ARGUMENTS`

1. Delegate to the **issue-manager** agent in **Draft** mode: give it the input verbatim and ask for
   the full issue (type, title, labels, milestone, body per the `github-issues` skill), citing
   requirement IDs from `docs/specs/`. If the input is an epic number, draft its child issues
   from the epic's spec and `docs/roadmap.md`.
2. Show the draft(s) to the human. Ask exactly what to change, or whether to file as-is.
3. On a clear yes, delegate to **issue-manager** in **File** mode with the approved draft(s) and the
   explicit instruction to create them. For more than 5 issues, say the count in that instruction.
4. Report the created issue URLs. Do not start implementation — that is `/build-feature <N>`.
