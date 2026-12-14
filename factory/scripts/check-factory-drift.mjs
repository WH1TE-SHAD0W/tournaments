#!/usr/bin/env node
// Checks factory/, .agents/skills/, CLAUDE.md and AGENTS.md for stale project/stack/domain names
// and missing cited ADRs, AGENTS.md sections, or repository files/folders (FAC-014).
//
// Usage: node factory/scripts/check-factory-drift.mjs
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "../..");

const EXCLUDED_FILES = new Set([
  "factory/scripts/check-factory-drift.mjs",
]);

function isExcludedFile(relPath) {
  return EXCLUDED_FILES.has(relPath) || /\.test\.[mc]?js$/.test(relPath);
}

// Existing top-level directories in this repository whose cited subpaths must exist.
const EXISTING_ROOT_DIRS = new Set([
  "factory",
  ".agents",
  ".claude",
  ".opencode",
  ".github",
  "docs",
  "context",
  "design",
]);

// Documented wave-1+ pre-scaffold or git-ignored paths that are allowed before scaffolding.
const ALLOWED_MISSING_PREFIXES = [
  "docs/guide/",
  ".github/ISSUE_TEMPLATE/",
  ".github/pull_request_template.md",
  ".claude/settings.local.json",
  ".claude/worktrees/",
];

const STALE_PROJECT_RE = /(?<![\p{L}\p{N}_])(?:command-center|džingel|dzingel)(?![\p{L}\p{N}_])/giu;
const STALE_STACK_RE = /\b(D1|R2|Wrangler|Astro|Svelte|workerd)\b/gi;
const CLOUDFLARE_WORKERS_RE = /\bCloudflare\s+Workers\b/gi;
const WORKERS_LATER_CONTEXT_RE = /\b(later|future|ADR\s*0004|later\s+target)\b/i;
const STALE_DOMAIN_RE = /\b(habits|meals|recipes)\b/gi;
const ADR_CITE_RE = /\bADRs?\s+(\d{4}(?:\s*(?:,|and)\s*\d{4})*)\b/g;
const AGENTS_SECTION_CITE_RE = /(?:`AGENTS\.md`|AGENTS\.md)[`,:\s]*§(\d+)\b/g;
const SECTION_REF_RE = /§(\d+)\b/g;
const MD_LINK_RE = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const PATH_TOKEN_RE = /(?:^|[\s`"'(,=])(\/?(?:\.?[A-Za-z0-9_-]+)(?:\/[A-Za-z0-9_.*<>/{}-]+)+\/?)/g;
const PLACEHOLDER_RE = /[<>*?{}$[\]]|\.\.\.|…/;

function walk(dir) {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir).sort();
  const files = [];
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function lineNumberAt(lineStarts, index) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= index) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

/**
 * Collect all repository-relative file paths that FAC-014 scans.
 */
export function collectTargetFiles(root = DEFAULT_ROOT) {
  const files = [];
  for (const top of ["AGENTS.md", "CLAUDE.md"]) {
    if (existsSync(join(root, top))) files.push(top);
  }
  for (const dir of ["factory", ".agents/skills"]) {
    for (const full of walk(join(root, dir))) {
      const rel = toPosix(relative(root, full));
      if (!isExcludedFile(rel)) files.push(rel);
    }
  }
  return files.sort();
}

/**
 * Load existing ADR numbers and AGENTS.md numbered sections from the repository.
 */
