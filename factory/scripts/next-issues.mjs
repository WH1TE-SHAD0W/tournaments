#!/usr/bin/env node
// Lists the open, unblocked issues in the order an agent should take them, built from the
// labels already on the issues, so no coordinator notes are needed. Reads GitHub with `gh api`
// REST only (GraphQL is blocked in cloud sessions).
//
// Usage:
//   node factory/scripts/next-issues.mjs [--limit N] [--json] [--repo owner/repo] [--input issues.json]
//
// Order: priority:high, medium, low, none; within a priority, type:feature/type:bug/area:web first,
// then the rest (chores, docs), then factory:lesson; then the earlier wave milestone; then the
// lower issue number. Left out: epics, owner:action, status:blocked, status:in-progress,
// status:in-review, factory lessons not yet approved (no status:ready), work held in factory/project.json (heldIssues and their children, heldMilestones), issues with an open pull
// request, and any issue whose
// "Depends on:" / "Blocked by:" issues or GitHub blocked-by links are still open. If the blocked-by
// links of an issue cannot be read, it prints a warning and judges that issue by its body alone.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveRepo } from "./gather-ticket.mjs";
import { extractClosingIssues } from "./issue-status-labels.mjs";
import { extractBodyBlockers, extractEpicNumber } from "./refresh-roadmap.mjs";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE =
  "Usage: node factory/scripts/next-issues.mjs [--limit N] [--json] [--repo owner/repo] [--input issues.json]";

/** Held work from factory/project.json: issue numbers (with their children) and milestone title starts. */
export function loadHeld(root = DEFAULT_ROOT) {
  const config = JSON.parse(readFileSync(resolve(root, "factory/project.json"), "utf8"));
  return { issues: new Set(config.heldIssues ?? []), milestones: config.heldMilestones ?? [] };
}
const PRIORITY_RANK = { "priority:high": 0, "priority:medium": 1, "priority:low": 2 };
const EXCLUDED_LABELS = ["type:epic", "owner:action", "status:blocked", "status:in-progress", "status:in-review"];

