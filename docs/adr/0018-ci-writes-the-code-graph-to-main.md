# 0018. CI builds the code graph from the code alone and writes only its three files directly to `main`

- **Status:** Accepted
- **Date:** 2026-12-30
- **Source:** `docs/specs/factory.md` (`FAC-017` items 2, 5 and 6); #1729; ADR 0001; ADR 0014

## Context
The owner asked for a code graph (Graphify) that agents read before they search the code, committed to
the repository. A graph is out of date after the next merge, so something has to rebuild it. ADR 0001
routes every change through a reviewed pull request, and ADR 0014 makes one exception, for the
roadmap's status block only: it forbids widening that boundary without a new decision. A graph in every
pull request would conflict between parallel pull requests, and its diff cannot be reviewed.

## Decision
As a second narrow exception to ADR 0001, `.github/workflows/code-graph.yml` rebuilds the graph after
each push to `main` and, when it differs, commits `graphify-out/graph.json`, `graph.html` and
`GRAPH_REPORT.md` directly to `main`, and nothing else. The graph is built from syntax alone, with no
language model and no API key, by one pinned Graphify version whose packages are checked against
recorded hashes. The same commit always gives the same bytes, so the output holds no date, commit id or
build path. The job that runs Graphify can only read the repository; the job that writes has
`contents: write` and runs no third-party package. The workflow never forces a push and never bypasses
branch protection. A pull request that changes `graphify-out/` fails CI, except the one that first adds
the folder. ADR 0014 stays as it is, for the roadmap.

## Consequences
- Every merge that changes what the graph covers is followed by one bot commit. It starts no workflow,
  and the staging deploy treats it like the roadmap's bot commits.
- The graph shows `main`. An agent that needs its own changes in it rebuilds it locally and restores
  the folder before it commits.
- The repository grows with every refresh: about 0.3 MB of packed history for a refresh across six
  merged commits, on top of 1.4 MB for the first graph (measured 2026-12-30).
- A new Graphify version is a pull request that changes the pin and its hashes. The next push to `main`
  then rewrites the graph.
- Contributors must not widen the three-file boundary or the permissions, or move the build into the
  job that can write, without revisiting this decision.

## Verification
`factory/scripts/code-graph.test.mjs` checks the pull request check and the three-file check against
real git work trees, the clean-up of the build's path and date, and the workflow file: its permissions,
which job runs Graphify, the push to `main`, and that there is no pull request or forced push. The
workflow itself builds twice and compares the bytes on a pull request that changes how the graph is
built. The commit to `main` and its retry are not exercised by a test.

## Alternatives considered
- **Commit the graph in each pull request:** parallel pull requests would conflict on one generated
  file, and reviewers would see thousands of generated lines.
- **A bot pull request for each refresh:** a merge by the owner for output nobody can review; ADR 0014
  rejected the same for the roadmap.
- **Build the graph only locally, not committed:** each agent session would need Python, Graphify and
  about a minute first; the owner asked for the committed graph.
- **Graphify's own output as it is:** it changes with Python's hash seed, the date, the commit and the
  build folder, so every push would commit a new graph.
