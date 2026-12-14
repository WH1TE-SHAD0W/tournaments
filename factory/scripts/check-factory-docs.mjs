#!/usr/bin/env node
// Verifies that every agent, skill, guard, and rule in factory/ and .agents/skills/
// is described in docs/specs/factory.md (FAC-008).
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const EXCLUDED_GUARDS = new Set(["lib.mjs", "selftest.mjs"]);

function readSortedEntries(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort();
}

/**
 * Discovers every agent, skill, guard, and rule in the factory source directories.
 * @param {string} [rootDir]
 */
export function discoverFactoryItems(rootDir = DEFAULT_ROOT) {
  const agentsDir = join(rootDir, "factory", "agents");
  const skillsDir = join(rootDir, ".agents", "skills");
  const guardsDir = join(rootDir, "factory", "guards");
  const rulesDir = join(rootDir, "factory", "rules");

  const agents = readSortedEntries(agentsDir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => ({
      kind: "agent",
      id: basename(name, ".md"),
      path: `factory/agents/${name}`,
    }));

  const skills = readSortedEntries(skillsDir)
    .filter((name) => {
      const skillDir = join(skillsDir, name);
      return statSync(skillDir).isDirectory() && existsSync(join(skillDir, "SKILL.md"));
    })
    .map((name) => ({
      kind: "skill",
      id: name,
      path: `.agents/skills/${name}/SKILL.md`,
    }));

  const guards = readSortedEntries(guardsDir)
    .filter((name) => name.endsWith(".mjs") && !EXCLUDED_GUARDS.has(name))
    .map((name) => ({
      kind: "guard",
      id: basename(name, ".mjs"),
      path: `factory/guards/${name}`,
    }));

  const rules = readSortedEntries(rulesDir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => ({
      kind: "rule",
      id: basename(name, ".md"),
      path: `factory/rules/${name}`,
    }));

  return [...agents, ...skills, ...guards, ...rules];
}

/**
 * Extracts inline backticked identifiers from docs/specs/factory.md outside fenced code blocks.
 * @param {string} specMarkdown
 */
export function extractDocumentedTokens(specMarkdown) {
  const normalized = specMarkdown.replace(/\r\n/g, "\n");
  const withoutFences = normalized.replace(/^(?:```|~~~)[\s\S]*?^(?:```|~~~)[ \t]*$/gm, "");
  const tokens = new Set();
  for (const match of withoutFences.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1].trim();
    if (token) tokens.add(token);
  }
  return tokens;
}

function candidatesForItem(item) {
  switch (item.kind) {
    case "agent":
      return [item.id, `${item.id}.md`, `factory/agents/${item.id}.md`, `agents/${item.id}.md`];
    case "skill":
      return [item.id, `/${item.id}`, `.agents/skills/${item.id}`, `.agents/skills/${item.id}/SKILL.md`];
    case "guard":
      return [item.id, `${item.id}.mjs`, `factory/guards/${item.id}.mjs`, `guards/${item.id}.mjs`];
    case "rule":
      return [`${item.id}.md`, `rules/${item.id}.md`, `factory/rules/${item.id}.md`];
    default:
      return [item.id];
  }
}

/**
 * Checks whether a discovered factory item is referenced in the documented token set.
 * @param {{ kind: string, id: string, path: string }} item
 * @param {Set<string>} tokens
 */
export function isItemDescribed(item, tokens) {
  return candidatesForItem(item).some((candidate) => tokens.has(candidate));
}

/**
 * Checks that every factory item in rootDir is described in docs/specs/factory.md.
 * @param {string} [rootDir]
 */
export function checkFactoryDocs(rootDir = DEFAULT_ROOT) {
  const specPath = join(rootDir, "docs", "specs", "factory.md");
  if (!existsSync(specPath)) {
    throw new Error(`Missing spec file: ${specPath}`);
  }
  const specMarkdown = readFileSync(specPath, "utf8");
  const items = discoverFactoryItems(rootDir);
  const tokens = extractDocumentedTokens(specMarkdown);
  const missing = items.filter((item) => !isItemDescribed(item, tokens));
  const counts = { agent: 0, skill: 0, guard: 0, rule: 0 };
  for (const item of items) {
    counts[item.kind] += 1;
  }
  return {
    ok: missing.length === 0,
    total: items.length,
    counts,
    missing,
  };
}

/**
 * Formats a checkFactoryDocs result into a human-readable message.
 * @param {{ ok: boolean, counts: Record<string, number>, missing: Array<{ kind: string, id: string, path: string }> }} result
 */
export function formatReport(result) {
  if (result.ok) {
    const { agent, skill, guard, rule } = result.counts;
    return `All factory items described in docs/specs/factory.md (${agent} agents, ${skill} skills, ${guard} guards, ${rule} rules).`;
  }
  const lines = result.missing.map((item) => `  - ${item.kind}: ${item.id} (${item.path})`);
  return `Missing from docs/specs/factory.md:\n${lines.join("\n")}`;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const result = checkFactoryDocs(DEFAULT_ROOT);
  const report = formatReport(result);
  if (result.ok) {
    console.log(report);
  } else {
    console.error(report);
    process.exitCode = 1;
  }
}
