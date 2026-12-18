#!/usr/bin/env node
// Validates pull request bodies for a non-empty Lessons section, a Closes #N line
// (with FAC-012 item 6 exception for chore/roadmap-refresh, and a `Refs #N` line for the
// branch's own issue on a docs/<N>-… branch), and test lines for every requirement ID cited
// by linked issues (FAC-013 item 2). Zero external npm dependencies.
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CLOSING_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)\b/gi;
const CLOSING_LINE_RE = /^\s*(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(?:\d+|<N>)?\s*$/i;
const REFS_RE = /^\s*refs:?\s+#(\d+)\s*$/gim;
const DOCS_BRANCH_RE = /^docs\/(\d+)-/;
const REQ_ID_RE = /\b[A-Z][A-Z0-9]{2,3}-\d{3}\b/g;

/**
 * Remove HTML comments (`<!-- ... -->`) from Markdown text.
 * @param {string} text
 * @returns {string}
 */
export function stripHtmlComments(text) {
  if (typeof text !== "string" || !text) return "";
  return text.replace(/<!--[\s\S]*?-->/g, "");
}

/**
 * Remove HTML comments and fenced code blocks from Markdown text.
 * @param {string} text
 * @returns {string}
 */
export function stripCommentsAndFences(text) {
  const withoutComments = stripHtmlComments(text).replace(/\r\n/g, "\n");
  const lines = withoutComments.split("\n");
  const out = [];
  let fenceChar = null;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!fenceChar) {
        fenceChar = ch;
        continue;
      }
      if (fenceChar === ch) {
        fenceChar = null;
        continue;
      }
    }
    if (!fenceChar) {
      out.push(line);
    }
  }

  return out.join("\n");
}

/**
 * Extract the body text of a level-2 Markdown section (`## <headingName>`) outside fenced code blocks.
 * Returns `null` if the section heading is absent.
 * @param {string} body
 * @param {string} headingName
 * @returns {string | null}
 */
export function extractSection(body, headingName) {
  if (typeof body !== "string" || !body) return null;
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const headingPattern = new RegExp(`^${headingName}\\b`, "i");

  let fenceChar = null;
  let inSection = false;
  let found = false;
  const collected = [];

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!fenceChar) fenceChar = ch;
      else if (fenceChar === ch) fenceChar = null;
      if (inSection) collected.push(line);
      continue;
    }

    if (!fenceChar) {
      const hMatch = /^#{1,2}\s+(.+?)\s*$/.exec(line);
      if (hMatch) {
        const level = line.startsWith("##") ? 2 : 1;
        if (level === 2 && headingPattern.test(hMatch[1])) {
          found = true;
          inSection = true;
          continue;
        }
        if (inSection) {
          inSection = false;
        }
      }
    }

    if (inSection) {
      collected.push(line);
    }
  }

  return found ? collected.join("\n") : null;
}

/**
 * Extract unique positive issue numbers referenced by GitHub closing keywords
 * (`Closes #N`, `Fixes #N`, `Resolves #N`, case-insensitive) outside comments and code fences.
 * @param {string} body
 * @returns {number[]}
 */
export function extractClosingIssues(body) {
  const clean = stripCommentsAndFences(body);
  if (!clean) return [];
  const seen = new Set();
  for (const match of clean.matchAll(CLOSING_RE)) {
    const num = Number(match[1]);
    if (Number.isInteger(num) && num > 0) seen.add(num);
  }
  return [...seen];
}

/**
 * Extract deduplicated requirement IDs (`XXX-000` / `XXXX-000`) in order of appearance.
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
 * The issue a docs or spec PR serves without closing it: on a `docs/<N>-…` branch, a line
 * `Refs #<N>` for that same N (FAC-013 item 2). Returns the number, or null.
 * @param {string} body
 * @param {string | null | undefined} headRef
 * @returns {number | null}
 */
export function extractDocsRefsIssue(body, headRef) {
  const branch = DOCS_BRANCH_RE.exec(typeof headRef === "string" ? headRef : "");
  if (!branch) return null;
  const branchIssue = Number(branch[1]);
  const clean = stripCommentsAndFences(body);
  for (const match of clean.matchAll(REFS_RE)) {
    if (Number(match[1]) === branchIssue) return branchIssue;
  }
  return null;
}

function lookupIssue(issuesByNumber, issueNumber) {
  if (!issuesByNumber) return undefined;
  if (issuesByNumber instanceof Map) {
    return issuesByNumber.has(issueNumber)
      ? issuesByNumber.get(issueNumber)
      : issuesByNumber.get(String(issueNumber));
  }
  if (typeof issuesByNumber === "object") {
    return Object.hasOwn(issuesByNumber, issueNumber)
      ? issuesByNumber[issueNumber]
      : issuesByNumber[String(issueNumber)];
  }
  return undefined;
}

function stripTrailingClosingLines(sectionText) {
  return sectionText
    .split("\n")
    .filter((line) => !CLOSING_LINE_RE.test(line))
    .join("\n");
}

/**
 * Validate a PR body against FAC-013 item 2 (and FAC-012 item 6 for `chore/roadmap-refresh`).
 * @param {{
 *   body?: string | null,
 *   headRef?: string | null,
 *   issuesByNumber?: Map<number | string, { body?: string | null, pull_request?: unknown } | string | null> | Record<string, { body?: string | null, pull_request?: unknown } | string | null>
 * }} params
 */
