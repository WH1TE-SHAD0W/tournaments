#!/usr/bin/env node
// Gather a GitHub issue, its cited requirement IDs, and their full spec sections (FAC-013 items 1, 4).
//
// Usage:
//   node factory/scripts/gather-ticket.mjs <issue-number> [--json]
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");
const REQ_ID_RE = /\b[A-Z][A-Z0-9]{2,3}-\d{3}\b/g;
const SPEC_HEADING_RE = /^### ([A-Z][A-Z0-9]{2,3}-\d{3})\b(.*)$/;

/**
 * Parse CLI arguments for gather-ticket.
 * @param {string[]} argv
 * @returns {{ issueNumber: number, json: boolean }}
 */
export function parseArgs(argv) {
  let issueRaw = null;
  let json = false;

  for (const arg of argv) {
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    if (issueRaw !== null) {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
    issueRaw = arg;
  }

  if (issueRaw === null) {
    throw new Error("Usage: node factory/scripts/gather-ticket.mjs <issue-number> [--json]");
  }

  const m = /^#?([1-9]\d*)$/.exec(issueRaw.trim());
  if (!m) {
    throw new Error(`Invalid issue number: ${issueRaw}`);
  }

  return { issueNumber: Number.parseInt(m[1], 10), json };
}

/**
 * Extract `owner/repo` from an origin git remote URL (HTTPS or SSH).
 * @param {string} remoteUrl
 * @returns {string}
 */
export function parseRepoFromRemoteUrl(remoteUrl) {
  const trimmed = String(remoteUrl ?? "").trim();
  if (!trimmed) {
    throw new Error("Empty origin remote URL");
  }

  // SCP-style SSH: git@github.com:owner/repo.git
  const scpMatch = /^[^@/\s]+@[^:/\s]+:([^/\s]+\/[^/\s]+?)(?:\.git)?\/*$/.exec(trimmed);
  if (scpMatch) {
    return scpMatch[1];
  }

  // Standard URL: https://github.com/owner/repo(.git), ssh://git@github.com/owner/repo(.git)
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Unsupported origin remote URL: ${trimmed}`);
  }

  const cleanedPath = parsed.pathname.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "");
  const parts = cleanedPath.split("/").filter(Boolean);
  if (parts.length !== 2) {
    throw new Error(`Could not resolve owner/repo from origin remote URL: ${trimmed}`);
  }

  return `${parts[0]}/${parts[1]}`;
}

function defaultRunCommand(cmd, args, cwd) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8" });
}

/**
 * Resolve `owner/repo` from `git remote get-url origin`.
 * @param {{ cwd?: string, runCommand?: typeof defaultRunCommand }} [options]
 * @returns {string}
 */
export function resolveRepo({ cwd = DEFAULT_ROOT, runCommand = defaultRunCommand } = {}) {
  const res = runCommand("git", ["remote", "get-url", "origin"], cwd);
  if (res.error || res.status !== 0) {
    const detail = (res.stderr || res.error?.message || `exit ${res.status}`).trim();
    throw new Error(`Failed to read origin remote URL: ${detail}`);
  }
  return parseRepoFromRemoteUrl(res.stdout);
}

/**
 * Fetch a GitHub issue with body and comments via `gh issue view`.
 * @param {number} issueNumber
 * @param {string} repo
 * @param {{ cwd?: string, runCommand?: typeof defaultRunCommand }} [options]
 */
export function fetchIssue(issueNumber, repo, { cwd = DEFAULT_ROOT, runCommand = defaultRunCommand } = {}) {
  const res = runCommand(
    "gh",
    ["issue", "view", String(issueNumber), "--repo", repo, "--json", "number,title,state,labels,body,comments"],
    cwd,
  );
  if (res.error || res.status !== 0) {
    const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
    throw new Error(`Failed to fetch issue #${issueNumber} from ${repo}: ${detail}`);
  }

  let data;
  try {
    data = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`Invalid JSON returned by gh for issue #${issueNumber}: ${err.message}`);
  }

  if (!data || typeof data.number !== "number") {
    throw new Error(`Unexpected response when fetching issue #${issueNumber} from ${repo}`);
  }

  return {
    number: data.number,
    title: data.title ?? "",
    state: data.state ?? "",
    labels: Array.isArray(data.labels) ? data.labels : [],
    body: typeof data.body === "string" ? data.body : "",
    comments: Array.isArray(data.comments) ? data.comments : [],
  };
}

/**
 * Extract deduplicated requirement IDs in order of appearance.
 * @param {string} text
 * @returns {string[]}
 */
export function extractRequirementIds(text) {
  if (typeof text !== "string" || !text) return [];
  const seen = new Set();
  const ordered = [];
  for (const match of text.matchAll(REQ_ID_RE)) {
    const id = match[0];
    if (!seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  return ordered;
}

/**
 * Parse requirement sections (`### <ID> ...` up to next `###`/`##`/EOF) from a spec file.
 * @param {string} content
 * @param {string} file
 * @returns {Map<string, { id: string, file: string, title: string, status: string | null, hasOpen: boolean, open: string | null, text: string }>}
 */
export function parseSpecContent(content, file) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const sections = new Map();

  let currentId = null;
  let currentTitle = "";
  let buffer = [];

  const flush = () => {
    if (!currentId) return;
    while (buffer.length > 0 && buffer[buffer.length - 1].trim() === "") {
      buffer.pop();
    }
    const text = buffer.join("\n");
    const statusMatch = /^- \*\*Status:\*\*\s*(.+)$/m.exec(text);
    const status = statusMatch ? statusMatch[1].trim() : null;
    const openMatch = /^(?:-\s+)?\*\*Open:\*\*\s*(.*)$/m.exec(text);
    const hasOpen = Boolean(openMatch);
    const open = openMatch ? openMatch[1].trim() : null;

    sections.set(currentId, {
      id: currentId,
      file,
      title: currentTitle,
      status,
      hasOpen,
      open,
      text,
    });

    currentId = null;
    currentTitle = "";
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = SPEC_HEADING_RE.exec(line);
    if (headingMatch) {
      flush();
      currentId = headingMatch[1];
      currentTitle = headingMatch[2].trim();
      buffer.push(line);
      continue;
    }

    if (currentId && /^#{2,3}\s/.test(line)) {
      flush();
      continue;
    }

    if (currentId) {
      buffer.push(line);
    }
  }

  flush();
  return sections;
}

/**
 * Load all requirements from `docs/specs/*.md` (excluding `README.md`).
 * @param {string} specsDir
 */
export function loadSpecs(specsDir = join(DEFAULT_ROOT, "docs", "specs")) {
  if (!existsSync(specsDir)) {
    throw new Error(`Specs directory not found: ${specsDir}`);
  }

  const files = readdirSync(specsDir)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .sort();

  const specs = new Map();
  for (const file of files) {
    const content = readFileSync(join(specsDir, file), "utf8");
    const parsed = parseSpecContent(content, file);
    for (const [id, entry] of parsed) {
      if (specs.has(id)) {
        throw new Error(`Duplicate requirement ID ${id} in ${specs.get(id).file} and ${file}`);
      }
      specs.set(id, entry);
    }
  }
  return specs;
}

/**
 * Look up each cited requirement ID in the loaded specs and flag issues.
 * @param {string[]} citedIds
 * @param {Map<string, ReturnType<typeof parseSpecContent> extends Map<string, infer V> ? V : never>} specs
 */
export function evaluateRequirements(citedIds, specs) {
  return citedIds.map((id) => {
    const entry = specs.get(id);
    if (!entry) {
      return {
        id,
        found: false,
        file: null,
        status: null,
        hasOpen: false,
        open: null,
        flags: ["missing from docs/specs/"],
        text: null,
      };
    }

    const flags = [];
    if (entry.status !== "accepted") {
      flags.push(entry.status ? `status is "${entry.status}" (expected "accepted")` : 'missing Status line (expected "accepted")');
    }
    if (entry.hasOpen) {
      flags.push(`has **Open:** line${entry.open ? `: ${entry.open}` : ""}`);
    }

    return {
      id,
      found: true,
      file: entry.file,
      status: entry.status,
      hasOpen: entry.hasOpen,
      open: entry.open,
      flags,
      text: entry.text,
    };
  });
}

/**
 * Assemble the gathered ticket result from an issue object and a specs directory.
 */
export function gatherTicketFromIssue({ repo, issue, specsDir = join(DEFAULT_ROOT, "docs", "specs") }) {
  const citedIds = extractRequirementIds(issue.body ?? "");
  const specs = loadSpecs(specsDir);
  const requirements = evaluateRequirements(citedIds, specs);
  const flags = requirements
    .filter((req) => req.flags.length > 0)
    .map((req) => ({ id: req.id, flags: req.flags }));

  return {
    repo,
    issue,
    citedIds,
    requirements,
    flags,
  };
}

/**
 * End-to-end ticket gather: resolves repo, fetches issue via `gh`, loads specs, evaluates flags.
 */
export function gatherTicket(issueNumber, options = {}) {
  const cwd = options.cwd ?? DEFAULT_ROOT;
  const specsDir = options.specsDir ?? join(cwd, "docs", "specs");
  const runCommand = options.runCommand ?? defaultRunCommand;

  const repo = resolveRepo({ cwd, runCommand });
  const issue = fetchIssue(issueNumber, repo, { cwd, runCommand });
  return gatherTicketFromIssue({ repo, issue, specsDir });
}

/**
 * Format gathered ticket output as readable Markdown.
 */
export function formatMarkdown(result) {
  const { repo, issue, citedIds, requirements, flags } = result;
  const labels = issue.labels.map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
  const lines = [
    `# ${repo}#${issue.number} — ${issue.title}`,
    "",
    `- **State:** ${issue.state || "unknown"}`,
    `- **Labels:** ${labels.length ? labels.join(", ") : "(none)"}`,
    `- **Cited requirements:** ${citedIds.length ? citedIds.join(", ") : "(none)"}`,
    "",
    "## Body",
    "",
    (issue.body || "(empty)").replace(/\r\n/g, "\n").trimEnd(),
    "",
    `## Comments (${issue.comments.length})`,
    "",
  ];

  if (issue.comments.length === 0) {
    lines.push("(none)", "");
  } else {
    issue.comments.forEach((c, idx) => {
      const author = c.author?.login ?? "unknown";
      const when = c.createdAt ? ` (${c.createdAt})` : "";
      lines.push(`### Comment ${idx + 1} — @${author}${when}`, "", (c.body || "").replace(/\r\n/g, "\n").trimEnd(), "");
    });
  }

  lines.push("## Flags", "");
  if (flags.length === 0) {
    lines.push("None.", "");
  } else {
    for (const f of flags) {
      lines.push(`- **${f.id}:** ${f.flags.join("; ")}`);
    }
    lines.push("");
  }

  lines.push("## Requirement specs", "");
  if (requirements.length === 0) {
    lines.push("(none)", "");
  } else {
    for (const req of requirements) {
      if (!req.found) {
        lines.push(`### ${req.id} [MISSING]`, "", `- **Flag:** ${req.flags.join("; ")}`, "");
        continue;
      }
      if (req.flags.length > 0) {
        lines.push(`> **Flag (${req.id}):** ${req.flags.join("; ")}`, "");
      }
      lines.push(`*Source: \`docs/specs/${req.file}\` (${req.flags.length ? "flagged" : "ok"})*`, "", req.text, "");
    }
  }

  return lines.join("\n");
}

function main() {
  try {
    const { issueNumber, json } = parseArgs(process.argv.slice(2));
    const result = gatherTicket(issueNumber);
    const output = json ? JSON.stringify(result, null, 2) + "\n" : formatMarkdown(result);
    process.stdout.write(output);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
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
  main();
}
