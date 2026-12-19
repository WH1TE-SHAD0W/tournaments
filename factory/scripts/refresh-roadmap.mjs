#!/usr/bin/env node
// Generates and checks the roadmap status view between <!-- roadmap-status:start -->
// and <!-- roadmap-status:end --> in docs/roadmap.md from GitHub Issues (FAC-015).
// Zero external npm dependencies; runs on Node 22+.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { extractRequirementIds, loadSpecs, resolveRepo } from "./gather-ticket.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");
const DEFAULT_ROADMAP_PATH = join(DEFAULT_ROOT, "docs", "roadmap.md");
const DEFAULT_SPECS_DIR = join(DEFAULT_ROOT, "docs", "specs");

export const START_MARKER = "<!-- roadmap-status:start -->";
export const END_MARKER = "<!-- roadmap-status:end -->";

const GRAPHQL_QUERY = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $endCursor, orderBy: { field: CREATED_AT, direction: ASC }) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        number
        title
        state
        stateReason
        url
        body
        milestone {
          number
          title
          url
        }
        labels(first: 30) {
          nodes {
            name
          }
        }
        blockedBy(first: 50) {
          nodes {
            number
            state
          }
        }
        parent {
          number
          title
        }
      }
    }
  }
}`;

/**
 * Parse CLI arguments for refresh-roadmap.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  let mode = "stdout";
  let modeSet = false;
  let inputPath = null;
  let roadmapPath = DEFAULT_ROADMAP_PATH;
  let specsDir = DEFAULT_SPECS_DIR;
  let repo = null;
  let basePath = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--write") {
      if (modeSet && mode !== "write") {
        throw new Error("Cannot combine --write and --check.");
      }
      mode = "write";
      modeSet = true;
      continue;
    }
    if (arg === "--check") {
      if (modeSet && mode !== "check") {
        throw new Error("Cannot combine --write and --check.");
      }
      mode = "check";
      modeSet = true;
      continue;
    }
    if (arg === "--verify-markers-only") {
      if (modeSet && mode !== "verify") {
        throw new Error("Use only one of --write, --check and --verify-markers-only.");
      }
      mode = "verify";
      modeSet = true;
      continue;
    }
    if (arg === "--base") {
      const next = argv[++i];
      if (!next) throw new Error("Missing value for --base.");
      basePath = next;
      continue;
    }
    if (arg === "--input") {
      const next = argv[++i];
      if (!next) throw new Error("Missing value for --input.");
      inputPath = next;
      continue;
    }
    if (arg === "--roadmap") {
      const next = argv[++i];
      if (!next) throw new Error("Missing value for --roadmap.");
      roadmapPath = next;
      continue;
    }
    if (arg === "--specs-dir") {
      const next = argv[++i];
      if (!next) throw new Error("Missing value for --specs-dir.");
      specsDir = next;
      continue;
    }
    if (arg === "--repo") {
      const next = argv[++i];
      if (!next) throw new Error("Missing value for --repo.");
      repo = next;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  if (mode === "verify" && !basePath) {
    throw new Error("--verify-markers-only needs --base <path to the roadmap before the refresh>.");
  }
  if (mode !== "verify" && basePath) {
    throw new Error("--base is used only with --verify-markers-only.");
  }
  return { mode, inputPath, roadmapPath, specsDir, repo, basePath };
}

/**
 * Normalize label arrays from GraphQL (`{ nodes: [...] }`), REST (`[{ name }]`), or `string[]`.
 * @param {unknown} rawLabels
 * @returns {string[]}
 */
function normalizeLabels(rawLabels) {
  const list = Array.isArray(rawLabels)
    ? rawLabels
    : Array.isArray(rawLabels?.nodes)
      ? rawLabels.nodes
      : [];
  return [...new Set(list.map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean))].sort();
}

/**
 * Normalize blockedBy arrays from GraphQL (`{ nodes: [...] }`), numbers, or objects.
 * @param {unknown} rawBlockedBy
 * @returns {Array<{ number: number, state: string | null }>}
 */
function normalizeBlockedBy(rawBlockedBy) {
  const list = Array.isArray(rawBlockedBy)
    ? rawBlockedBy
    : Array.isArray(rawBlockedBy?.nodes)
      ? rawBlockedBy.nodes
      : [];
  const byNum = new Map();
  for (const item of list) {
    const num = typeof item === "number" ? item : item?.number;
    if (!Number.isInteger(num) || num <= 0) continue;
    const rawState = typeof item === "object" && item?.state ? String(item.state).toUpperCase() : null;
    byNum.set(num, { number: num, state: rawState });
  }
  return [...byNum.values()].sort((a, b) => a.number - b.number);
}

/**
 * Normalize a raw issue object into a uniform structure.
 * @param {Record<string, any>} raw
 */
export function normalizeIssue(raw) {
  const number = Number(raw?.number);
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(`Invalid issue number: ${raw?.number}`);
  }
  const state = String(raw?.state ?? "OPEN").toUpperCase() === "CLOSED" ? "CLOSED" : "OPEN";
  const rawReason = raw?.stateReason ?? raw?.state_reason ?? null;
  const stateReason = rawReason ? String(rawReason).toUpperCase() : null;
  const milestone = raw?.milestone
    ? {
        number: Number.isInteger(raw.milestone.number) ? raw.milestone.number : null,
        title: String(raw.milestone.title ?? ""),
        url: raw.milestone.url ? String(raw.milestone.url) : null,
      }
    : null;

  return {
    number,
    title: String(raw?.title ?? ""),
    state,
    stateReason,
    url: raw?.url ? String(raw.url) : null,
    body: typeof raw?.body === "string" ? raw.body : "",
    milestone,
    labels: normalizeLabels(raw?.labels),
    blockedBy: normalizeBlockedBy(raw?.blockedBy),
    parent: raw?.parent?.number
      ? { number: Number(raw.parent.number), title: String(raw.parent.title ?? "") }
      : null,
  };
}

/** GitHub close reasons that mean the work was dropped, not delivered. */
const NOT_PLANNED_REASONS = new Set(["NOT_PLANNED", "DUPLICATE"]);

/**
 * Whether a normalized issue was closed without being delivered (not planned or duplicate).
 * @param {{ state: string, stateReason?: string | null }} issue
 */
export function isNotPlanned(issue) {
  return issue.state === "CLOSED" && NOT_PLANNED_REASONS.has(issue.stateReason ?? "");
}

/**
 * Extract blocker issue numbers declared in an issue body via `Depends on:` or `Blocked by:` lines.
 * @param {string} body
 * @returns {number[]}
 */
export function extractBodyBlockers(body) {
  if (typeof body !== "string" || !body) return [];
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const seen = new Set();
  let fenceChar = null;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!fenceChar) fenceChar = ch;
      else if (fenceChar === ch) fenceChar = null;
      continue;
    }
    if (fenceChar) continue;

    if (/\b(?:depends\s+on|blocked\s+by)\b\s*:/i.test(line)) {
      for (const m of line.matchAll(/#(\d+)\b/g)) {
        const num = Number(m[1]);
        if (Number.isInteger(num) && num > 0) seen.add(num);
      }
    }
  }

  return [...seen].sort((a, b) => a - b);
}

/**
 * Extract the parent epic number from `parent` or `Part of #N` in the body.
 * @param {{ parent?: { number: number } | null, body?: string }} issue
 * @returns {number | null}
 */
