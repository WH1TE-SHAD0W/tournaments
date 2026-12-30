import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  GRAPH_FILES,
  changesOutsideGraph,
  graphChangesInPr,
  normalizeGraph,
  normalizeText,
  pathSlug,
  pinnedVersion,
} from "./code-graph.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const text = (path) => readFileSync(join(ROOT, path), "utf8");

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

describe("code graph in a git work tree", () => {
  let dir;
  let withoutGraph;
  let withGraph;
  const write = (path, content) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const commit = (message) => {
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message);
    return git(dir, "rev-parse", "HEAD");
  };
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "code-graph-test-"));
    git(dir, "init", "-q");
    write("a.ts", "1");
    withoutGraph = commit("base");
    for (const file of GRAPH_FILES) write(`graphify-out/${file}`, "1");
    withGraph = commit("graph");
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("FAC-017 AC6: a pull request that edits, deletes or adds a file in graphify-out/ is reported", () => {
    git(dir, "checkout", "-q", "-B", "pr", withGraph);
    write("graphify-out/graph.json", "2");
    write("graphify-out/extra.txt", "2");
    git(dir, "rm", "-q", "graphify-out/graph.html");
    commit("edit");
    assert.deepEqual(graphChangesInPr(withGraph, dir).sort(), [
      "graphify-out/extra.txt",
      "graphify-out/graph.html",
      "graphify-out/graph.json",
    ]);
  });

  it("FAC-017 AC5, AC6: a pull request that leaves the graph alone passes, also after CI moved main", () => {
    git(dir, "checkout", "-q", "-B", "pr", withGraph);
    write("a.ts", "2");
    commit("code");
    git(dir, "checkout", "-q", "-B", "main-moved", withGraph);
    write("graphify-out/graph.json", "3");
    const moved = commit("bot");
    git(dir, "merge", "-q", "--no-ff", "--no-edit", "pr");
    assert.equal(git(dir, "rev-parse", "HEAD^1"), moved);
    assert.deepEqual(graphChangesInPr("HEAD^1", dir), []);
  });

  it("FAC-017 AC1: only the pull request that introduces the graph may add it", () => {
    git(dir, "checkout", "-q", "-B", "pr", withGraph);
    assert.deepEqual(graphChangesInPr(withoutGraph, dir), []);
  });

  it("FAC-017 AC5: the commit to main is refused when anything but the three files changed", () => {
    git(dir, "checkout", "-q", "-B", "work", withGraph);
    write("graphify-out/graph.json", "4");
    assert.deepEqual(changesOutsideGraph(dir), []);
    write("a.ts", "5");
    write("graphify-out/cache/x.json", "5");
    write("nový súbor.txt", "5");
    assert.deepEqual(changesOutsideGraph(dir).sort(), ["a.ts", "graphify-out/cache/x.json", "nový súbor.txt"]);
  });
});

describe("code graph output", () => {
  const buildDir = "/tmp/code-graph-Ab3xY/tournaments";

  it("FAC-017 AC2: graph.json depends on neither the build directory nor the commit, one entry per line", () => {
    const raw = (dir) =>
      JSON.stringify({
        directed: false,
        nodes: [{ id: `${pathSlug(dir)}_apps_server_x`, label: "x" }, { id: "y" }],
        links: [{ source: "y", target: `${pathSlug(dir)}_apps_server_x` }],
        hyperedges: [],
        built_at_commit: dir,
      });
    const other = "/private/var/T/Q_9/tournaments";
    const out = normalizeGraph(raw(buildDir), buildDir);
    assert.equal(out, normalizeGraph(raw(other), other));
    assert.deepEqual(JSON.parse(out), {
      directed: false,
      nodes: [{ id: "apps_server_x", label: "x" }, { id: "y" }],
      links: [{ source: "y", target: "apps_server_x" }],
      hyperedges: [],
    });
    assert.ok(out.includes('\n{"id":"y"}\n'), "one node per line");
  });

  it("FAC-017 AC2: the report carries no build date", () => {
    assert.equal(
      normalizeText(`# Graph Report - tournaments  (2026-12-30)\n\nRead ${buildDir}/a.ts\n`, buildDir),
      "# Graph Report - tournaments\n\nRead a.ts\n",
    );
  });

  it("FAC-017 AC1: the committed graph is complete, readable and holds no ignored or secret file", () => {
    for (const file of GRAPH_FILES) assert.ok(existsSync(join(ROOT, "graphify-out", file)), file);
    const graph = JSON.parse(text("graphify-out/graph.json"));
    assert.ok(graph.nodes.length > 1000 && graph.links.length > graph.nodes.length);
    const files = new Set([...graph.nodes, ...graph.links].map((x) => x.source_file).filter(Boolean));
    const bad = [...files].filter((f) =>
      /(^|\/)(\.env(\.[^/]*)?|node_modules|dist|coverage|playwright-report|test-results|graphify-out)(\/|$)|^(\/|[A-Za-z]:|\.\.)/.test(f),
    );
    assert.deepEqual(bad, []);
  });

  it("FAC-017 AC1: .graphifyignore leaves out secrets, dependencies, build output and test results", () => {
    const lines = text(".graphifyignore").split(/\r?\n/);
    for (const entry of [".env", ".env.*", "node_modules/", "dist/", "coverage/", "playwright-report/", "test-results/", "graphify-out/"]) {
      assert.ok(lines.includes(entry), entry);
    }
  });
});