export function loadRepoContext(root = DEFAULT_ROOT) {
  const adrs = new Set();
  const adrDir = join(root, "docs", "adr");
  if (existsSync(adrDir)) {
    for (const name of readdirSync(adrDir)) {
      const m = /^(\d{4})-.*\.md$/.exec(name);
      if (m) adrs.add(m[1]);
    }
  }

  const agentsSections = new Set();
  const agentsPath = join(root, "AGENTS.md");
  if (existsSync(agentsPath)) {
    const text = readFileSync(agentsPath, "utf8");
    for (const m of text.matchAll(/^##\s+(\d+)\./gm)) {
      agentsSections.add(m[1]);
    }
  }

  const docsNumbered = new Set();
  const docsDir = join(root, "docs");
  if (existsSync(docsDir)) {
    for (const name of readdirSync(docsDir)) {
      const m = /^(\d{2})-.*\.md$/.exec(name);
      if (m) docsNumbered.add(m[1]);
    }
  }

  return { adrs, agentsSections, docsNumbered };
}

function isAllowedMissingPath(normPath) {
  return ALLOWED_MISSING_PREFIXES.some((prefix) =>
    prefix.endsWith("/") ? normPath === prefix.slice(0, -1) || normPath.startsWith(prefix) : normPath === prefix,
  );
}

function repoPathExists(normPath, root, repoCtx) {
  const clean = normPath.replace(/\/+$/, "");
  if (!clean) return true;
  if (isAllowedMissingPath(normPath) || isAllowedMissingPath(clean)) return true;
  if (existsSync(join(root, clean))) return true;
  // Support shorthand citations like `docs/01` or `docs/04` for `docs/01-rules.md`..`docs/05-slovak.md`.
  const docNum = /^docs\/(\d{2})$/.exec(clean);
  if (docNum && repoCtx.docsNumbered.has(docNum[1])) return true;
  return false;
}

function isInsideSelftestCases(relPath, lineText, state) {
  if (relPath !== "factory/guards/selftest.mjs") return false;
  if (/^const CASES = \[/.test(lineText)) {
    state.inCases = true;
    return true;
  }
  if (state.inCases) {
    if (/^\];/.test(lineText)) state.inCases = false;
    return true;
  }
  return false;
}

/**
 * Scan one file's text and return drift findings as `{ file, line, reason }`.
 */
export function checkFileContent(relPath, rawContent, root = DEFAULT_ROOT, repoCtx = loadRepoContext(root)) {
  const content = rawContent.replace(/\r\n/g, "\n");
  const lineStarts = buildLineStarts(content);
  const findings = [];
  const seen = new Set();

  const addFinding = (line, reason) => {
    const key = `${line}:${reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ file: relPath, line, reason });
  };

  for (const m of content.matchAll(STALE_PROJECT_RE)) {
    addFinding(lineNumberAt(lineStarts, m.index), `stale project name "${m[0]}"`);
  }

  for (const m of content.matchAll(STALE_STACK_RE)) {
    addFinding(lineNumberAt(lineStarts, m.index), `stale stack term "${m[0]}"`);
  }

  for (const m of content.matchAll(CLOUDFLARE_WORKERS_RE)) {
    const start = Math.max(0, m.index - 140);
    const end = Math.min(content.length, m.index + m[0].length + 100);
    const windowText = content.slice(start, end);
    if (!WORKERS_LATER_CONTEXT_RE.test(windowText)) {
      addFinding(
        lineNumberAt(lineStarts, m.index),
        `stale stack term "${m[0].replace(/\s+/g, " ")}" (must be framed as a later/future target, ADR 0004)`,
      );
    }
  }

  for (const m of content.matchAll(STALE_DOMAIN_RE)) {
    addFinding(lineNumberAt(lineStarts, m.index), `stale product domain term "${m[0]}"`);
  }

  for (const m of content.matchAll(ADR_CITE_RE)) {
    for (const numMatch of m[1].matchAll(/\d{4}/g)) {
      const num = numMatch[0];
      if (!repoCtx.adrs.has(num)) {
        const absIndex = m.index + m[0].indexOf(num, m[0].indexOf(m[1]));
        addFinding(lineNumberAt(lineStarts, absIndex), `missing ADR ${num} (no docs/adr/${num}-*.md)`);
      }
    }
  }

  for (const m of content.matchAll(AGENTS_SECTION_CITE_RE)) {
    const sec = m[1];
    if (!repoCtx.agentsSections.has(sec)) {
      const secOffset = m[0].lastIndexOf(`§${sec}`);
      addFinding(lineNumberAt(lineStarts, m.index + secOffset), `missing AGENTS.md section §${sec}`);
    }
  }

  const lines = content.split("\n");
  const selftestState = { inCases: false };
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];

    if (relPath.endsWith(".md") && /^\s*```/.test(line)) {
      inFence = !inFence;
    }

    if (relPath === "AGENTS.md") {
      for (const m of line.matchAll(SECTION_REF_RE)) {
        const before = line.slice(0, m.index);
        if (/context\.md/i.test(before)) continue;
        const sec = m[1];
        if (!repoCtx.agentsSections.has(sec)) {
          addFinding(lineNum, `missing AGENTS.md section §${sec}`);
        }
      }
    }

    if (isInsideSelftestCases(relPath, line, selftestState)) continue;

    if (relPath.endsWith(".md") && !inFence) {
      const lineWithoutInlineCode = line.replace(/`[^`]*`/g, (s) => " ".repeat(s.length));
      for (const m of lineWithoutInlineCode.matchAll(MD_LINK_RE)) {
        const rawTarget = m[1].split("#")[0].split("?")[0];
        if (!rawTarget || /^[a-z]+:/i.test(rawTarget) || rawTarget.startsWith("#")) continue;
        if (PLACEHOLDER_RE.test(rawTarget) || rawTarget.includes("|")) continue;
        const firstSeg = rawTarget.replace(/^\/+/, "").split("/")[0];
        if (EXISTING_ROOT_DIRS.has(firstSeg)) {
          const norm = rawTarget.replace(/^\/+/, "");
          if (!repoPathExists(norm, root, repoCtx)) {
            addFinding(lineNum, `missing repository path "${rawTarget}"`);
          }
        } else if (!rawTarget.startsWith("/")) {
          const resolved = join(root, dirname(relPath), rawTarget);
          const relFromRoot = toPosix(relative(root, resolved));
          if (!relFromRoot.startsWith("..") && !existsSync(resolved)) {
            addFinding(lineNum, `missing repository path "${rawTarget}"`);
          }
        }
      }
    }

    for (const m of line.matchAll(PATH_TOKEN_RE)) {
      const fullPrefixIdx = m.index;
      const tokStart = line.indexOf(m[1], fullPrefixIdx);
      if (tokStart > 0 && line[tokStart - 1] === ":") continue; // skip URLs like https://...
      if (tokStart >= 2 && line.slice(tokStart - 2, tokStart) === "//") continue;

      let candidate = m[1].replace(/[.,;:)'"]+$/, "");
      if (!candidate || PLACEHOLDER_RE.test(candidate)) continue;
      if (candidate.startsWith("//")) continue;

      const norm = candidate.replace(/^\/+/, "");
      const firstSeg = norm.split("/")[0];
      if (!EXISTING_ROOT_DIRS.has(firstSeg)) continue;

      if (!repoPathExists(norm, root, repoCtx)) {
        addFinding(lineNum, `missing repository path "${candidate}"`);
      }
    }
  }

  return findings;
}

/**
 * Scan all factory files in `root` and return all drift findings.
 */
export function checkFactoryDrift({ root = DEFAULT_ROOT, files = collectTargetFiles(root) } = {}) {
  const repoCtx = loadRepoContext(root);
  const findings = [];
  for (const relPath of files) {
    const content = readFileSync(join(root, relPath), "utf8");
    findings.push(...checkFileContent(relPath, content, root, repoCtx));
  }
  return findings;
}

const isMain =
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));

if (isMain) {
  const rootFlagIdx = process.argv.indexOf("--root");
  const root =
    rootFlagIdx !== -1 && process.argv[rootFlagIdx + 1]
      ? resolve(process.argv[rootFlagIdx + 1])
      : DEFAULT_ROOT;
  const files = collectTargetFiles(root);
  const findings = checkFactoryDrift({ root, files });
  if (findings.length > 0) {
    for (const f of findings) {
      console.error(`${f.file}:${f.line}: ${f.reason}`);
    }
    process.exit(1);
  }
  console.log(`factory drift check passed (${files.length} files scanned, 0 issues)`);
}