export function validatePrBody({ body, headRef, issuesByNumber } = {}) {
  const normalizedBody = typeof body === "string" ? body.replace(/\r\n/g, "\n") : "";
  const isRoadmapRefresh = headRef === "chore/roadmap-refresh";
  const errors = [];

  // 1. Check ## Lessons section exists and is non-empty after stripping HTML comments, trailing Closes lines, and whitespace.
  const lessonsSection = extractSection(normalizedBody, "Lessons");
  if (lessonsSection === null) {
    errors.push("Missing `## Lessons` section in PR body.");
  } else {
    const lessonsClean = stripTrailingClosingLines(stripHtmlComments(lessonsSection)).trim();
    if (!lessonsClean) {
      errors.push('`## Lessons` section is empty (write "none" if there are no lessons).');
    }
  }

  // 2. Check Closes #<N> (or Fixes/Resolves #<N>), unless FAC-012 item 6 roadmap-refresh exception applies.
  const closingIssues = extractClosingIssues(normalizedBody);
  // A docs or spec PR may serve an issue that stays open (an epic, a feature built later) with
  // `Refs #<N>` for its branch's issue; it implements nothing, so no test lines are required.
  const docsRefsIssue = closingIssues.length === 0 ? extractDocsRefsIssue(normalizedBody, headRef) : null;
  const skipClosingAndReqs = (isRoadmapRefresh || docsRefsIssue !== null) && closingIssues.length === 0;

  if (closingIssues.length === 0 && !isRoadmapRefresh && docsRefsIssue === null) {
    errors.push(
      "Missing `Closes #<N>` (or `Fixes #<N>` / `Resolves #<N>`) line in PR body " +
        "(a docs/<N>-… branch whose issue stays open may end with `Refs #<N>` instead).",
    );
  }

  // 3. Verify every requirement ID cited in linked issue(s) appears in ## Tests.
  const requiredIds = [];
  const requiredSeen = new Set();

  if (!skipClosingAndReqs && closingIssues.length > 0) {
    for (const issueNumber of closingIssues) {
      const issue = lookupIssue(issuesByNumber, issueNumber);
      if (!issue) {
        errors.push(`Linked issue #${issueNumber} could not be loaded.`);
        continue;
      }
      if (typeof issue === "object" && issue.pull_request) {
        errors.push(`#${issueNumber} is a pull request, not an issue.`);
        continue;
      }
      const issueBody = typeof issue === "string" ? issue : (issue.body ?? "");
      for (const id of extractRequirementIds(issueBody)) {
        if (!requiredSeen.has(id)) {
          requiredSeen.add(id);
          requiredIds.push(id);
        }
      }
    }
  }

  let missingTestIds = [];
  if (requiredIds.length > 0) {
    const testsSection = extractSection(normalizedBody, "Tests");
    if (testsSection === null) {
      missingTestIds = [...requiredIds];
      errors.push(`Missing \`## Tests\` section in PR body (required for cited requirement ID(s): ${requiredIds.join(", ")}).`);
    } else {
      const cleanTests = stripHtmlComments(testsSection);
      const testedIds = new Set(extractRequirementIds(cleanTests));
      missingTestIds = requiredIds.filter((id) => !testedIds.has(id));
      if (missingTestIds.length > 0) {
        errors.push(`\`## Tests\` section is missing a test line for cited requirement ID(s): ${missingTestIds.join(", ")}.`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    isRoadmapRefresh,
    docsRefsIssue,
    closingIssues,
    requiredIds,
    missingTestIds,
  };
}

/**
 * Fetch a single GitHub issue via the GitHub REST API.
 */
export async function fetchIssue(
  issueNumber,
  { repository, token, apiUrl = "https://api.github.com", fetchImpl = fetch } = {},
) {
  const base = apiUrl.replace(/\/$/, "");
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "tournaments-pr-body-check",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const url = `${base}/repos/${repository}/issues/${issueNumber}`;
  const res = await fetchImpl(url, { method: "GET", headers });
  if (res.status === 404 || res.status === 410) {
    return null;
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub API GET /repos/${repository}/issues/${issueNumber} failed (${res.status}): ${text}`);
  }
  return await res.json();
}

/**
 * Process a GitHub Actions pull_request / pull_request_target event payload.
 */
export async function processPrEvent({
  payload,
  repository,
  token,
  apiUrl = "https://api.github.com",
  fetchImpl = fetch,
}) {
  const pr = payload?.pull_request;
  if (!pr) {
    throw new Error("Event payload does not contain pull_request.");
  }

  const body = typeof pr.body === "string" ? pr.body : "";
  const headRef = pr.head?.ref ?? "";
  const closingIssues = extractClosingIssues(body);
  const issuesByNumber = new Map();

  if (closingIssues.length > 0) {
    if (!repository) {
      throw new Error("Missing repository (GITHUB_REPOSITORY or payload.repository.full_name).");
    }
    for (const issueNumber of closingIssues) {
      const issue = await fetchIssue(issueNumber, { repository, token, apiUrl, fetchImpl });
      issuesByNumber.set(issueNumber, issue);
    }
  }

  return validatePrBody({ body, headRef, issuesByNumber });
}

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    throw new Error("Missing GITHUB_EVENT_PATH environment variable.");
  }

  const payload = JSON.parse(readFileSync(eventPath, "utf8"));
  const repository = process.env.GITHUB_REPOSITORY || payload?.repository?.full_name || "";
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  const apiUrl = process.env.GITHUB_API_URL || "https://api.github.com";

  const result = await processPrEvent({ payload, repository, token, apiUrl });

  if (!result.ok) {
    console.error("PR body check failed:");
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  if (result.isRoadmapRefresh && result.closingIssues.length === 0) {
    console.log("PR body check passed (FAC-012 item 6 chore/roadmap-refresh exception).");
  } else {
    const issuesLabel = result.closingIssues.map((n) => `#${n}`).join(", ");
    const reqsLabel = result.requiredIds.length > 0 ? result.requiredIds.join(", ") : "none";
    console.log(`PR body check passed (closing: ${issuesLabel}; verified requirements: ${reqsLabel}).`);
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