describe("code graph set-up", () => {
  it("FAC-017 AC2: one Graphify version everywhere: the pin, its hashed packages and the skill", () => {
    const pin = pinnedVersion(text("factory/graphify/requirements.txt"));
    assert.equal(text("factory/graphify/requirements.in").trim(), `graphifyy==${pin}`);
    const skill = [...text(".agents/skills/graphify/SKILL.md").matchAll(/graphifyy==(\S+)/g)].map((m) => m[1]);
    assert.ok(skill.length > 0);
    assert.deepEqual([...new Set(skill)], [pin]);
  });

  it("FAC-017 AC3: AGENTS.md and the skill send agents to the graph", () => {
    assert.match(text("AGENTS.md"), /graphify-out\/GRAPH_REPORT\.md/);
    const skill = text(".agents/skills/graphify/SKILL.md");
    for (const s of ["graphify query", "graphify path", "GRAPH_REPORT.md", "graphify update ."]) assert.ok(skill.includes(s), s);
    assert.equal(text(".claude/skills/graphify/SKILL.md"), skill);
  });

  it("FAC-017 AC4: the hint runs before shell, Grep, Glob and Read calls; a missing graph or Graphify keeps it silent", () => {
    const hooks = JSON.parse(text(".claude/settings.json")).hooks.PreToolUse;
    const entry = hooks.find((h) => h.hooks.some((x) => x.command.includes("graphify-hint.mjs")));
    for (const tool of ["Bash", "Grep", "Glob", "Read"]) assert.match(tool, new RegExp(`^(${entry.matcher})$`));

    const dir = mkdtempSync(join(tmpdir(), "code-graph-hint-test-"));
    try {
      const hint = (path) => {
        const r = spawnSync(process.execPath, [join(ROOT, "factory/guards/graphify-hint.mjs")], {
          input: JSON.stringify({ session_id: "s", cwd: dir, tool_name: "Grep", tool_input: { pattern: "x" } }),
          encoding: "utf8",
          env: { TMPDIR: dir, TEMP: dir, TMP: dir, SystemRoot: process.env.SystemRoot ?? "", PATH: path },
        });
        assert.equal(r.status, 0, "never blocks");
        return r.stdout;
      };
      const bin = join(dir, "bin");
      mkdirSync(bin);
      writeFileSync(join(bin, process.platform === "win32" ? "graphify.exe" : "graphify"), "");
      assert.equal(hint(bin), "", "no graph");
      mkdirSync(join(dir, "graphify-out"));
      writeFileSync(join(dir, "graphify-out/graph.json"), "{}");
      assert.equal(hint(dir), "", "Graphify is not installed");
      assert.match(hint(bin), /additionalContext/);
      assert.equal(hint(bin), "", "once per session");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("FAC-017 AC5: CI commits the graph straight to main; the job that runs Graphify cannot write", () => {
    const wf = text(".github/workflows/code-graph.yml");
    const build = wf.slice(wf.indexOf("\n  build:"), wf.indexOf("\n  commit:"));
    const commit = wf.slice(wf.indexOf("\n  commit:"));
    const permissions = (job) => /\n {4}permissions:\n((?: {6}.+\n)+)/.exec(job)?.[1].trim();
    assert.equal(permissions(build), "contents: read");
    assert.equal(permissions(commit), "contents: write");
    assert.match(build, /--require-hashes --only-binary :all: -r factory\/graphify\/requirements\.txt/);
    assert.doesNotMatch(commit, /\bpip\b|--build|graphify update/, "no third-party package next to the write token");
    assert.match(commit, /--verify-only-graph/);
    assert.match(commit, /git push origin HEAD:main\b/);
    assert.match(wf, /\n {4}paths-ignore:\n {6}- graphify-out\/\*\*\n/, "its own commit starts nothing");
    assert.doesNotMatch(wf, /gh pr\b|pull-requests:\s*write/, "no pull request");
    for (const line of wf.split("\n").filter((l) => /\bgit push\b/.test(l))) {
      assert.doesNotMatch(line, /\s-f\b|--force|\s\+/, "never forced");
    }
    for (const file of GRAPH_FILES) assert.ok(commit.includes(file), file);
  });

  it("FAC-017 AC6: the pull request check runs in the pipeline the ci gate waits for", () => {
    const wf = text(".github/workflows/pipeline.yml");
    const job = wf.slice(wf.indexOf("\n  factory:"), wf.indexOf("\n  pr-body:"));
    assert.match(job, /fetch-depth: 2/);
    assert.match(job, /if: github\.event_name == 'pull_request'\n {8}run: node factory\/scripts\/code-graph\.mjs --check-pr --base HEAD\^1/);
  });
});