export function parseArgs(argv) {
  const opts = { limit: null, json: false, repo: null, input: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") opts.json = true;
    else if (arg === "--limit" || arg === "--repo" || arg === "--input") {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} needs a value. ${USAGE}`);
      if (arg === "--limit") {
        if (!/^[1-9]\d*$/.test(value)) throw new Error(`Invalid --limit: ${value}`);
        opts.limit = Number(value);
      } else opts[arg.slice(2)] = value;
    } else throw new Error(`Unknown argument: ${arg}. ${USAGE}`);
  }
  return opts;
}

function labelNames(issue) {
  return (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
}

function milestoneTitle(issue) {
  return typeof issue.milestone === "string" ? issue.milestone : (issue.milestone?.title ?? "");
}

/** Wave number from a milestone such as "Wave 4 · 20–21 May"; no wave sorts last. */
export function waveNumber(issue) {
  const m = /^Wave\s+(\d+)\b/i.exec(milestoneTitle(issue));
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
}

export function priorityRank(labels) {
  const ranks = labels.map((l) => PRIORITY_RANK[l]).filter((r) => r !== undefined);
  return ranks.length ? Math.min(...ranks) : 3;
}

/** 0: features, bugs and frontend; 1: everything else (chores, docs); 2: factory lessons. */
export function kindRank(labels) {
  if (labels.includes("factory:lesson")) return 2;
  if (labels.includes("type:feature") || labels.includes("type:bug") || labels.includes("area:web")) return 0;
  return 1;
}

/** Why an issue is left out of the queue, or null when it can be picked. */
export function exclusionReason(issue, openNumbers, held = loadHeld()) {
  const labels = labelNames(issue);
  const label = EXCLUDED_LABELS.find((l) => labels.includes(l));
  if (label) return label;
  if (labels.includes("factory:lesson") && !labels.includes("status:ready")) return "lesson not approved";
  const epic = extractEpicNumber({ parent: issue.parent ?? null, body: issue.body ?? "" });
  if (held.issues.has(issue.number) || held.issues.has(epic)) return "held";
  const title = milestoneTitle(issue).toLowerCase();
  // "Wave 1" must not match "Wave 10": the held text ends at a word boundary.
  const milestone = held.milestones.find((m) => {
    const start = m.toLowerCase();
    return title.startsWith(start) && !/^[\p{L}\p{N}]/u.test(title.slice(start.length));
  });
  if (milestone) return `held milestone ${milestone}`;
  if (issue.openPr) return `open PR #${issue.openPr}`;
  const blockers = [...new Set([...extractBodyBlockers(issue.body ?? ""), ...(issue.blockedBy ?? [])])];
  const open = blockers.filter((n) => openNumbers.has(n)).sort((a, b) => a - b);
  if (open.length) return `depends on open ${open.map((n) => `#${n}`).join(", ")}`;
  return null;
}

/**
 * Orders the open issues into the pick queue.
 * @param {Array<{ number: number, title?: string, labels?: unknown[], milestone?: unknown, body?: string,
 *   blockedBy?: number[], openPr?: number, pull_request?: unknown }>} issues open issues (pull requests
 *   are ignored); `blockedBy` holds GitHub's native blocked-by issue numbers that are still open, and
 *   `openPr` the open pull request that already closes or names the issue
 * @returns {{ queue: object[], excluded: Array<{ number: number, reason: string }> }}
 */
export function buildQueue(issues, held = loadHeld()) {
  const real = issues.filter((i) => !i.pull_request);
  const openNumbers = new Set(real.map((i) => i.number));
  const queue = [];
  const excluded = [];
  for (const issue of real) {
    const reason = exclusionReason(issue, openNumbers, held);
    if (reason) {
      excluded.push({ number: issue.number, reason });
      continue;
    }
    const labels = labelNames(issue);
    queue.push({
      number: issue.number,
      title: issue.title ?? "",
      labels,
      milestone: milestoneTitle(issue) || null,
      priority: priorityRank(labels),
      kind: kindRank(labels),
      wave: waveNumber(issue),
    });
  }
  queue.sort((a, b) => a.priority - b.priority || a.kind - b.kind || a.wave - b.wave || a.number - b.number);
  for (const item of queue) if (!Number.isFinite(item.wave)) item.wave = null;
  excluded.sort((a, b) => a.number - b.number);
  return { queue, excluded };
}

function gh(args, cwd) {
  const res = spawnSync("gh", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.error || res.status !== 0) {
    throw new Error(`gh ${args.join(" ")} failed: ${(res.stderr || res.error?.message || "").trim()}`);
  }
  return JSON.parse(res.stdout || "null");
}

/** The issue an open pull request works on: its `Closes #N` lines, else its `<type>/<N>-…` branch. */
export function issuesOfPull(pull) {
  const closing = extractClosingIssues(pull.body ?? "");
  if (closing.length) return closing;
  const m = /^[a-z]+\/(\d+)-/.exec(pull.head?.ref ?? "");
  return m ? [Number(m[1])] : [];
}

/** Every open issue (REST, page by page), with its open PR and still-open native blocked-by links. */
export function fetchOpenIssues(repo, { cwd = DEFAULT_ROOT, run = gh } = {}) {
  const issues = [];
  for (let page = 1; ; page++) {
    const batch = run(["api", `repos/${repo}/issues?state=open&per_page=100&page=${page}`], cwd) ?? [];
    issues.push(...batch.filter((i) => !i.pull_request));
    if (batch.length < 100) break;
  }
  const openNumbers = new Set(issues.map((i) => i.number));
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  for (let page = 1; ; page++) {
    const pulls = run(["api", `repos/${repo}/pulls?state=open&per_page=100&page=${page}`], cwd) ?? [];
    for (const pull of pulls) {
      for (const n of issuesOfPull(pull)) {
        const issue = byNumber.get(n);
        if (issue && !issue.openPr) issue.openPr = pull.number;
      }
    }
    if (pulls.length < 100) break;
  }
  for (const issue of issues) {
    // Only issues that pass the label filters need their links; this keeps the call count low.
    if (exclusionReason({ ...issue, body: "" }, new Set())) continue;
    try {
      const links = run(["api", `repos/${repo}/issues/${issue.number}/dependencies/blocked_by`], cwd) ?? [];
      issue.blockedBy = links.filter((b) => b.state === "open").map((b) => b.number);
    } catch (err) {
      process.stderr.write(`warning: blocked-by links of #${issue.number} not read: ${err.message}\n`);
    }
  }
  return issues;
}

function formatQueue({ queue }, limit) {
  const shown = limit ? queue.slice(0, limit) : queue;
  if (!shown.length) return "No open, unblocked issue to pick.";
  return shown
    .map((i) => {
      const priority = i.labels.find((l) => l.startsWith("priority:"))?.slice(9) ?? "none";
      return `#${i.number}\t${priority}\t${i.title}`;
    })
    .join("\n");
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const issues = opts.input
    ? JSON.parse(readFileSync(opts.input, "utf8"))
    : fetchOpenIssues(opts.repo ?? resolveRepo());
  const result = buildQueue(issues);
  if (opts.json) {
    const queue = opts.limit ? result.queue.slice(0, opts.limit) : result.queue;
    console.log(JSON.stringify({ queue, excluded: result.excluded }, null, 2));
  } else console.log(formatQueue(result, opts.limit));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