export function extractEpicNumber(issue) {
  if (issue.parent?.number && Number.isInteger(issue.parent.number)) {
    return issue.parent.number;
  }
  const body = typeof issue.body === "string" ? issue.body : "";
  const match = /\bPart\s+of\s+#(\d+)\b/i.exec(body);
  return match ? Number(match[1]) : null;
}

/**
 * Map a wave/factory issue to its wave descriptor, or `null` if it is an epic,
 * Phase 7 issue, or standalone non-wave task.
 * @param {{ labels: string[], milestone: { number: number | null, title: string, url: string | null } | null }} issue
 */
export function classifyWave(issue) {
  if (issue.labels.includes("type:epic")) return null;
  if (!issue.milestone) return null;

  const title = issue.milestone.title || "";
  if (/^Phase\s*7\b/i.test(title)) return null;

  const waveMatch = /^Wave\s+([0-7])\b/i.exec(title);
  if (waveMatch) {
    const waveNum = Number(waveMatch[1]);
    return {
      key: `wave-${waveNum}`,
      label: String(waveNum),
      order: waveNum,
      title,
      url: issue.milestone.url,
    };
  }

  if (/^Factory\b/i.test(title)) {
    return {
      key: "factory",
      label: "—",
      order: 8,
      title,
      url: issue.milestone.url,
    };
  }

  if (issue.milestone.number !== null && issue.milestone.number >= 1 && issue.milestone.number <= 8) {
    const waveNum = issue.milestone.number - 1;
    return {
      key: `wave-${waveNum}`,
      label: String(waveNum),
      order: waveNum,
      title: title || `Wave ${waveNum}`,
      url: issue.milestone.url,
    };
  }

  if (issue.milestone.number === 9) {
    return {
      key: "factory",
      label: "—",
      order: 8,
      title: title || "Factory (if it saves time)",
      url: issue.milestone.url,
    };
  }

  return null;
}

/**
 * Return the set of requirement IDs in `docs/specs/*.md` (excluding `README.md`)
 * that currently carry an `**Open:**` line.
 * @param {string} [specsDir]
 * @returns {Set<string>}
 */
