---
name: github-issues
description: "Conventions and gh CLI commands for the tournament app's GitHub Issues ticket and feature management: issue types and templates, label taxonomy, status flow, acceptance-criteria format, epics with child issues, milestones, and bootstrapping labels. Use whenever creating, refining, triaging, labelling or reporting on GitHub issues."
---

# Skill: GitHub Issues conventions (`github-issues`)

Always resolve the repository first and pass it explicitly:

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)   # from origin
```

## Issue types → body → label

| Type | Title format | Body | Labels |
|---|---|---|---|
| Epic | `Epic: <outcome>` | epic body below | `type:epic`, `priority:*`, `area:*` |
| Feature | `<verb> <thing>` e.g. `Generate Berger fixtures for a group` | feature body below | `type:feature`, `status:*`, `priority:*`, `area:*` |
| Bug | `<symptom> when <condition>` | bug body below | `type:bug`, `status:*`, `priority:*`, `area:*` |
| Chore | `<verb> <tooling/docs thing>` | chore body below | `type:chore`, `status:*`, `area:*` |

## Lesson issues (ADR 0003)

Filed from a `/retro` run, never by the agent that hit the problem. Labels:
`factory:lesson` and `status:triage`. Only the owner moves a lesson to `status:ready` (approved to
fix). Title: the fix, e.g. `Run vitest once in the test scripts`. Body sections: **What happened**
(where and how often, no personal data), **Cost**, **Proposed fix** (hook > test > CI check > rule
text; name the file). When a lesson recurs, comment on the existing issue (reopen it if closed)
instead of filing a new one.

## Body format (feature)

```markdown
## User story
As an <admin | referee | player | spectator>, I want <capability> so that <benefit>.

## Implements
RUL-004, RUL-005 (docs/specs/rules.md). The acceptance criteria live in the spec, not here
(ADR 0002). Every cited requirement must be `accepted` and have no **Open:** line; otherwise get a
spec PR (`spec` skill) merged first.

## Out of scope
- <explicitly excluded>

## Notes
Links to ADRs, designs, related issues. Part of #<epic>.
```

Rules for acceptance criteria: numbered; each one independently testable; observable behaviour, not
implementation; at least one error/edge case; one authorisation/privacy criterion for any endpoint
touching user data. Amendments go in a comment headed `AC update:` and are also edited into the
body, so the body is always the current truth.

## Status flow (exactly one `status:*` label on an open issue)

`status:triage` → `status:ready` (criteria agreed) → `status:in-progress` → `status:in-review`
(PR open) → closed by PR merge (`Closes #N`). `status:blocked` at any point, with a comment saying
what blocks it.

```bash
gh issue edit N --repo "$REPO" --add-label status:in-progress --remove-label status:ready
```

## Common commands

```bash
gh issue list --repo "$REPO" --state open --label status:ready --json number,title,labels
gh issue view N --repo "$REPO" --comments
gh issue create --repo "$REPO" --title "…" --body-file /tmp/issue.md --label type:feature,status:triage,area:api
gh issue edit N --repo "$REPO" --body-file /tmp/issue.md
gh issue comment N --repo "$REPO" --body-file /tmp/comment.md
gh issue edit N --repo "$REPO" --milestone "Wave 3 · 18–19 Dec"
```

Write bodies to a temp file in the session scratchpad (or `$TMPDIR`), never inline multi-line text.

## Milestones and owner issues

- **One milestone per roadmap wave** (`docs/roadmap.md`), due on the wave's last day: `Wave 0 · owner`,
  `Wave 1 · 14–15 Dec` … `Wave 7 · 26–27 Dec (freeze)`, and `Factory (if it saves time)` without a due
  date. Every task has the milestone of its wave; epics have none.
- **`owner:action`** marks what only the owner can do: a decision on an **Open:** line (title
  `decide: …`, closed by the spec PR that records the answer) or an account or infrastructure step (`owner: …`). Tasks that
  need one are linked as blocked by it.

## Epics

**Features are epics, tasks are issues** (owner, 2026-11-28). A feature is a page, a module and a
fully working data flow. **Every issue belongs to an epic**: if none fits, make a new one
(foundation work goes in a foundation epic, factory work in a factory epic). Breaking down an original ticket makes a new
epic, and the original is closed as superseded. The whole method, from the owner's questions to the
roadmap, is the `feature-breakdown` skill.

1. Create the epic first, with a task list referencing the children:
   ```markdown
   ### Goal
   <outcome; the spec and its requirement IDs>
   ### Issues
   - [ ] #12 Berger fixtures in packages/rules
   - [ ] #13 Lock groups and generate fixtures
   ### Out of scope
   ### Notes
   ```
2. Create each child task with `Part of #<epic>` in its Notes.
3. Set a GitHub "blocked by" link for every **Depends on** line.
4. The roadmap (`docs/roadmap.md`) records the epics and their tasks; it gets its own docs PR after a batch.

## Bootstrap labels (run once, only when asked)

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
mk() { gh label create "$1" --repo "$REPO" --color "$2" --description "$3" --force; }
mk type:epic         3E4B9E "Large outcome made of several issues"
mk type:feature      A2EEEF "New user-facing capability"
mk type:bug          D73A4A "Something isn't working"
mk type:chore        CFD3D7 "Tooling, CI, docs, refactor"
mk status:triage     FBCA04 "Needs refinement"
mk status:ready      0E8A16 "Acceptance criteria agreed; ready to build"
mk status:in-progress 1D76DB "Being built"
mk status:in-review  5319E7 "PR open"
mk status:blocked    B60205 "Blocked — see latest comment"
mk factory:lesson    D4C5F9 "A lesson for the factory (ADR 0003)"
mk priority:high     B60205 "Do next"
mk priority:medium   FBCA04 "Soon"
mk priority:low      C2E0C6 "Eventually"
mk area:rules        0E8A16 "Pure rules (packages/rules)"
mk area:server       0052CC "Hono server (apps/server)"
mk area:web          5319E7 "React SPA (apps/web)"
mk area:db           006B75 "Drizzle schema and migrations"
mk area:i18n         F9D0C4 "Slovak strings, formats, collation"
mk area:infra        555555 "Compose, Docker, Cloudflare Tunnel, CI"
mk area:docs         0075CA "docs/ and context/"
mk area:security     E99695 "Auth, privacy, hardening"
mk owner:action      FF6A13 "Only the owner can do this: a decision, an account or infrastructure"
```

`--force` updates an existing label instead of failing, so the script is safe to re-run.

## Who writes, and the limits
Only `orchestrator`, or the session the owner talks to, writes to GitHub. `builder`, `designer` and `reviewer` read.
1. Name the repository (`git remote get-url origin`) and the title you really fetched. Can't fetch it: stop, never use a similar issue or your memory.
2. Draft first, and create only when asked to. More than five created or edited at once: say the number and ask.
3. Never close, delete, transfer or lock an issue that nobody named for that. A merged PR closes it.
4. Never invent acceptance criteria: they go under *Suggested criteria (needs confirmation)*. No personal data, no secrets.
5. Exactly one `status:*` label on an open issue. Bodies from a file, never inline.
