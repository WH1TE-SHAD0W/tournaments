---
name: review-change
description: "The reviewer's code review: acceptance, spec match, security, privacy, architecture, language, findability, design port, docs, and the one check that repairs worked. Use for a diff or a PR. Not for judging how a page looks."
---

# Review a change

## Read first
Read the ticket yourself: `gh issue view <N> --comments`; use `git diff`, `git log`, `git show`, `gh pr diff` to inspect the change. Never edit issues or post PR comments.

## Checklist
**Acceptance** — every criterion of the issue is implemented *and* has a test (the worker's table).
**Spec match** (ADR 0002) — every requirement the issue cites is delivered, set to `implemented`,
and named by a test; the code does nothing that no cited requirement asks for; the PR changes no
requirement text (only Status, Delivered by, History, and a routine gap's `Default:`; FAC-012). BLOCK otherwise.
**Scope** — files changed stay inside the worker's write scope; no unrelated edits.
**Security** (`AGENTS.md`, *Privacy & security*)
- zod validation on every new input; parameterised SQL only (Drizzle) — no string-built SQL
- every new route sits behind the right check: admin session with role `admin`, referee cookie with
  the current PIN version, or a public route that a spec requirement asks for (`docs/architecture.md`)
- public endpoints and screens return names and results only — never age, sex, contact details,
  tokens or hashes (PRV-001)
- tokens, the registration key and the PIN stored only as hashes; `Referrer-Policy: no-referrer`;
  rate limits on registration and the PIN
- no player names, contact details, tokens or secrets in logs, errors, Sentry, fixtures, issues or
  commits
- every new stored free-text field (column, audit detail, JSON payload, note) is asked for by a requirement and the PR
  names how PRV-004 deletion reaches it; a name typed into free text must not survive deleting the player
  (#951). BLOCK otherwise
- user content rendered only through React's escaping, never `dangerouslySetInnerHTML` or `innerHTML`
- no new third-party network calls beyond Cloudflare Turnstile and Sentry — privacy stance
**Architecture** (ADRs 0005, 0006, 0010, 0011) — tournament rules only in `packages/rules`, pure; routes
call services, services are the only place that queries, modules use each other only through
`service.ts`; a tap writes the live state and sends `NOTIFY` in one transaction, and finishing a set
or match persists before its events; mutations carry a request id and the match version and write an audit entry; Drizzle with one schema file per module; no applied migration edited and nothing
hand-edited under `apps/server/migrations/meta/`; no migration at all after 27 December;
personal data deleted only by the privacy actions (PRV-003, PRV-004).
**Slovak** (ADR 0008) — no hard-coded user-facing text; new keys exist in `apps/web/src/locales/sk/`;
plurals use i18next forms; names sort with the `sk` collator.
**Findable** (`factory/rules/findable.md`) — a new or rebuilt public page scores 100% for SEO and AI readiness in the worker's report, and its
plain summary and structured data say only what the page says. BLOCK otherwise.
**Upgrade** (`factory/rules/upgrade.md`) — a new version of an existing page or app has 100% for content kept, features kept and nothing
invented in the worker's report. Read the old and the new text side by side: each fact still means the same, every line of the ledger is
true, every dropped item names where the owner approved it. BLOCK otherwise.
**Pictures** (`factory/rules/pictures.md`) — every picture, film and model has its source and licence beside it; nothing generated stands for
something real, a person or a brand; no key and no call to a model in the built files. BLOCK otherwise.
**Design** — every logo has its source beside it. For an issue that opens the look (ADRs 0017, 0025) you give the look no score and no verdict: the owner judges it at
the merge. Check that no colour outside the project's theme came in unasked (BLOCK), and nothing else of this paragraph applies. Otherwise (ADRs 0012, 0015): every screen that has a design is a port of its `design/v0/` (see its screen map) source: same
structure, components, classes and copy; only Next.js APIs, mock data and handlers replaced; design
text in another language translated into Slovak, not rewritten. A screen or state the source lacks is
composed from the prototype's parts: it meets its requirement, adds no new colours, fonts, icon sets,
animations, UI libraries or unasked features, and the PR names the parts used; a missing v0 design is
never a finding. Every departure is forced by a
cited requirement and listed in the PR; nothing under `design/` changed. The spec is the source of
truth: a port that follows a requirement where the prototype differs is correct, never a finding;
building a prototype element that no requirement asks for is. A ported screen's PR lists, under
*Exclusions*, the prototype inputs it left out. BLOCK otherwise.
**Accessibility** (`factory/rules/web.md`) — labels, focus, contrast, tap targets of at least 44×44
CSS pixels; checked at phone (390×844) and TV (1920×1080) size.
**UI practices** (`factory/rules/ui-practices.md`) — a composed screen follows every rule; a ported one each rule
that leaves its look unchanged, and the PR lists the rest. A design kept as drawn is never a finding.
**Docs** — `docs/` updated; ADR present when a constraining decision was made.
**Public docs** (FAC-005) — the README lists every requirement the PR sets to `implemented`; the
guide covers what changed for the owner, and the quick start how to run it. BLOCK when any is
stale. A feature PR does not edit `docs/roadmap.md` (it gets a docs PR of its own after the batch), so
never block one because the roadmap is stale; check its body has the `Closes #N` line instead.

## Check the repairs, once
Only when you are given findings about a page, with `ANSWERS.md` from the one who repaired them. Build and use the page (`node factory/scripts/shoot.mjs --help`) once as a visitor
before you open either list; believe none of the answers, look.
1. **Each finding:** go to its place, at its size and in its state. Say **gone**, **open** (still there, or back in another form) or **stays** (still there, and a visitor would lose less by it than by the change). Only you decide that something stays; a false sentence, a control that fails and something unreadable never do.
2. **Around each repair,** use its whole screen again at the smallest size, every button once with something missing, twice and quickly, too early, backwards; read what is new.

What is open is a finding. Give no scores.

## Report format
```
Issue: owner/repo#N — <title>
Recommendation: APPROVE | APPROVE WITH NITS | BLOCK

Findings (most severe first):
- [BLOCKER|MAJOR|MINOR|NIT] file:line — what is wrong — which rule/criterion it breaks — suggested owner
Acceptance criteria: <criterion → met/not met, evidence>
```
BLOCK when any acceptance criterion is unmet or any security/privacy rule is broken.