export function collectOpenRequirements(specsDir = DEFAULT_SPECS_DIR) {
  const specs = loadSpecs(specsDir);
  const open = new Set();
  for (const [id, entry] of specs) {
    if (entry.hasOpen) open.add(id);
  }
  return open;
}

function issueLink(issue, repo) {
  const url = issue.url || (repo ? `https://github.com/${repo}/issues/${issue.number}` : null);
  return url ? `[#${issue.number}](${url})` : `#${issue.number}`;
}

function epicShortTitle(epicIssue, epicNumber) {
  if (!epicIssue) return `#${epicNumber}`;
  const clean = epicIssue.title.replace(/^Epic:\s*/i, "").trim();
  const short = clean.length > 44 ? `${clean.slice(0, 41).trimEnd()}...` : clean;
  return `#${epicNumber} ${short}`;
}

/**
 * Make an issue title safe to commit inside the status view: no HTML (so no marker
 * look-alike such as `<!-- roadmap-status:end -->`) and no line breaks.
 * @param {string} title
 */
export function escapeTitle(title) {
  return String(title)
    .replace(/[\r\n]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeMermaidText(text) {
  return String(text).replace(/"/g, "'").replace(/[<>]/g, "");
}

/**
 * Compute Tarjan strongly connected components on a directed graph `{ keys, edges }`.
 * Deterministic when `keys` and adjacency lists are sorted.
 */
function findStronglyConnectedComponents(keys, adj) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      components.push(comp);
    }
  }

  for (const k of keys) {
    if (!indices.has(k)) strongConnect(k);
  }
  return components;
}

/**
 * Build a deterministic Mermaid dependency graph over `(wave, epic, owner)` boxes.
 */
