#!/usr/bin/env node
// Shared PR creation helper: reads a PR body (from --body-file, --body, or stdin),
// runs local check-pr-body validation (## Lessons, Closes #N, cited requirement tests),
// and pipes the body via stdin to `gh pr create --body-file -`. Zero external npm deps.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractClosingIssues, validatePrBody } from "./check-pr-body.mjs";
import { resolveRepo } from "./gather-ticket.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");

/**
 * Parse CLI arguments for open-pr.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  let title = null;
  let bodyFile = null;
  let bodyText = null;
  let head = null;
  let base = null;
  let repo = null;
  let draft = false;
  let dryRun = false;

  const takeValue = (flag, i) => {
    if (i + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    return argv[i + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--title") {
      title = takeValue("--title", i);
      i += 1;
    } else if (arg.startsWith("--title=")) {
      title = arg.slice("--title=".length);
    } else if (arg === "--body-file") {
      bodyFile = takeValue("--body-file", i);
      i += 1;
    } else if (arg.startsWith("--body-file=")) {
      bodyFile = arg.slice("--body-file=".length);
    } else if (arg === "--body") {
      bodyText = takeValue("--body", i);
      i += 1;
    } else if (arg.startsWith("--body=")) {
      bodyText = arg.slice("--body=".length);
    } else if (arg === "--head") {
      head = takeValue("--head", i);
      i += 1;
    } else if (arg.startsWith("--head=")) {
      head = arg.slice("--head=".length);
    } else if (arg === "--base") {
      base = takeValue("--base", i);
      i += 1;
    } else if (arg.startsWith("--base=")) {
      base = arg.slice("--base=".length);
    } else if (arg === "--repo") {
      repo = takeValue("--repo", i);
      i += 1;
    } else if (arg.startsWith("--repo=")) {
      repo = arg.slice("--repo=".length);
    } else if (arg === "--draft") {
      draft = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!title || !title.trim()) {
    throw new Error(
      "Usage: node factory/scripts/open-pr.mjs --title <title> [--body-file <path|-> | --body <text>] [--head <branch>] [--base <branch>] [--repo <owner/repo>] [--draft] [--dry-run]",
    );
  }
  if (bodyFile !== null && bodyText !== null) {
    throw new Error("Pass either --body-file or --body, not both.");
  }

  return { title: title.trim(), bodyFile, bodyText, head, base, repo, draft, dryRun };
}

function defaultRunCommand(cmd, args, cwd, input = undefined) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8", input });
}

function defaultReadFile(path) {
  return readFileSync(path, "utf8");
}

function defaultReadStdin() {
  return readFileSync(0, "utf8");
}

/**
 * Load PR body from --body, --body-file, or stdin.
 */
export function loadPrBody({
  bodyText = null,
  bodyFile = null,
  cwd = DEFAULT_ROOT,
  readFile = defaultReadFile,
  readStdin = defaultReadStdin,
}) {
  if (typeof bodyText === "string") {
    return bodyText;
  }
  if (bodyFile && bodyFile !== "-") {
    return readFile(resolve(cwd, bodyFile));
  }
  return readStdin();
}

function detectCurrentBranch(cwd, runCommand) {
  const res = runCommand("git", ["branch", "--show-current"], cwd);
  if (res.error || res.status !== 0) {
    return "";
  }
  return (res.stdout || "").trim();
}

function fetchIssueBodyForValidation(issueNumber, repo, cwd, runCommand) {
  const res = runCommand(
    "gh",
    ["issue", "view", String(issueNumber), "--repo", repo, "--json", "number,body"],
    cwd,
  );
  if (res.error || res.status !== 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(res.stdout);
    return parsed && typeof parsed.number === "number" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Validate a PR body locally via check-pr-body.mjs and create the PR via `gh pr create --body-file -`.
 */
export function openPr({
  title,
  body,
  head = null,
  base = null,
  repo = null,
  draft = false,
  dryRun = false,
  cwd = DEFAULT_ROOT,
  runCommand = defaultRunCommand,
}) {
  const headRef = head || detectCurrentBranch(cwd, runCommand);
  const resolvedRepo = repo || resolveRepo({ cwd, runCommand });

  const closingIssues = extractClosingIssues(body);
  const issuesByNumber = new Map();
  for (const issueNumber of closingIssues) {
    const issue = fetchIssueBodyForValidation(issueNumber, resolvedRepo, cwd, runCommand);
    issuesByNumber.set(issueNumber, issue);
  }

  const validation = validatePrBody({ body, headRef, issuesByNumber });
  if (!validation.ok) {
    throw new Error(`PR body check failed:\n${validation.errors.map((e) => `  - ${e}`).join("\n")}`);
  }

  const ghArgs = ["pr", "create", "--title", title, "--body-file", "-"];
  if (head) ghArgs.push("--head", head);
  if (base) ghArgs.push("--base", base);
  if (repo) ghArgs.push("--repo", repo);
  if (draft) ghArgs.push("--draft");

  if (dryRun) {
    return { ok: true, dryRun: true, args: ghArgs, validation, stdout: "" };
  }

  const res = runCommand("gh", ghArgs, cwd, body);
  if (res.error || res.status !== 0) {
    const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim();
    throw new Error(`gh pr create failed: ${detail}`);
  }

  return {
    ok: true,
    dryRun: false,
    args: ghArgs,
    validation,
    stdout: (res.stdout || "").trim(),
  };
}

function main() {
  const cwd = process.cwd();
  const opts = parseArgs(process.argv.slice(2));
  const body = loadPrBody({ bodyText: opts.bodyText, bodyFile: opts.bodyFile, cwd });
  const result = openPr({ ...opts, body, cwd });
  if (result.dryRun) {
    process.stdout.write(`DRY RUN: gh ${result.args.join(" ")}\n`);
  } else if (result.stdout) {
    process.stdout.write(`${result.stdout}\n`);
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
  try {
    main();
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
