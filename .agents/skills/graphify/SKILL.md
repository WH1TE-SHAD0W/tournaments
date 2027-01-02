---
name: graphify
description: "Answers questions about the repository from its committed code graph (graphify-out/). Use before a broad search: where something is defined, who calls it, what a change would affect, how two parts connect, or how the repository is laid out."
---

# Skill: ask the code graph (`graphify`)

`graphify-out/` is a map of `main`: files, symbols, headings, and the links between them (FAC-017). CI builds
it after every push to `main`. It has no text of the files, only names and line numbers.

## Is it there?
- No `graphify-out/graph.json`: CI has not built it yet. Search the files as usual.
- No `graphify` command: `node factory/scripts/graph.mjs install` installs the pinned version (it needs
  `uv`). Without it, read `graphify-out/GRAPH_REPORT.md` and search as usual. Do not stop for this.

## Ask it

| Question | Command |
|---|---|
| How is the repository laid out? | read `graphify-out/GRAPH_REPORT.md`: *Community Hubs* and *God Nodes* first |
| How does a feature work across files? | `graphify query "<question>"` (`--budget 1000` for less) |
| Where is it defined? | `graphify def NAME` |
| Who calls it, and what does it call? | `graphify callers NAME`, `graphify callees NAME` |
| What could a change break? | `graphify affected NAME`, `graphify tests NAME` |
| Who imports this file? | `graphify importers FILE` |
| What is in this file? | `graphify outline FILE` |
| How do two things connect? | `graphify path "A" "B"` |

Exit code 3 means the name is ambiguous (the candidates are listed), 4 means nothing matches.

## Then read the files
- The graph finds the place; the file is the truth. Open the lines it names before you rely on them.
- It shows `main` when it was last built, not your branch. For something you or your branch changed,
  search the files.
- A link marked `INFERRED` is a guess. No link does not prove that there is none.
- To find an exact text, use a normal search.
- `query` matches words with names in the code: use the code's English words, not the UI's Slovak.
- `outline` and `importers` match a file by its name, so `service.ts` prints every module's: filter for the path.

## Never
- **Never edit or commit `graphify-out/`.** CI does; a pull request that changes it fails.
- **Never run `graphify install` or `graphify claude install`.** They write into generated files
  (ADR 0013). This skill, the `graph-hint` guard and `AGENTS.md` do the same job.
- To see the graph of your branch, build it outside the repository:
  `GRAPHIFY_BACKEND=none GRAPHIFY_OUT=<temp folder> graphify update .`, then add
  `--graph <temp folder>/graph.json` to the commands above.