function buildDependencyGraph({ classifiedTasks, issuesByNumber, repo }) {
  if (classifiedTasks.length === 0) return null;

  const boxMap = new Map();
  const taskToBoxKey = new Map();

  for (const task of classifiedTasks) {
    const epicNumber = task.epicNumber ?? task.number;
    const isOwner = task.isOwnerAction || task.openCitedRequirements.length > 0;
    const boxKey = `${task.wave.order}:${epicNumber}:${isOwner ? 1 : 0}`;
    taskToBoxKey.set(task.number, boxKey);

    let box = boxMap.get(boxKey);
    if (!box) {
      box = {
        key: boxKey,
        wave: task.wave,
        epicNumber,
        isOwner,
        tasks: [],
      };
      boxMap.set(boxKey, box);
    }
    box.tasks.push(task);
  }

  const boxKeys = [...boxMap.keys()].sort((a, b) => {
    const ba = boxMap.get(a);
    const bb = boxMap.get(b);
    return (
      ba.wave.order - bb.wave.order ||
      ba.epicNumber - bb.epicNumber ||
      Number(ba.isOwner) - Number(bb.isOwner)
    );
  });

  const adj = new Map(boxKeys.map((k) => [k, new Set()]));
  for (const task of classifiedTasks) {
    const targetBox = taskToBoxKey.get(task.number);
    for (const blockerNum of task.blockerNumbers) {
      const sourceBox = taskToBoxKey.get(blockerNum);
      if (sourceBox && sourceBox !== targetBox) {
        adj.get(sourceBox).add(targetBox);
      }
    }
  }

  const sortedAdj = new Map(boxKeys.map((k) => [k, [...adj.get(k)].sort()]));
  const sccs = findStronglyConnectedComponents(boxKeys, sortedAdj);

  // Merge SCCs into DAG nodes; sort nodes deterministically by earliest wave/epic/owner.
  const boxToNodeIdx = new Map();
  const rawNodes = sccs.map((comp) => {
    const members = comp
      .map((k) => boxMap.get(k))
      .sort(
        (a, b) =>
          a.wave.order - b.wave.order ||
          a.epicNumber - b.epicNumber ||
          Number(a.isOwner) - Number(b.isOwner),
      );
    const primary = members[0];
    const allTasks = members.flatMap((m) => m.tasks);
    const doneCount = allTasks.filter((t) => t.group === "done").length;
    const startableCount = allTasks.filter((t) => t.group === "startable").length;
    const needsOwnerCount = allTasks.filter((t) => t.group === "needs-owner").length;
    const isOwner = members.every((m) => m.isOwner);

    let statusClass = "locked";
    if (doneCount === allTasks.length) {
      statusClass = "done";
    } else if (startableCount > 0) {
      statusClass = isOwner ? "needsOwner" : "startable";
    } else if (needsOwnerCount > 0) {
      statusClass = "needsOwner";
    } else if (isOwner) {
      statusClass = "lockedOwner";
    }

    const lines = members.map((m) => {
      const epicIssue = issuesByNumber.get(m.epicNumber);
      const count = m.tasks.filter((t) => t.group === "done").length;
      const suffix = count > 0 ? `${count}/${m.tasks.length}` : `${m.tasks.length}`;
      const ownerTag = m.isOwner && !/owner/i.test(epicIssue?.title ?? "") ? " · owner" : "";
      return `${escapeMermaidText(epicShortTitle(epicIssue, m.epicNumber))}${ownerTag} (${suffix})`;
    });

    const primaryEpic = issuesByNumber.get(primary.epicNumber);
    const clickUrl =
      primaryEpic?.url ||
      (repo ? `https://github.com/${repo}/issues/${primary.epicNumber}` : null);

    return {
      comp,
      wave: primary.wave,
      epicNumber: primary.epicNumber,
      isOwner,
      statusClass,
      label: lines.join("<br/>"),
      clickUrl,
    };
  });

  rawNodes.sort(
    (a, b) =>
      a.wave.order - b.wave.order ||
      a.epicNumber - b.epicNumber ||
      Number(a.isOwner) - Number(b.isOwner),
  );

  rawNodes.forEach((node, idx) => {
    node.id = `g${idx}`;
    for (const k of node.comp) boxToNodeIdx.set(k, idx);
  });

  // Build DAG edges between merged nodes and apply transitive reduction.
  const dagAdj = rawNodes.map(() => new Set());
  for (const fromBox of boxKeys) {
    const u = boxToNodeIdx.get(fromBox);
    for (const toBox of adj.get(fromBox)) {
      const v = boxToNodeIdx.get(toBox);
      if (u !== v) dagAdj[u].add(v);
    }
  }

  // Compute reachability for transitive reduction.
  const reachable = rawNodes.map((_, start) => {
    const seen = new Set();
    const stack = [...dagAdj[start]];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const next of dagAdj[cur]) stack.push(next);
    }
    return seen;
  });

  const edges = [];
  for (let u = 0; u < rawNodes.length; u++) {
    for (const v of [...dagAdj[u]].sort((a, b) => a - b)) {
      let implied = false;
      for (const mid of dagAdj[u]) {
        if (mid !== v && reachable[mid].has(v)) {
          implied = true;
          break;
        }
      }
      if (!implied) {
        edges.push({
          from: rawNodes[u].id,
          to: rawNodes[v].id,
          dotted: rawNodes[u].isOwner,
        });
      }
    }
  }

  const lines = ["flowchart TB"];
  const byWave = new Map();
  for (const node of rawNodes) {
    if (!byWave.has(node.wave.order)) {
      byWave.set(node.wave.order, { wave: node.wave, nodes: [] });
    }
    byWave.get(node.wave.order).nodes.push(node);
  }

  for (const waveOrder of [...byWave.keys()].sort((a, b) => a - b)) {
    const { wave, nodes } = byWave.get(waveOrder);
    const subId = wave.key === "factory" ? "WF" : `W${wave.order}`;
    lines.push(`  subgraph ${subId}["${escapeMermaidText(wave.title)}"]`);
    lines.push("    direction LR");
    for (const n of nodes) {
      lines.push(`    ${n.id}["${n.label}"]`);
    }
    lines.push("  end");
  }

  for (const e of edges) {
    lines.push(`  ${e.from} ${e.dotted ? "-.->" : "-->"} ${e.to}`);
  }

  for (const n of rawNodes) {
    if (n.clickUrl) {
      lines.push(`  click ${n.id} "${n.clickUrl}"`);
    }
  }

  lines.push(
    "  classDef done fill:#16A34A,color:#FFFFFF,stroke:#15803D",
    "  classDef startable fill:#2563EB,color:#FFFFFF,stroke:#1D4ED8",
    "  classDef needsOwner fill:#FF6A13,color:#0B0B10,stroke:#2563EB,stroke-width:3px",
    "  classDef locked fill:#334155,color:#CBD5E1,stroke:#475569",
    "  classDef lockedOwner fill:#7C2D12,color:#FED7AA,stroke:#9A3412",
  );

  for (const cls of ["done", "startable", "needsOwner", "locked", "lockedOwner"]) {
    const ids = rawNodes.filter((n) => n.statusClass === cls).map((n) => n.id);
    if (ids.length > 0) {
      lines.push(`  class ${ids.join(",")} ${cls}`);
    }
  }

  return lines.join("\n");
}

/**
 * Compute deterministic roadmap status groups, wave counts, and dependency graph
 * from normalized or raw issues and open requirement IDs.
 * @param {{ issues: Array<Record<string, any>>, openRequirements?: Set<string> | string[], repo?: string | null }} params
 */
