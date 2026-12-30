---
name: graphify
description: "Answers questions about where code lives, what calls what and how modules connect from the repository's committed code graph (graphify-out/, built by Graphify) instead of broad text searches, and rebuilds that graph locally. Use before exploring an unfamiliar part of the codebase, for 'where is X', 'what uses X', 'what breaks if I change X' and 'how does X reach Y', or when asked about the code graph."
---

# Skill: code graph (`graphify`)

`graphify-out/` holds a graph of this repository's code and document headings, built by
[Graphify](https://github.com/Graphify-Labs/graphify) from syntax alone: no language model, no API
key (FAC-017, ADR 0018). CI rebuilds it after every push to `main`, so it shows **`main`, not your
branch**. Files are named with a line number: open only those lines.

## Setup
The version is pinned in `factory/graphify/requirements.in`; install that one:

```bash
uv tool install graphifyy==0.9.138     # or: pipx install graphifyy==0.9.138
```

A cloud session needs no step: Claude Code's `SessionStart` hook
(`node factory/scripts/code-graph.mjs --install`) starts this install in the background when the pinned
version is missing, so `graphify` may be there only after a moment.

Not installed and not needed often? Read `graphify-out/GRAPH_REPORT.md` and search as usual. Never
run `graphify install` or `graphify <tool> install`: they write into `AGENTS.md`, `CLAUDE.md` and the
generated tool configs (`node factory/sync.mjs` owns those).

## Ask the graph
Start with the narrowest command that answers the question:

| Question | Command |
|---|---|
| Where is it defined? | `graphify def advanceBracket` |
| Who calls it / what does it call? | `graphify callers <name>` (`--depth 2`), `graphify callees <name>` |
| What could a change break? | `graphify affected <name>`, `graphify tests <name>` |
| Who imports this file? | `graphify importers packages/rules/src/bracket.ts` |
| What is in this file? | `graphify outline <file>` |
| How are two things connected? | `graphify path <A> <B>` |
| How does a feature work, across files? | `graphify query "<question>" --budget 1500` |
| What does this document section say? | `graphify section "docs/workflow.md::Rules"` |

- A name in several files gives a list and exit code 3: repeat with the file in front, as
  `<file>::<name>` for `path`, `explain` and `section`, and `<file>:<name>` (one colon) for `def`,
  `callers`, `callees` and `tests`. Exit code 4 means no match: search as usual.
- `outline` and `importers` match a file by its name, so `service.ts` prints every module's: pipe it
  through `rg <the file's path>`.
- An empty answer proves nothing (`tests` misses many): confirm with a text search before you say that
  nothing uses a name.
- `query` matches words with names in the code, so use the code's English words, not the UI's Slovak.
- For the overview, read the first part of `graphify-out/GRAPH_REPORT.md` (summary, hubs, import
  cycles). Never open `graph.json` or `graph.html` as text: they are megabytes,
  with very long lines. `rg` and `git grep` skip them; a plain `grep -r` does not.
- An `INFERRED` edge is a guess. A text match, a route path, a translation key or a CSS class is not
  in the graph: use a text search for those. Check the code before you rely on an answer.

## Rebuild it locally
Only when you need your own changes in the graph (about a minute):

```bash
GRAPHIFY_BACKEND=none graphify update .
git restore graphify-out/               # before you commit
```

A pull request that changes `graphify-out/` fails CI (`code-graph.mjs --check-pr`), so parallel pull
requests never conflict on it. CI's own build is `node factory/scripts/code-graph.mjs --build`, which
gives the same bytes for the same commit (on Linux, where CI runs). What the graph leaves out is in `.graphifyignore`.
