---
name: feature-breakdown
description: "Break a feature (an original module ticket, an idea issue or a new request) into a feature epic and its task issues, spec first: put the product questions to the owner, record the answers in a spec PR, then file the tasks citing the requirement IDs, link their dependencies and update the roadmap. Use when asked to break down, split, plan or decompose a feature, module or ticket."
argument-hint: "<issue number or feature name>"
---

# Feature breakdown

How the owner wants a feature turned into work (carried over from the owner's earlier project).
Follow it step by step. The owner sets the defaults and vetoes by exception (AGENTS.md §1); with the
27 December freeze, ask only what changes the product or the schema.

## Conventions

- **A feature is an epic. A task is an issue.** A feature is a screen, a module and a fully working
  data flow. Foundation work that belongs to no module (scaffold, CI, Compose, auth plumbing) goes in
  a foundation epic, and factory work in a factory epic.
- **Size a task big, up to the cap.** Each issue waits for CI before the next one in its sequence
  can start, so bundle tightly coupled work into one issue: the schema, server and UI of one small
  feature, or several polish fixes on one screen. Never split one privacy or security change so
  that `main` has a gap between the PRs. Cap each PR at about 25 files or 600 changed lines,
  excluding generated and vendored files; split work that would exceed it. One issue = one PR.
- **Every issue belongs to an epic.** If no epic fits, make a new one.
- **Breaking down an original ticket makes a new epic.** The original is closed as superseded
  (reason "not planned"), with a comment that maps it to the new epic and its tasks.
- **Spec first (ADR 0002).** Behaviour goes into `docs/specs/<module>.md` as numbered requirements
  before any task is filed. A task cites IDs (`Implements: RUL-004`) and holds no requirement.
- **Decisions live where every lane reads them:** a spec, an issue or a repository file. Never only
  in an agent's local memory (#101).
- **No personal data** in any issue, spec or note. Use synthetic examples only; the repository is
  public.

## Steps

1. **Read first.**
   - `context.md` (§5 for the module, §8 for what is still open).
   - The ADRs it names.
   - `docs/specs/` (the module's spec, plus `platform.md`, `privacy.md`, `i18n.md` and any spec it
     touches) and the background page (`docs/01`–`05`).
   - `docs/architecture.md`, `docs/data-model.md`, `docs/roadmap.md` (which wave it belongs to).
   - The original issue with its comments, and the existing epics (`gh issue list --label type:epic`).
2. **Ask the product questions, before anything is written.**
   - Number the questions, and give each one lettered options with your recommendation marked ★.
   - Ask only what changes the product or the design. Low-level names (tables, enum values, routes,
     tool names) don't need a question now; they become **Open:** lines in the spec.
   - Ask the gate question first ("should this exist here at all?"), and don't build detailed
     questions on an assumption the owner hasn't confirmed. If the owner says a question makes no
     sense, explain what it was for in plain words and ask again more simply.
   - When the answers raise new questions, ask follow-ups. Restate how you read the answers,
     including anything they change in `context.md`. That file is the owner's to edit, so flag the
     change, don't make it.
3. **Write the decisions down.** Put the owner's answers into a hand-over note (the shared notes
   folder, if there is one) and have `spec-writer` turn them into a spec PR:
   - a new spec with its own prefix (the prefix is the owner's call);
   - every requirement starting as `accepted`;
   - every unsettled item as an **Open:** line.

   **A new feature gets a new spec PR:** its own spec issue, its own branch from `main` and its own
   PR. Never add a second feature to a spec PR that is still open, also when both come up in one
   session. Only changes to the same feature go into its open PR. When a feature changes
   requirements that another open spec PR adds, tell the owner which PR to merge first, and open the
   second one from the `main` that contains it.

   The owner merges it, or tells you to.
4. **Draft the task list** from the merged spec, and show it to the owner before filing. These are
   the layers of a module; bundle coupled ones into one task, within the size cap (*Conventions*):
   - pure functions in `packages/rules` with their worked-example tests (ADR 0005)
   - schema and migration (ADR 0010; every unsettled schema choice is asked)
   - one service task per behaviour group, with its audit entries
   - HTTP routes behind the right check (admin, referee or a public route the spec asks for)
   - live events, if the module changes what screens show (LIV-002)
   - screens ported from their v0 design in `design/v0/` (see its screen map) (ADR 0012), with their Slovak
     strings, checked at phone and TV size in Playwright WebKit. A screen whose design is not
     there is an ordinary task: it is composed from the prototype's parts (ADR 0015)

   Each task names the IDs it implements, its wave in `docs/roadmap.md` and its **Depends on**.
   Shared plumbing (the event hub, audit, rate limits) becomes a task in the foundation epic. Work
   the owner wants after the event stays a task, marked later stage.
5. **File, once the owner says yes.** File the epic first, then the tasks.
   - **Titles:** Conventional style (`feat(rules): …`, `feat(server): …`, `feat(db): …`, `feat(web): …`, `chore(infra): …`).
   - **Labels:** the type, `status:triage` and an `area:*`.
   - **Task body:** the `github-issues` feature format (User story, Implements, Out of scope, Notes).
     Notes hold `Depends on`, `Built by` (ask who builds it) and `Part of #<epic>`.
   - **Epic body:** Goal, Issues (a task list), Out of scope, Notes. Point to the spec for decisions.
   - Write the bodies to scratchpad files with placeholders (`#{{ID}}`). Create in dependency order,
     substitute the numbers, then re-edit any body that still had a forward reference. Dry-run the
     substitution offline first, and check that no `{{` is left.
6. **Link every "Depends on"** as a GitHub "blocked by" link:
   ```bash
   REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
   id=$(gh api repos/$REPO/issues/<blocker> --jq .id)
   gh api -X POST repos/$REPO/issues/<blocked>/dependencies/blocked_by -F issue_id=$id
   ```
   Spot-check a few with `gh api repos/$REPO/issues/<n>/dependencies/blocked_by --jq '.[].number'`.
7. **Close the original** as superseded, with a comment mapping it to the new epic and its tasks. A
   ticket whose work lives elsewhere stays open, labelled `status:blocked`, with a comment saying
   what blocks it.
8. **Update the roadmap** (`docs/roadmap.md`) in a docs PR: the state table, the epics table, the
   graph, the waves and the per-epic tables. Also update the spec's **Epic:** line and the row in
   `docs/specs/README.md`.
9. **Report** the new issue numbers with their dependencies, the spec PR, and anything still waiting
   for the owner.