export function computeRoadmapStatus({ issues, openRequirements = new Set(), repo = null }) {
  const openReqSet = openRequirements instanceof Set ? openRequirements : new Set(openRequirements);
  const normalized = issues.map(normalizeIssue).sort((a, b) => a.number - b.number);
  const issuesByNumber = new Map(normalized.map((i) => [i.number, i]));

  const classifiedTasks = [];
  const notPlanned = [];
  for (const issue of normalized) {
    const wave = classifyWave(issue);
    if (!wave) continue;
    // Dropped work is neither done nor pending: keep it out of the counts and the graph.
    // As a blocker it still counts as closed (see openBlockers below).
    if (isNotPlanned(issue)) {
      notPlanned.push({ ...issue, wave });
      continue;
    }

    const nativeBlockers = issue.blockedBy.map((b) => b.number);
    const bodyBlockers = extractBodyBlockers(issue.body);
    const blockerNumbers = [...new Set([...nativeBlockers, ...bodyBlockers])]
      .filter((num) => num !== issue.number)
      .sort((a, b) => a - b);

    const openBlockers = blockerNumbers.filter((num) => {
      const blockerIssue = issuesByNumber.get(num);
      if (blockerIssue) return blockerIssue.state !== "CLOSED";
      const nativeNode = issue.blockedBy.find((b) => b.number === num);
      return nativeNode?.state ? nativeNode.state !== "CLOSED" : true;
    });

    const citedRequirements = extractRequirementIds(issue.body);
    const openCitedRequirements = citedRequirements.filter((id) => openReqSet.has(id));
    const isOwnerAction = issue.labels.includes("owner:action");

    let group;
    if (issue.state === "CLOSED") {
      group = "done";
    } else if (openBlockers.length > 0) {
      group = "locked";
    } else if (isOwnerAction || openCitedRequirements.length > 0) {
      group = "needs-owner";
    } else {
      group = "startable";
    }

    classifiedTasks.push({
      ...issue,
      wave,
      epicNumber: extractEpicNumber(issue),
      blockerNumbers,
      openBlockers,
      citedRequirements,
      openCitedRequirements,
      isOwnerAction,
      group,
    });
  }

  classifiedTasks.sort((a, b) => a.wave.order - b.wave.order || a.number - b.number);
  notPlanned.sort((a, b) => a.wave.order - b.wave.order || a.number - b.number);

  const waveMap = new Map();
  for (const task of classifiedTasks) {
    let entry = waveMap.get(task.wave.key);
    if (!entry) {
      entry = {
        key: task.wave.key,
        label: task.wave.label,
        order: task.wave.order,
        title: task.wave.title,
        url: task.wave.url,
        total: 0,
        done: 0,
        startable: 0,
        needsOwner: 0,
        locked: 0,
      };
      waveMap.set(task.wave.key, entry);
    }
    if (!entry.url && task.wave.url) entry.url = task.wave.url;
    entry.total += 1;
    if (task.group === "done") entry.done += 1;
    else if (task.group === "startable") entry.startable += 1;
    else if (task.group === "needs-owner") entry.needsOwner += 1;
    else entry.locked += 1;
  }

  const waves = [...waveMap.values()].sort((a, b) => a.order - b.order);
  const groups = {
    done: classifiedTasks.filter((t) => t.group === "done"),
    startable: classifiedTasks.filter((t) => t.group === "startable"),
    needsOwner: classifiedTasks.filter((t) => t.group === "needs-owner"),
    locked: classifiedTasks.filter((t) => t.group === "locked"),
    notPlanned,
  };

  const totals = {
    total: classifiedTasks.length,
    done: groups.done.length,
    startable: groups.startable.length,
    needsOwner: groups.needsOwner.length,
    locked: groups.locked.length,
  };

  const referencedEpics = new Set(
    classifiedTasks.map((t) => t.epicNumber).filter((n) => Number.isInteger(n)),
  );
  const epicCount =
    referencedEpics.size > 0
      ? referencedEpics.size
      : normalized.filter(
          (i) =>
            i.labels.includes("type:epic") &&
            !/\bphase\s*7\b/i.test(i.milestone?.title ?? "") &&
            !/\bphase\s*7\b/i.test(i.title),
        ).length;

  const mermaidGraph = buildDependencyGraph({ classifiedTasks, issuesByNumber, repo });

  return {
    repo,
    epicCount,
    totals,
    waves,
    groups,
    tasks: classifiedTasks,
    mermaidGraph,
  };
}

function groupByWave(tasks) {
  const byWave = new Map();
  for (const t of tasks) {
    if (!byWave.has(t.wave.order)) {
      byWave.set(t.wave.order, { wave: t.wave, items: [] });
    }
    byWave.get(t.wave.order).items.push(t);
  }
  return [...byWave.values()].sort((a, b) => a.wave.order - b.wave.order);
}

/**
 * Render the deterministic Markdown block placed between the roadmap status markers.
 * @param {ReturnType<typeof computeRoadmapStatus>} status
 * @returns {string}
 */
