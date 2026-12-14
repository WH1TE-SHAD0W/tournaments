import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkFactoryDrift, checkFileContent, loadRepoContext } from "./check-factory-drift.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const SCRIPT_PATH = join(HERE, "check-factory-drift.mjs");

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), "factory-drift-"));
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(dir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

const BASE_REPO_FILES = {
  "AGENTS.md": "# AGENTS\n\n## 0. Read\n\n## 1. Decide\n\n## 4. Verify\n",
  "CLAUDE.md": "@AGENTS.md\n",
  "docs/adr/0004-self-host.md": "# 0004\n",
  "docs/01-rules.md": "# Rules\n",
  "docs/specs/factory.md": "# Spec\n",
  "factory/README.md": "# Factory\n",
};

test("FAC-014 AC1: passes with zero findings on the current repository", () => {
  const findings = checkFactoryDrift({ root: REPO_ROOT });
  assert.deepEqual(findings, []);
});

test("FAC-014 AC1: flags stale project names (command-center, džingel, dzingel)", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const findings = checkFileContent(
      "factory/agents/developer.md",
      "Works on Command-Center, džingel, and DZINGEL.\n",
      dir,
      ctx,
    );
    assert.equal(findings.length, 3);
    assert.match(findings[0].reason, /command-center/i);
    assert.match(findings[1].reason, /džingel/i);
    assert.match(findings[2].reason, /dzingel/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags stale stack terms (D1, R2, Wrangler, Astro, Svelte, workerd)", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const findings = checkFileContent(
      "factory/rules/server.md",
      "Deploy via Wrangler to workerd with D1 and R2.\nFrontend in Astro and Svelte.\n",
      dir,
      ctx,
    );
    assert.equal(findings.length, 6);
    assert.deepEqual(
      findings.map((f) => f.line),
      [1, 1, 1, 1, 2, 2],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags unframed Cloudflare Workers but allows later/future/ADR 0004 framing", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const allowed = checkFileContent(
      "factory/rules/rules-package.md",
      "Runs in Node, the browser and, later,\nCloudflare Workers.\nAlso see Cloudflare Workers (ADR 0004) or future Cloudflare Workers target.\n",
      dir,
      ctx,
    );
    assert.deepEqual(allowed, []);

    const rejected = checkFileContent(
      "factory/agents/developer.md",
      "Build the API to run on Cloudflare Workers today.\n",
      dir,
      ctx,
    );
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].line, 1);
    assert.match(rejected[0].reason, /Cloudflare Workers/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags stale product domain terms (habits, meals, recipes)", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const findings = checkFileContent(
      ".agents/skills/ticket/SKILL.md",
      "Track daily habits, plan meals, and store recipes.\n",
      dir,
      ctx,
    );
    assert.equal(findings.length, 3);
    assert.ok(findings.every((f) => f.line === 1));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags missing cited ADRs and accepts existing ADRs", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const findings = checkFileContent(
      "AGENTS.md",
      "Follow ADR 0004 and ADRs 0004, 0099. Template ADR NNNN is ignored.\n",
      dir,
      ctx,
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0].reason, /missing ADR 0099/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags missing AGENTS.md sections while accepting valid and context.md sections", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const fromSkill = checkFileContent(
      ".agents/skills/build-feature/SKILL.md",
      "Follow `AGENTS.md` §1 and `AGENTS.md` §9.\n",
      dir,
      ctx,
    );
    assert.equal(fromSkill.length, 1);
    assert.match(fromSkill[0].reason, /§9/);

    const insideAgents = checkFileContent(
      "AGENTS.md",
      "1. `context.md`: §3 has dates; §8 is undecided.\n2. Verify (see §4) and check §12.\n",
      dir,
      ctx,
    );
    assert.equal(insideAgents.length, 1);
    assert.equal(insideAgents[0].line, 2);
    assert.match(insideAgents[0].reason, /§12/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: flags missing repository paths while allowing placeholders and pre-scaffold paths", () => {
  const dir = makeTempRepo(BASE_REPO_FILES);
  try {
    const ctx = loadRepoContext(dir);
    const findings = checkFileContent(
      "factory/agents/reviewer.md",
      [
        "Existing: `docs/specs/factory.md`, `docs/01`, `factory/README.md`.",
        "Placeholders: `docs/specs/<module>.md`, `factory/rules/*.md`, `docs/...`.",
        "Pre-scaffold: `apps/server/src/index.ts`, `docs/guide/quick-start.md`, `.github/pull_request_template.md`.",
        "Missing: `docs/specs/nonexistent.md` and [bad link](missing.md).",
      ].join("\n"),
      dir,
      ctx,
    );
    assert.equal(findings.length, 2);
    assert.deepEqual(
      findings.map((f) => f.line),
      [4, 4],
    );
    assert.match(findings[0].reason, /missing repository path/);
    assert.match(findings[1].reason, /missing repository path/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC2: CLI exits 0 on clean repo and exits 1 printing file:line: reason on drift", () => {
  const cleanRes = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(cleanRes.status, 0, cleanRes.stderr);
  assert.match(cleanRes.stdout, /factory drift check passed/);

  const dir = makeTempRepo({
    ...BASE_REPO_FILES,
    ".agents/skills/broken/SKILL.md": "Line 1 ok\nUse command-center with D1 and habits (ADR 0098)\n",
  });
  try {
    const dirtyRes = spawnSync(process.execPath, [SCRIPT_PATH, "--root", dir], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(dirtyRes.status, 1);
    assert.match(dirtyRes.stderr, /\.agents\/skills\/broken\/SKILL\.md:2: stale project name "command-center"/);
    assert.match(dirtyRes.stderr, /\.agents\/skills\/broken\/SKILL\.md:2: stale stack term "D1"/);
    assert.match(dirtyRes.stderr, /\.agents\/skills\/broken\/SKILL\.md:2: stale product domain term "habits"/);
    assert.match(dirtyRes.stderr, /\.agents\/skills\/broken\/SKILL\.md:2: missing ADR 0098/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FAC-014 AC1: excludes *.test.mjs synthetic test fixtures from drift scanning", () => {
  const dir = makeTempRepo({
    ...BASE_REPO_FILES,
    "factory/scripts/sample.test.mjs": 'const fake = "factory/agents/unlisted-agent.md";\n',
  });
  try {
    const findings = checkFactoryDrift({ root: dir });
    assert.deepEqual(findings, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
