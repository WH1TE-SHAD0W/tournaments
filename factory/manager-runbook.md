# Manager runbook — running the queue with parallel tracks

Read-only for the **manager** (the coordinating Claude session). Written from the 18–19 Dec 2026 queue run
(tracks 1–18, about 60 PRs). AGENTS.md still wins; this file says how the manager applies it at scale.

## 1. The role

- The owner talks only to the manager. **Everything goes through the manager:** queue, tracks, questions,
  merges, closures, owner to-dos.
- The manager does not build features. It plans sequences, starts **tracks** (worker sessions), answers what
  prior decisions already answer, relays the rest to the owner as one batch, merges (in override mode), and archives.
- A track is one cloud session working one **sequence** (a few related issues), then stopping.
- Do small things inline (look up a fact, close an issue, push a branch only the manager has). Delegate
  anything that is an issue → branch → PR.

## 2. Two operating modes

| | **Normal (owner approves)** | **Override (manager merges)** |
|---|---|---|
| Who merges | The owner, in GitHub | The manager, with `safe-merge.sh` (§7) |
| Track instruction | "Open the PR, get it green, report PR + head, stop on that issue" | "When every check is green and clean, merge; if your merge is refused, send PR + head to the manager" |
| Manager on a green report | Tells the owner: PR, what it does, green, ready | Runs `safe-merge.sh <PR> <head>`, replies "merged — <sha>" to the track |
| Starts when | Default | Only when the owner says so in their own words, e.g. "merge once it's passing and continue" |
| Ends when | — | The owner says stop, or the session ends. Approval doesn't carry to a new session |

Override never covers: admin merges, red or pending checks, skipping/weakening/quarantining tests, working
around a security check (GitGuardian, branch rules), deploying, or touching VMs/Cloudflare/GHCR.
In practice workers' merge calls are refused by their permission check, so the **manager does all merges**
even in override mode; keep the "send me PR + head" line in every prompt.

The owner may merge PRs themself at any time. **Before acting on a PR, check `merged`/`merged_by`.** A worker
message can be stale (it may say "not merged" after the owner already merged).

## 3. Building the queue

1. `git worktree add <scratch>/main-wt origin/main` (detached). Run factory scripts from there:
   `node factory/scripts/next-issues.mjs` (it imports sibling modules; a copied file fails), and
   `node factory/scripts/gather-ticket.mjs <N>` for a ticket's ACs.