export function renderRoadmapStatus(status) {
  const { repo, epicCount, totals, waves, groups, mermaidGraph } = status;
  const lines = [
    `Generated from live GitHub Issues: **${totals.total} wave/factory tasks** across **${epicCount} epics** (**${totals.done} done**, **${totals.startable} startable**, **${totals.needsOwner} needs the owner's decision**, **${totals.locked} locked**).`,
    "",
    "| Wave | Milestone | Total | Done | Startable | Needs owner | Locked |",
    "|---|---|---|---|---|---|---|",
  ];

  for (const w of waves) {
    const milestoneCell = w.url ? `[${w.title}](${w.url})` : w.title;
    lines.push(
      `| ${w.label} | ${milestoneCell} | ${w.total} | ${w.done} | ${w.startable} | ${w.needsOwner} | ${w.locked} |`,
    );
  }

  lines.push(
    `| **Total** | **Waves 0–7 + Factory** | **${totals.total}** | **${totals.done}** | **${totals.startable}** | **${totals.needsOwner}** | **${totals.locked}** |`,
    "",
  );

  // Startable group
  if (groups.startable.length === 0) {
    lines.push("- **Startable (0):** none");
  } else {
    lines.push(`- **Startable (${groups.startable.length}):**`);
    for (const t of groups.startable) {
      const waveTag = t.wave.label === "—" ? "Factory" : `Wave ${t.wave.label}`;
      lines.push(`  - ${waveTag}: ${issueLink(t, repo)} ${escapeTitle(t.title)}`);
    }
  }

  // Needs the owner's decision group
  if (groups.needsOwner.length === 0) {
    lines.push("- **Needs the owner's decision (0):** none");
  } else {
    lines.push(`- **Needs the owner's decision (${groups.needsOwner.length}):**`);
    for (const { wave, items } of groupByWave(groups.needsOwner)) {
      const waveTag = wave.label === "—" ? "Factory" : `Wave ${wave.label}`;
      const formatted = items.map((t) => {
        const reasons = [];
        if (t.isOwnerAction) reasons.push("`owner:action`");
        if (t.openCitedRequirements.length > 0) {
          reasons.push(`open: ${t.openCitedRequirements.join(", ")}`);
        }
        return `${issueLink(t, repo)} (${reasons.join("; ")})`;
      });
      lines.push(`  - ${waveTag} (${items.length}): ${formatted.join(", ")}`);
    }
  }

  // Done group
  if (groups.done.length === 0) {
    lines.push("- **Done (0):** none");
  } else {
    const byWave = groupByWave(groups.done).map(({ wave, items }) => {
      const waveTag = wave.label === "—" ? "Factory" : `Wave ${wave.label}`;
      const links = items.map((t) => issueLink(t, repo)).join(", ");
      return `${waveTag} (${items.length}): ${links}`;
    });
    lines.push(`- **Done (${groups.done.length}):** ${byWave.join("; ")}`);
  }

  // Locked group
  if (groups.locked.length === 0) {
    lines.push("- **Locked (0):** none");
  } else {
    const byWave = groupByWave(groups.locked).map(({ wave, items }) => {
      const waveTag = wave.label === "—" ? "Factory" : `Wave ${wave.label}`;
      return `${waveTag} (${items.length})`;
    });
    lines.push(`- **Locked (${groups.locked.length}):** ${byWave.join(", ")}`);
  }

  // Not planned: closed as not planned or duplicate; outside every count above
  const notPlanned = groups.notPlanned ?? [];
  if (notPlanned.length === 0) {
    lines.push("- **Not planned (0, not counted):** none");
  } else {
    const byWave = groupByWave(notPlanned).map(({ wave, items }) => {
      const waveTag = wave.label === "—" ? "Factory" : `Wave ${wave.label}`;
      const links = items.map((t) => issueLink(t, repo)).join(", ");
      return `${waveTag} (${items.length}): ${links}`;
    });
    lines.push(`- **Not planned (${notPlanned.length}, not counted):** ${byWave.join("; ")}`);
  }

  if (mermaidGraph) {
    lines.push(
      "",
      "<details>",
      "<summary>Dependency graph (generated from live blocked-by links)</summary>",
      "",
      "```mermaid",
      mermaidGraph,
      "```",
      "",
      "</details>",
    );
  }

  return lines.join("\n");
}

/**
 * Locate the exact start/end marker boundaries inside `docs/roadmap.md`.
 * @param {string} roadmapContent
 */
