#!/usr/bin/env node
// Moves issue status:* labels in response to pull_request / pull_request_target and issues events
// (FAC-013 items 3, 5). Zero external npm dependencies; runs directly on Node 22+.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const STATUS_IN_REVIEW = "status:in-review";
const STATUS_PREFIX = "status:";
const CLOSING_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)\b/gi;

/**
 * Extract unique positive issue numbers referenced by GitHub closing keywords
 * (e.g. `Closes #75`, `Fixes #12`, `Resolves #99`) from a PR body.
 * Ignores template placeholders without digits such as `Closes #` or `Closes #<N>`.
 */
export function extractClosingIssues(body) {
  if (typeof body !== "string" || !body) return [];
  const seen = new Set();
  for (const match of body.matchAll(CLOSING_RE)) {
    const num = Number(match[1]);
    if (Number.isInteger(num) && num > 0) seen.add(num);
  }
  return [...seen];
}

/**
 * Compute `{ add, remove }` label changes for a single issue given the GitHub event context.
 * Never adds `status:in-progress` or `status:blocked`; sets only `status:in-review` when an
 * open PR closes the issue, and clears status labels when the PR or issue closes.
 */
export function computeLabelChanges({ event, action, state, merged, currentLabels }) {
  const uniqueLabels = [
    ...new Set((currentLabels ?? []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean)),
  ];
  const statusLabels = uniqueLabels.filter((l) => l.startsWith(STATUS_PREFIX));

  if (event === "pull_request" || event === "pull_request_target") {
    if (action === "opened" || action === "edited" || action === "reopened") {
      if (state !== undefined && state !== "open") return { add: [], remove: [] };
      return {
        add: uniqueLabels.includes(STATUS_IN_REVIEW) ? [] : [STATUS_IN_REVIEW],
        remove: statusLabels.filter((l) => l !== STATUS_IN_REVIEW),
      };
    }
    if (action === "closed") {
      if (merged === true) {
        return { add: [], remove: statusLabels };
      }
      return {
        add: [],
        remove: uniqueLabels.includes(STATUS_IN_REVIEW) ? [STATUS_IN_REVIEW] : [],
      };
    }
    return { add: [], remove: [] };
  }

  if (event === "issues" && action === "closed") {
    return { add: [], remove: statusLabels };
  }

  return { add: [], remove: [] };
}

function createGitHubClient({ token, repository, apiUrl = "https://api.github.com" }) {
  const base = `${apiUrl.replace(/\/$/, "")}/repos/${repository}`;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "tournaments-issue-status",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  async function request(method, path, body) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: body ? { ...headers, "Content-Type": "application/json" } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404 || res.status === 410) return { status: res.status, data: null };
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API ${method} ${path} failed (${res.status}): ${text}`);
    }
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  }

  return {
    async getIssue(issueNumber) {
      const { data } = await request("GET", `/issues/${issueNumber}`);
      return data;
    },
    async addLabels(issueNumber, labels) {
      if (labels.length === 0) return;
      await request("POST", `/issues/${issueNumber}/labels`, { labels });
    },
    async removeLabel(issueNumber, label) {
      await request("DELETE", `/issues/${issueNumber}/labels/${encodeURIComponent(label)}`);
    },
  };
}

async function applyChanges(api, issueNumber, changes) {
  for (const label of changes.remove) {
    await api.removeLabel(issueNumber, label);
  }
  if (changes.add.length > 0) {
    await api.addLabels(issueNumber, changes.add);
  }
}

export async function processEvent({ eventName, payload, api }) {
  const action = payload?.action;

  if (eventName === "issues") {
    const issue = payload?.issue;
    if (!issue?.number) return;
    const changes = computeLabelChanges({
      event: eventName,
      action,
      currentLabels: issue.labels ?? [],
    });
    await applyChanges(api, issue.number, changes);
    return;
  }

  if (eventName === "pull_request" || eventName === "pull_request_target") {
    const pr = payload?.pull_request;
    if (!pr) return;

    const currentIssues = extractClosingIssues(pr.body);
    const previousIssues =
      action === "edited" && typeof payload?.changes?.body?.from === "string"
        ? extractClosingIssues(payload.changes.body.from)
        : [];
    const removedIssues =
      pr.state === "open" ? previousIssues.filter((n) => !currentIssues.includes(n)) : [];

    for (const issueNumber of currentIssues) {
      const issue = await api.getIssue(issueNumber);
      if (!issue || issue.pull_request) continue;
      const changes = computeLabelChanges({
        event: eventName,
        action,
        state: pr.state,
        merged: pr.merged,
        currentLabels: issue.labels ?? [],
      });
      await applyChanges(api, issueNumber, changes);
    }

    for (const issueNumber of removedIssues) {
      const issue = await api.getIssue(issueNumber);
      if (!issue || issue.pull_request) continue;
      const changes = computeLabelChanges({
        event: eventName,
        action: "closed",
        merged: false,
        currentLabels: issue.labels ?? [],
      });
      await applyChanges(api, issueNumber, changes);
    }
  }
}

async function main() {
  const eventName = process.env.GITHUB_EVENT_NAME;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

  if (!eventName || !eventPath || !repository || !token) {
    throw new Error("Missing required GitHub Actions environment variables.");
  }

  const payload = JSON.parse(readFileSync(eventPath, "utf8"));
  const api = createGitHubClient({
    token,
    repository,
    apiUrl: process.env.GITHUB_API_URL || "https://api.github.com",
  });
  await processEvent({ eventName, payload, api });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