2. List open issues with labels into a scratch TSV. Drop: epics, `owner:action`, held items, the owner's
   exclusions (this run: Stripe #449/#450, Wave 7 #682/#685, #833 on hold).
3. Group into **sequences** (§4). Order by owner priority (this run: features and frontend first; then chains
   the owner needs for the season, e.g. diplomas "asap").
4. Keep a running log (`queue.md` in the scratchpad): every track start, merge (PR, issue, sha), owner answer,
   archive. It is the manager's memory across context compaction.

## 4. Sequence size and parallelism

- **3–5 related issues per track** (same module, same files, or a spec → build → test chain). That reuses the
  loaded context and saves tokens. More than 5 and the track grows too long to recover if it derails.
- **1 issue per track** for: infra/workflows, security-sensitive work, anything touching `context.md`, and
  one-off owner requests.
- **Stacked chains** (each PR builds on the previous): give the whole chain to one track, land it **one PR at a
  time**: track merges `origin/main` in → green → manager merges → manager replies "merged" → next. A squash
  merge makes the next stacked PR conflict; the fix is always merge `origin/main`, never rebase/force-push.
  Never merge a later PR of a stack first: it lands the earlier PR's code under the wrong number (it happened
  with #1187/#1166).
- **Parallel tracks: 4–6** with non-overlapping files. Only one track at a time may add dependencies or edit
  `app.ts` / `factory.md`.
- One issue → one branch → one PR, always.

## 5. Model sizing

Use the cheapest model that can do the work:

| Work | Model |
|---|---|
| Manager | opus (planning, merging judgement, owner questions) |
| Rules engine, schema and migrations, live socket, auth and privacy, specs, review (#1460) | opus |
| Other building, including features across server+web | sonnet |
| Landing a stacked chain (merge main, resolve docs conflicts, wait for CI) | sonnet |
| Docs fixes, stale statements, issue tidy-up, PR template fixes, simple tests | sonnet (haiku for pure mechanical edits) |
| Investigations "is X really broken on main?" | sonnet; escalate only if it turns into code |

**Who works in a track** is in `factory/agents/orchestrator.md`: `designer` for an issue whose look is open, `builder` for every other, `reviewer` before each PR. Its rules on tokens hold for tracks too. A page with an open look takes the
five spawns of *A page with an open look* there (ADR 0025): write them into the track's prompt.

Within a track, AGENTS.md routing still applies: mechanical subagent work to `fast`/`flash`, `inherit` for
planning, rules/schema, complex features; the reviewer runs on Opus.

## 6. Starting a track

`create_session` with: `model`, `source_url` = the repo, `tags` (`track-N`, `wave-X`), `title`, and the prompt.
Use `source_revision` only for a pushed branch. **Workers cannot see the manager's local, unpushed commits:**
push a branch first.

Prompt = **head** (who it is, manager session id, the task, numbered steps, background facts already checked,
what is off limits for this task) + the **shared block** below. Write prompt files with the Write tool, not
bash heredocs (guards block command text containing `.env`, `TRUNCATE`, `--force`…).

Shared block (copy verbatim, then edit the merge paragraph to the mode in §2):

```
## How to work this track
**Each issue** — One issue → one branch → one PR, per AGENTS.md. Branch `<type>/<N>-<slug>` from the latest
origin/main. PR body headings, Refs/Closes, Lessons; tests named by requirement ID; docs in the same PR. Fetch
each issue with `node factory/scripts/gather-ticket.mjs <N>`.
Spec and docs first: when an issue needs a spec or docs PR, don't start its build branch until that PR is merged into
main; branch the build from the main that contains it.
**Merging** — [override] When every check is green and there are no conflicts, squash-merge:
`gh api -X PUT repos/<owner>/<repo>/pulls/<PR>/merge -f merge_method=squash`. Never admin-merge, never merge red
or pending, never skip/weaken a test. If the permission check refuses, send the manager the PR number and head
commit and carry on; don't try another way.
[normal] Don't merge. When green, send the manager the PR number and head commit.
**Before each PR** — Run the reviewer subagent on the diff and fix what it finds.
**While open** — Watch with subscribe_pr_activity or wait on checks. On conflict merge origin/main in; never
rebase, never force-push.
**Questions** — Only what AGENTS.md §1 allows, as one numbered batch to the manager with ★ on your
recommendation; carry on with the next independent issue. Routine gap: take the recommended option and record it.
**Off limits** — <owner exclusions>; don't edit docs/roadmap.md, context.md or context/.
**Reports** — send_message to the manager only when blocked, with questions, when a merge is refused (PR + head),
and once at the end (issue → PR → merge commit). Then stop.
```

## 7. The merge (`safe-merge.sh`)

Merge only through this script; it pins the head and reads the **latest** run per check name (GitHub keeps
superseded runs on the same commit, so an old red run can sit beside a newer green one).

```bash
#!/bin/bash
# usage: safe-merge.sh PR [expected_head_prefix]
R=repos/<owner>/<repo>
n=$1; exp=$2
j=$(gh api $R/pulls/$n)
for i in 1 2 3 4 5; do st=$(echo "$j"|jq -r .mergeable_state); [ "$st" != unknown ] && break; sleep 4; j=$(gh api $R/pulls/$n); done
state=$(echo "$j"|jq -r .state); sha=$(echo "$j"|jq -r .head.sha); st=$(echo "$j"|jq -r .mergeable_state)
[ "$state" != open ] && { echo "$n: not open ($state, merged=$(echo "$j"|jq -r .merged))"; exit 0; }
[ -n "$exp" ] && [[ "$sha" != $exp* ]] && { echo "$n: head $sha != expected $exp — skip"; exit 1; }
bad=$(gh api "$R/commits/$sha/check-runs?per_page=100" --jq '.check_runs[]|"\(.name)\t\(.status)\t\(.conclusion)\t\(.started_at)"' | sort -t$'\t' -k1,1 -k4,4r | awk -F'\t' '!s[$1]++' | awk -F'\t' '$2!="completed" || ($3!="success" && $3!="skipped" && $3!="neutral")')
[ -n "$bad" ] && { echo "$n: not green:"; echo "$bad"; exit 1; }
[ "$st" != clean ] && { echo "$n: mergeable_state=$st — skip"; exit 1; }
gh api -X PUT $R/pulls/$n/merge -f merge_method=squash -f sha=$sha --jq "\"$n: merged \(.sha)\""
```

Outcomes: `merged <sha>` → reply "merged — <sha>" to the track; `dirty` → tell the track to merge origin/main
again (main moved); `not green` → tell the track what is red; `head != expected` → ask the track for its head.

## 8. The loop

1. Every worker message arrives as a notification: read it, act (merge / answer / relay), log it in `queue.md`.
2. Keep one `send_later` check-in ~40–45 min out while tracks run (list child sessions and open PRs, merge
   anything reported green). Replace it when the running set changes; drop it when nothing runs.
3. On a **final report**: verify the merges on GitHub, archive the session, log it, tell the owner in a few lines.
4. When a track finds nothing to do ("not reproducible on main", "spec already allows it"), accept it with the
   evidence it gives; no PR is a valid outcome.
5. Close superseded PRs and delivered-but-open issues with a short comment (and the Claude Code footer).
6. Spec first: merge a track's spec/docs PR before telling the track to start the build. A build PR opened
   against an unmerged spec is held, not merged.

## 9. Questions and decisions

- Answer a track yourself when an ADR, spec, issue comment, `context/brainstorm-log.md` or an earlier owner
  answer already settles it (e.g. ADR 0014 settled "how does the roadmap reach main"). Never re-ask.
- Otherwise collect into **one numbered batch** for the owner, ★ on the recommendation, short. Carry on with
  everything independent while waiting.
- The owner can answer "take the defaults": tracks record each as `Default:` + History "settled by default, <date>".
- Owner-only items (secrets, `.env` values, GitHub settings, runner tokens, GitGuardian false positives,
  `context.md` unless approved) go on the owner's to-do list, never worked around.

## 10. Known pitfalls

- Stacked squash merges → next PR dirty. Merge main in, in order.
- Old red check runs beside new green ones → use the latest run per name.
- A secret scanner on old commits blocks merge → owner's call; don't route around it.
- Guard hooks match command **text**: avoid `.env`, `TRUNCATE`, `--force` and `git push` + `gh api -F` in one
  bash command (false force-push hit). Split the command or reword the log line.
- Workflows can't trigger checks on PRs made with `GITHUB_TOKEN` (the old roadmap bot); fixed by ADR 0014's
  direct commit.
- A docs claim that something is missing may already be built: have the track verify on main first.
- A disabled button's native `title` doesn't show on hover; use a small tooltip on a wrapper.
- A build PR merged while its revised spec PR was still open shipped an outdated order (#1255 / #1256). Hence the
  spec-first rule.

## 11. Closing the run

Tell the owner: what merged (table), what is waiting on them (numbered), what was dropped, and lesson candidates
for the next `/retro` (factory issues go through `/retro`, and are not fixed in feature PRs).
