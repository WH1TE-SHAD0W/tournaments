# 0004. A committed code graph, built by CI and written directly to `main`, helps agents find their way

- **Status:** Accepted
- **Date:** 2027-01-02
- **Source:** `docs/specs/factory.md` (`FAC-017`, `FAC-012` item 9); ADR 0001; owner decision, carried over with
  the factory. The number was unused; the project's own records start at 0016.

## Context
Agents start every task by searching the repository for where things are and what depends on them.
Graphify makes a map of a repository that answers this with less reading. The map is large and
changes with almost every merge, so building it in each pull request would make parallel pull requests
conflict and bury the real change. ADR 0001 lets nothing reach `main` except through a pull request.

## Decision
The map is committed in `graphify-out/`, so that every session has it without building it. Only the graph
refresh workflow writes it: after a push to `main` it rebuilds the map and commits it directly to `main`, as a
second narrow exception to ADR 0001 beside ADR 0014. It changes no file outside `graphify-out/`, never
forces a push and does not bypass branch protection. Graphify runs in a job that can only read; a second
job with `contents: write` runs only git. The map is made without a language model, by a pinned version. The
owner accepts that it repeats the names of files, modules, headings and screens: anyone who can read the
repository can read those already.

## Consequences
- A cloud session starts in a new container, so it installs Graphify itself, in the background (`FAC-017` item 7).
  Until that ends, an agent searches as usual.
- A new session or subagent can ask the map at once. The map is as old as the last build, and does not
  know the changes on a branch.
- `main` gets an extra commit after most merges, and the repository's history grows with each one: the
  files are about 1.5 MB in a project that holds only the factory, and about 20 MB or more in one with some
  thousand files.
- A protected `main` must let the workflow push, or the workflow fails.
- Do not commit the folder in a pull request, give the build job write access, or turn on a language model for
  the build without revisiting this record.

## Verification
`factory/scripts/graph.test.mjs` tests the build with a stand-in for Graphify, the pull request check against a
real git repository, the guard, and the workflow's permissions, triggers and loop guards. The push to `main`
and its retry are not exercised by a test.

## Alternatives considered
- **Each pull request commits its own graph:** two open pull requests would always conflict in one large file.
- **Build it in each session, commit nothing:** every session would need Python and Graphify first, and the owner
  could not open the map on its own.
- **Keep it as a CI artifact:** agents would need a download with a token before their first search.
- **Let `graphify claude install` set it up:** it writes to `AGENTS.md` and to `.claude/`, which `node factory/sync.mjs`
  generates (ADR 0013), and its hook repeats the advice several times per session.
- **Names and summaries by a language model:** needs an API key in CI, costs money and gives a different graph each
  time.