export function locateMarkers(roadmapContent) {
  const startIdx = roadmapContent.indexOf(START_MARKER);
  if (startIdx === -1) {
    throw new Error(`Missing start marker ${START_MARKER} in roadmap.`);
  }
  if (roadmapContent.indexOf(START_MARKER, startIdx + START_MARKER.length) !== -1) {
    throw new Error(`Duplicate start marker ${START_MARKER} in roadmap.`);
  }

  const endIdx = roadmapContent.indexOf(END_MARKER);
  if (endIdx === -1) {
    throw new Error(`Missing end marker ${END_MARKER} in roadmap.`);
  }
  if (roadmapContent.indexOf(END_MARKER, endIdx + END_MARKER.length) !== -1) {
    throw new Error(`Duplicate end marker ${END_MARKER} in roadmap.`);
  }
  if (endIdx < startIdx + START_MARKER.length) {
    throw new Error(`End marker ${END_MARKER} appears before ${START_MARKER}.`);
  }

  return {
    contentStart: startIdx + START_MARKER.length,
    contentEnd: endIdx,
  };
}

/**
 * Replace only the content strictly between the status markers in `roadmapContent`,
 * preserving everything outside the markers byte-for-byte.
 * @param {string} roadmapContent
 * @param {string} statusMarkdown
 * @returns {string}
 */
export function applyStatusToRoadmap(roadmapContent, statusMarkdown) {
  const { contentStart, contentEnd } = locateMarkers(roadmapContent);
  const eol = roadmapContent.includes("\r\n") ? "\r\n" : "\n";
  const innerLf = `\n${statusMarkdown.replace(/\r\n/g, "\n").trim()}\n`;
  const inner = eol === "\r\n" ? innerLf.replace(/\n/g, "\r\n") : innerLf;
  return `${roadmapContent.slice(0, contentStart)}${inner}${roadmapContent.slice(contentEnd)}`;
}

/**
 * Check whether the committed content between the status markers matches `statusMarkdown`.
 * @param {string} roadmapContent
 * @param {string} statusMarkdown
 * @returns {{ matches: boolean, committed: string, expected: string }}
 */
export function checkRoadmapStatus(roadmapContent, statusMarkdown) {
  const { contentStart, contentEnd } = locateMarkers(roadmapContent);
  const committed = roadmapContent.slice(contentStart, contentEnd).replace(/\r\n/g, "\n").trim();
  const expected = statusMarkdown.replace(/\r\n/g, "\n").trim();
  return {
    matches: committed === expected,
    committed,
    expected,
  };
}

/**
 * Check that `after` differs from `before` only strictly between the status markers
 * (ADR 0014: the refresh commit to `main` may change nothing else).
 * @param {string} before
 * @param {string} after
 * @returns {{ ok: boolean, reason: string | null }}
 */
export function verifyOnlyMarkersChanged(before, after) {
  let b;
  let a;
  try {
    b = locateMarkers(before);
    a = locateMarkers(after);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
  if (before.slice(0, b.contentStart) !== after.slice(0, a.contentStart)) {
    return { ok: false, reason: `Content before ${START_MARKER} changed.` };
  }
  if (before.slice(b.contentEnd) !== after.slice(a.contentEnd)) {
    return { ok: false, reason: `Content after ${END_MARKER} changed.` };
  }
  return { ok: true, reason: null };
}

/**
 * Check `git status --porcelain` output: the only change in the work tree may be an edit of
 * `roadmapRelPath` (ADR 0014). Nothing at all is also fine.
 * @param {string} porcelain
 * @param {string} [roadmapRelPath]
 * @returns {{ ok: boolean, reason: string | null }}
 */
export function verifyOnlyRoadmapFileChanged(porcelain, roadmapRelPath = "docs/roadmap.md") {
  const entries = String(porcelain ?? "")
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.length > 0);
  const others = entries.filter((l) => l !== ` M ${roadmapRelPath}` && l !== `M  ${roadmapRelPath}`);
  if (others.length > 0) {
    return { ok: false, reason: `Files other than ${roadmapRelPath} changed: ${others.join("; ")}.` };
  }
  return { ok: true, reason: null };
}

/**
 * Fetch all issues from GitHub GraphQL API using `GITHUB_TOKEN` + `fetch`,
 * falling back to `gh api graphql` when no token is provided.
 */
export async function fetchIssuesGraphql({
  repo,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "",
  graphqlUrl = process.env.GITHUB_GRAPHQL_URL || "https://api.github.com/graphql",
  fetchImpl = fetch,
  runCommand = spawnSync,
} = {}) {
  const parts = String(repo ?? "").split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid repository owner/name: "${repo}"`);
  }
  const [owner, name] = parts;
  const issues = [];
  let endCursor = null;

  while (true) {
    let payload;
    if (token) {
      const res = await fetchImpl(graphqlUrl, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "tournaments-roadmap-refresh",
        },
        body: JSON.stringify({
          query: GRAPHQL_QUERY,
          variables: { owner, name, endCursor },
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`GitHub GraphQL request failed (${res.status}): ${text}`);
      }
      payload = await res.json();
    } else {
      const args = [
        "api",
        "graphql",
        "-F",
        `owner=${owner}`,
        "-F",
        `name=${name}`,
        ...(endCursor ? ["-F", `endCursor=${endCursor}`] : []),
        "-f",
        `query=${GRAPHQL_QUERY}`,
      ];
      const res = runCommand("gh", args, { encoding: "utf8" });
      if (res.error || res.status !== 0) {
        const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
        throw new Error(`gh api graphql failed: ${detail}`);
      }
      payload = JSON.parse(res.stdout);
    }

    if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
      const msg = payload.errors.map((e) => e.message).join("; ");
      throw new Error(`GitHub GraphQL errors: ${msg}`);
    }

    const conn = payload?.data?.repository?.issues;
    if (!conn || !Array.isArray(conn.nodes)) {
      throw new Error("Unexpected GitHub GraphQL response: missing repository.issues.nodes.");
    }
    issues.push(...conn.nodes);

    if (!conn.pageInfo?.hasNextPage) break;
    endCursor = conn.pageInfo.endCursor;
    if (!endCursor) break;
  }

  return issues;
}

/**
 * Load issues from a JSON file (supports array of issues, `{ issues: [...] }`, or GraphQL `--slurp` pages).
 * @param {string} inputPath
 */
export function loadIssuesFromFile(inputPath) {
  let raw = readFileSync(inputPath, "utf8");
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const parsed = JSON.parse(raw);

  if (Array.isArray(parsed)) {
    if (parsed.length > 0 && parsed[0]?.data?.repository?.issues?.nodes) {
      return parsed.flatMap((page) => page.data.repository.issues.nodes);
    }
    return parsed;
  }
  if (parsed?.data?.repository?.issues?.nodes) {
    return parsed.data.repository.issues.nodes;
  }
  if (Array.isArray(parsed?.issues)) {
    return parsed.issues;
  }
  throw new Error(`Unsupported issues JSON format in ${inputPath}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.mode === "verify") {
    const roadmapAbs = resolve(opts.roadmapPath);
    const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(roadmapAbs), encoding: "utf8" });
    if (top.status !== 0) {
      console.error(`Refusing the refresh: ${opts.roadmapPath} is not in a git work tree.`);
      process.exit(1);
    }
    const repoRoot = top.stdout.trim();
    const status = spawnSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" });
    if (status.status !== 0) {
      console.error(`Refusing the refresh: git status failed: ${(status.stderr || "").trim()}`);
      process.exit(1);
    }
    const rel = relative(realpathSync(repoRoot), realpathSync(roadmapAbs)).split(sep).join("/");
    const files = verifyOnlyRoadmapFileChanged(status.stdout, rel);
    if (!files.ok) {
      console.error(`Refusing the refresh (ADR 0014): ${files.reason}`);
      process.exit(1);
    }
    const result = verifyOnlyMarkersChanged(
      readFileSync(opts.basePath, "utf8"),
      readFileSync(opts.roadmapPath, "utf8"),
    );
    if (!result.ok) {
      console.error(`Refusing the refresh: ${result.reason} Only the status view between the markers may change (ADR 0014).`);
      process.exit(1);
    }
    console.log(`Only the status view between the markers of ${rel} changed.`);
    return;
  }
  const repo = opts.repo || process.env.GITHUB_REPOSITORY || resolveRepo();
  const issues = opts.inputPath
    ? loadIssuesFromFile(opts.inputPath)
    : await fetchIssuesGraphql({ repo });

  const openRequirements = collectOpenRequirements(opts.specsDir);
  const status = computeRoadmapStatus({ issues, openRequirements, repo });
  const rendered = renderRoadmapStatus(status);

  if (opts.mode === "stdout") {
    process.stdout.write(`${rendered}\n`);
    return;
  }

  if (!existsSync(opts.roadmapPath)) {
    throw new Error(`Roadmap file not found: ${opts.roadmapPath}`);
  }
  const roadmapContent = readFileSync(opts.roadmapPath, "utf8");

  if (opts.mode === "check") {
    const result = checkRoadmapStatus(roadmapContent, rendered);
    if (!result.matches) {
      console.error(
        `Roadmap status view in ${opts.roadmapPath} differs from generated output (run \`node factory/scripts/refresh-roadmap.mjs --write\`).`,
      );
      process.exit(1);
    }
    console.log(
      `Roadmap status view is up to date (${status.totals.total} tasks: ${status.totals.done} done, ${status.totals.startable} startable, ${status.totals.needsOwner} needs owner, ${status.totals.locked} locked).`,
    );
    return;
  }

  if (opts.mode === "write") {
    const updated = applyStatusToRoadmap(roadmapContent, rendered);
    if (updated !== roadmapContent) {
      writeFileSync(opts.roadmapPath, updated, "utf8");
      console.log(`Updated roadmap status view in ${opts.roadmapPath}.`);
    } else {
      console.log(`Roadmap status view in ${opts.roadmapPath} is already current.`);
    }
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
