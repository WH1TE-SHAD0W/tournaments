import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  END_MARKER,
  START_MARKER,
  applyStatusToRoadmap,
  checkRoadmapStatus,
  collectOpenRequirements,
  computeRoadmapStatus,
  extractBodyBlockers,
  fetchIssuesGraphql,
  renderRoadmapStatus,
  escapeTitle,
  verifyOnlyMarkersChanged,
  verifyOnlyRoadmapFileChanged,
} from "./refresh-roadmap.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(HERE, "refresh-roadmap.mjs");
const WORKFLOW_PATH = join(HERE, "..", "..", ".github", "workflows", "roadmap-refresh.yml");

function withTempWorkspace(fn) {
  const root = mkdtempSync(join(tmpdir(), "refresh-roadmap-test-"));
  const specsDir = join(root, "docs", "specs");
  mkdirSync(specsDir, { recursive: true });
  try {
    return fn({ root, specsDir });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const WAVE0 = { number: 1, title: "Wave 0 · owner", url: "https://example.test/milestone/1" };
const WAVE1 = { number: 2, title: "Wave 1 · 14–15 Dec", url: "https://example.test/milestone/2" };
const FACTORY = { number: 9, title: "Factory (if it saves time)", url: "https://example.test/milestone/9" };
const PHASE7 = { number: 10, title: "Phase 7 · Stripe subscriptions", url: "https://example.test/milestone/10" };

describe("refresh-roadmap (FAC-015)", () => {
  it("FAC-015 AC1: groups tasks into done, startable, needs-owner, and locked while excluding epics, Phase 7, and standalone chores", () => {
    const issues = [
      {
        number: 4,
        title: "Epic: Monorepo scaffold",
        state: "OPEN",
        labels: ["type:epic"],
        milestone: null,
        body: "",
      },
      {
        number: 39,
        title: "decide: something",
        state: "CLOSED",
        labels: ["owner:action"],
        milestone: WAVE0,
        body: "Part of #4.",
      },
      {
        number: 50,
        title: "action: DkIT policy",
        state: "OPEN",
        labels: ["owner:action"],
        milestone: WAVE0,
        body: "Implements PRV-006.\nPart of #4.",
      },
      {
        number: 70,
        title: "chore: scaffold pnpm workspace",
        state: "OPEN",
        labels: ["type:chore"],
        milestone: WAVE1,
        body: "Implements PLT-009.\nPart of #4.",
      },
      {
        number: 89,
        title: "feat: Hono app",
        state: "OPEN",
        labels: ["type:feature"],
        milestone: WAVE1,
        body: "Depends on: #70.\nPart of #4.",
      },
      {
        number: 93,
        title: "chore(ci): refresh roadmap",
        state: "OPEN",
        labels: ["type:chore"],
        milestone: FACTORY,
        blockedBy: [{ number: 39, state: "CLOSED" }],
        body: "Implements FAC-015.\nPart of #4.",
      },
      {
        number: 446,
        title: "chore: standalone",
        state: "CLOSED",
        labels: ["type:chore"],
        milestone: null,
        body: "",
      },
      {
        number: 449,
        title: "Epic: Phase 7",
        state: "OPEN",
        labels: ["type:epic"],
        milestone: null,
        body: "",
      },
      {
        number: 450,
        title: "decide: Phase 7 pricing",
        state: "OPEN",
        labels: ["owner:action"],
        milestone: PHASE7,
        body: "",
      },
    ];

    const status = computeRoadmapStatus({
      issues,
      openRequirements: new Set(["PRV-006"]),
      repo: "owner/repo",
    });

    assert.deepEqual(status.totals, {
      total: 5,
      done: 1,
      startable: 2,
      needsOwner: 1,
      locked: 1,
    });
    assert.deepEqual(
      status.groups.done.map((i) => i.number),
      [39],
    );
    assert.deepEqual(
      status.groups.startable.map((i) => i.number),
      [70, 93],
    );
    assert.deepEqual(
      status.groups.needsOwner.map((i) => i.number),
      [50],
    );
    assert.deepEqual(
      status.groups.locked.map((i) => i.number),
      [89],
    );
  });

  it("FAC-015 AC1: flags an unblocked agent task as needs-owner when a cited requirement has an **Open:** line (and ignores README.md)", () => {
    withTempWorkspace(({ specsDir }) => {
      writeFileSync(
        join(specsDir, "README.md"),
        "### XXX-001 Template\n- **Open:** ignored template line\n",
        "utf8",
      );
      writeFileSync(
        join(specsDir, "i18n.md"),
        [
          "# Spec: i18n",
          "",
          "### I18N-006 Search ignores diacritics",
          "- **Status:** accepted",
          "- **Acceptance:**",
          "  1. Works.",
          "",
          "### I18N-007 The glossary is used consistently",
          "- **Status:** accepted",
          "- **Open:** waiting for native speaker review.",
          "- **Acceptance:**",
          "  1. Consistent.",
        ].join("\n"),
        "utf8",
      );

      const openReqs = collectOpenRequirements(specsDir);
      assert.deepEqual([...openReqs], ["I18N-007"]);

      const status = computeRoadmapStatus({
        openRequirements: openReqs,
        issues: [
          {
            number: 81,
            title: "feat: Slovak string pass",
            state: "OPEN",
            labels: ["type:feature"],
            milestone: WAVE1,
            body: "## Implements\nI18N-007\n",
          },
          {
            number: 82,
            title: "feat: diacritics search",
            state: "OPEN",
            labels: ["type:feature"],
            milestone: WAVE1,
            body: "## Implements\nI18N-006\n",
          },
          {
            number: 83,
            title: "chore: template test",
            state: "OPEN",
            labels: ["type:chore"],
            milestone: WAVE1,
            body: "## Implements\nXXX-001\n",
          },
        ],
      });

      assert.deepEqual(
        status.groups.needsOwner.map((i) => i.number),
        [81],
      );
      assert.deepEqual(status.groups.needsOwner[0].openCitedRequirements, ["I18N-007"]);
      assert.deepEqual(
        status.groups.startable.map((i) => i.number),
        [82, 83],
      );
    });
  });

  it("FAC-015 AC1: renders deterministic wave table, all four groups, and Mermaid dependency graph", () => {
    const issues = [
      { number: 4, title: "Epic: Scaffold", state: "OPEN", labels: ["type:epic"], milestone: null, body: "" },
      { number: 70, title: "chore: scaffold", state: "OPEN", labels: ["type:chore"], milestone: WAVE1, body: "Part of #4." },
      { number: 89, title: "feat: server", state: "OPEN", labels: ["type:feature"], milestone: WAVE1, body: "Depends on: #70.\nPart of #4." },
    ];
    const s1 = renderRoadmapStatus(computeRoadmapStatus({ issues, repo: "owner/repo" }));
    const s2 = renderRoadmapStatus(computeRoadmapStatus({ issues: [...issues].reverse(), repo: "owner/repo" }));

    assert.equal(s1, s2, "Rendered output must be deterministic regardless of input ordering");
    assert.match(s1, /\*\*Startable \(1\):\*\*/);
    assert.match(s1, /\*\*Needs the owner's decision \(0\):\*\*/);
    assert.match(s1, /\*\*Done \(0\):\*\*/);
    assert.match(s1, /\*\*Locked \(1\):\*\*/);
    assert.match(s1, /```mermaid\nflowchart TB/);
  });

  it("FAC-015 AC1: paginates GitHub GraphQL issues via fetch and falls back to gh CLI without a token", async () => {
    const fetchCalls = [];
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      fetchCalls.push(body.variables);
      if (!body.variables.endCursor) {
        return {
          ok: true,
          json: async () => ({
            data: {
              repository: {
                issues: {
                  pageInfo: { hasNextPage: true, endCursor: "CURSOR_1" },
                  nodes: [{ number: 1, title: "First", state: "OPEN" }],
                },
              },
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          data: {
            repository: {
              issues: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ number: 2, title: "Second", state: "CLOSED" }],
              },
            },
          },
        }),
      };
    };

    const viaToken = await fetchIssuesGraphql({ repo: "org/repo", token: "tok", fetchImpl });
    assert.deepEqual(
      viaToken.map((i) => i.number),
      [1, 2],
    );
    assert.deepEqual(fetchCalls, [
      { owner: "org", name: "repo", endCursor: null },
      { owner: "org", name: "repo", endCursor: "CURSOR_1" },
    ]);

    const ghCalls = [];
    const viaGh = await fetchIssuesGraphql({
      repo: "org/repo",
      token: "",
      runCommand: (cmd, args) => {
        ghCalls.push({ cmd, args });
        return {
          status: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                issues: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [{ number: 3, title: "Via gh", state: "OPEN" }],
                },
              },
            },
          }),
        };
      },
    });
    assert.equal(ghCalls[0].cmd, "gh");
    assert.deepEqual(
      viaGh.map((i) => i.number),
      [3],
    );
  });

  it("FAC-015 AC2: closing a blocker moves tasks with no remaining open blockers from locked to startable, while keeping partially blocked tasks locked", () => {
    assert.deepEqual(
      extractBodyBlockers("Depends on: #10, #11.\nBlocked by: #12.\n```md\nDepends on: #999\n```"),
      [10, 11, 12],
    );

    const makeIssues = (blocker70State, blocker71State) => [
      { number: 70, title: "blocker A", state: blocker70State, labels: [], milestone: WAVE1, body: "" },
      { number: 71, title: "blocker B", state: blocker71State, labels: ["owner:action"], milestone: WAVE0, body: "" },
      {
        number: 101,
        title: "waits only on #70 (native)",
        state: "OPEN",
        labels: [],
        milestone: WAVE1,
        blockedBy: [{ number: 70, state: blocker70State }],
        body: "",
      },
      {
        number: 102,
        title: "waits on #70 (body) and #71 (native)",
        state: "OPEN",
        labels: [],
        milestone: WAVE1,
        blockedBy: [{ number: 71, state: blocker71State }],
        body: "- Depends on: #70.",
      },
    ];

    const before = computeRoadmapStatus({ issues: makeIssues("OPEN", "OPEN") });
    assert.deepEqual(
      before.groups.locked.map((i) => i.number),
      [101, 102],
    );

    const after70Closed = computeRoadmapStatus({ issues: makeIssues("CLOSED", "OPEN") });
    assert.deepEqual(
      after70Closed.groups.startable.map((i) => i.number),
      [101],
    );
    assert.deepEqual(
      after70Closed.groups.locked.map((i) => i.number),
      [102],
    );

    const afterBothClosed = computeRoadmapStatus({ issues: makeIssues("CLOSED", "CLOSED") });
    assert.deepEqual(
      afterBothClosed.groups.startable.map((i) => i.number),
      [101, 102],
    );
    assert.deepEqual(afterBothClosed.groups.locked, []);
  });

  it("FAC-015 AC1: an issue closed as not planned or duplicate is outside every count and the graph, and listed as not planned (#1196)", () => {
    const issues = [
      { number: 4, title: "Epic: Scaffold", state: "OPEN", labels: ["type:epic"], milestone: null, body: "" },
      { number: 70, title: "done", state: "CLOSED", stateReason: "COMPLETED", labels: [], milestone: WAVE1, body: "Part of #4." },
      { number: 71, title: "closed, no reason", state: "CLOSED", labels: [], milestone: WAVE1, body: "Part of #4." },
      { number: 72, title: "dropped", state: "CLOSED", stateReason: "NOT_PLANNED", labels: [], milestone: WAVE1, body: "Part of #4." },
      { number: 73, title: "dup (REST shape)", state: "closed", state_reason: "duplicate", labels: [], milestone: FACTORY, body: "Part of #9." },
      { number: 74, title: "open", state: "OPEN", labels: [], milestone: WAVE1, body: "Part of #4." },
    ];
    const status = computeRoadmapStatus({ issues, repo: "owner/repo" });

    assert.deepEqual(status.groups.done.map((i) => i.number), [70, 71]);
    assert.deepEqual(status.groups.notPlanned.map((i) => i.number), [72, 73]);
    assert.equal(status.totals.total, 3);
    assert.equal(status.totals.done, 2);
    assert.deepEqual(
      status.waves.map((w) => [w.key, w.total, w.done]),
      [["wave-1", 3, 2]],
      "a wave with only not-planned issues gets no row",
    );
    assert.doesNotMatch(status.mermaidGraph, /#9\b/, "not-planned issues are no box in the graph");
    assert.match(status.mermaidGraph, /#4 Scaffold \(2\/3\)/, "a shared box counts only the counted issues");

    const rendered = renderRoadmapStatus(status);
    assert.match(
      rendered,
      /- \*\*Not planned \(2, not counted\):\*\* Wave 1 \(1\): \[#72\]\(https:\/\/github\.com\/owner\/repo\/issues\/72\); Factory \(1\): \[#73\]/,
    );
    assert.match(rendered, /\*\*3 wave\/factory tasks\*\*/);

    const none = renderRoadmapStatus(computeRoadmapStatus({ issues: issues.slice(0, 2) }));
    assert.match(none, /- \*\*Not planned \(0, not counted\):\*\* none/);
  });

  it("FAC-015 AC2: a blocker closed as not planned no longer locks its dependants (#1196)", () => {
    const issues = [
      { number: 70, title: "dropped blocker", state: "CLOSED", stateReason: "NOT_PLANNED", labels: [], milestone: WAVE1, body: "" },
      {
        number: 101,
        title: "waits on #70",
        state: "OPEN",
        labels: [],
        milestone: WAVE1,
        blockedBy: [{ number: 70, state: "CLOSED" }],
        body: "",
      },
      { number: 102, title: "body-blocked on #70", state: "OPEN", labels: [], milestone: WAVE1, body: "Depends on: #70." },
    ];
    const status = computeRoadmapStatus({ issues });
    assert.deepEqual(status.groups.startable.map((i) => i.number), [101, 102]);
    assert.deepEqual(status.groups.locked, []);
  });

  it("FAC-015 AC1: the GraphQL query asks for each issue's close reason (#1196)", async () => {
    let sentQuery = "";
    await fetchIssuesGraphql({
      repo: "owner/repo",
      token: "dummy",
      fetchImpl: async (_url, init) => {
        sentQuery = JSON.parse(init.body).query;
        return {
          ok: true,
          json: async () => ({ data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [] } } } }),
        };
      },
    });
    assert.match(sentQuery, /\bstateReason\b/);
  });

  it("FAC-015 AC3: --write updates only between markers and preserves outside content byte-for-byte; --check fails on drift", () => {
    withTempWorkspace(({ root, specsDir }) => {
      writeFileSync(join(specsDir, "factory.md"), "### FAC-015 Roadmap\n- **Status:** accepted\n", "utf8");
      const inputPath = join(root, "issues.json");
      writeFileSync(
        inputPath,
        JSON.stringify({
          issues: [
            { number: 4, title: "Epic: Scaffold", state: "OPEN", labels: ["type:epic"], milestone: null, body: "" },
            { number: 70, title: "chore: scaffold", state: "OPEN", labels: ["type:chore"], milestone: WAVE1, body: "Part of #4." },
          ],
        }),
        "utf8",
      );

      const prefix = "# Roadmap\r\n\r\nProse before.\r\n\r\n## Status\r\n" + START_MARKER;
      const suffix = END_MARKER + "\r\n\r\n## Dependency graph\r\nHand-authored prose outside markers.\r\n";
      const roadmapPath = join(root, "roadmap.md");
      writeFileSync(roadmapPath, `${prefix}\r\nstale text\r\n${suffix}`, "utf8");

      const checkBefore = spawnSync(
        process.execPath,
        [SCRIPT_PATH, "--check", "--input", inputPath, "--roadmap", roadmapPath, "--specs-dir", specsDir, "--repo", "owner/repo"],
        { encoding: "utf8" },
      );
      assert.equal(checkBefore.status, 1, "--check must fail when marker content is stale");

      const writeRun = spawnSync(
        process.execPath,
        [SCRIPT_PATH, "--write", "--input", inputPath, "--roadmap", roadmapPath, "--specs-dir", specsDir, "--repo", "owner/repo"],
        { encoding: "utf8" },
      );
      assert.equal(writeRun.status, 0, writeRun.stderr);

      const updated = readFileSync(roadmapPath, "utf8");
      assert.ok(updated.startsWith(prefix), "Content before start marker must be preserved byte-for-byte");
      assert.ok(updated.endsWith(suffix), "Content after end marker must be preserved byte-for-byte");

      const checkAfter = spawnSync(
        process.execPath,
        [SCRIPT_PATH, "--check", "--input", inputPath, "--roadmap", roadmapPath, "--specs-dir", specsDir, "--repo", "owner/repo"],
        { encoding: "utf8" },
      );
      assert.equal(checkAfter.status, 0, checkAfter.stderr);

      // Tampering inside markers must fail --check
      const tampered = updated.replace("**Startable (1):**", "**Startable (99):**");
      writeFileSync(roadmapPath, tampered, "utf8");
      const checkTampered = spawnSync(
        process.execPath,
        [SCRIPT_PATH, "--check", "--input", inputPath, "--roadmap", roadmapPath, "--specs-dir", specsDir, "--repo", "owner/repo"],
        { encoding: "utf8" },
      );
      assert.equal(checkTampered.status, 1, "--check must fail on manual edits inside markers");

      // Missing markers throw cleanly
      assert.throws(() => applyStatusToRoadmap("# No markers", "ok"), /Missing start marker/);
      assert.throws(() => checkRoadmapStatus(`${END_MARKER}\n${START_MARKER}`, "ok"), /appears before/);
    });
  });

  it("FAC-015 AC6: --verify-markers-only passes a change between the markers and refuses any change outside them (#1198)", () => {
    const base = `# Roadmap\n\nProse.\n${START_MARKER}\nold\n${END_MARKER}\n\nMore prose.\n`;
    const inside = base.replace("\nold\n", "\nnew status\nwith lines\n");
    assert.deepEqual(verifyOnlyMarkersChanged(base, inside), { ok: true, reason: null });
    assert.equal(verifyOnlyMarkersChanged(base, base).ok, true);
    assert.match(verifyOnlyMarkersChanged(base, inside.replace("Prose.", "Prose!")).reason, /before/);
    assert.match(verifyOnlyMarkersChanged(base, inside.replace("More prose.", "More prose!")).reason, /after/);
    assert.match(verifyOnlyMarkersChanged(base, inside.replace(END_MARKER, "")).reason, /Missing end marker/);
    assert.match(
      verifyOnlyMarkersChanged(base, inside.replace(START_MARKER, `${START_MARKER}\n${START_MARKER}`)).reason,
      /Duplicate start marker/,
    );

    withTempWorkspace(({ root }) => {
      // A real git work tree: the base copy lives outside it, as $RUNNER_TEMP does in CI.
      const repo = join(root, "repo");
      mkdirSync(join(repo, "docs"), { recursive: true });
      const git = (...args) => {
        const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: repo, encoding: "utf8" });
        assert.equal(r.status, 0, r.stderr);
      };
      const roadmapPath = join(repo, "docs", "roadmap.md");
      const basePath = join(root, "base.md");
      git("init", "-q");
      writeFileSync(roadmapPath, base, "utf8");
      writeFileSync(join(repo, "README.md"), "readme\n", "utf8");
      git("add", ".");
      git("commit", "-q", "-m", "init");
      writeFileSync(basePath, base, "utf8");
      const verify = (...extra) =>
        spawnSync(process.execPath, [SCRIPT_PATH, "--verify-markers-only", ...extra, "--roadmap", roadmapPath], { encoding: "utf8" });

      writeFileSync(roadmapPath, inside, "utf8");
      const ok = verify("--base", basePath);
      assert.equal(ok.status, 0, ok.stderr);
      assert.match(ok.stdout, /docs\/roadmap\.md/);

      writeFileSync(roadmapPath, inside.replace("More prose.", "Edited."), "utf8");
      const outside = verify("--base", basePath);
      assert.equal(outside.status, 1);
      assert.match(outside.stderr, /Refusing the refresh: Content after/);

      writeFileSync(roadmapPath, inside, "utf8");
      writeFileSync(join(repo, "README.md"), "changed\n", "utf8");
      const otherFile = verify("--base", basePath);
      assert.equal(otherFile.status, 1);
      assert.match(otherFile.stderr, /Files other than docs\/roadmap\.md changed: +M README\.md/);
      git("checkout", "-q", "--", "README.md");

      writeFileSync(join(repo, "new.txt"), "x", "utf8");
      const untracked = verify("--base", basePath);
      assert.equal(untracked.status, 1);
      assert.match(untracked.stderr, /\?\? new\.txt/);

      const noBase = verify();
      assert.equal(noBase.status, 1);
      assert.match(noBase.stderr, /needs --base/);
    });
  });

  it("FAC-015 AC6: only an edit of the roadmap file passes the changed-files check (#1198)", () => {
    assert.deepEqual(verifyOnlyRoadmapFileChanged(""), { ok: true, reason: null });
    assert.equal(verifyOnlyRoadmapFileChanged(" M docs/roadmap.md\n").ok, true);
    assert.equal(verifyOnlyRoadmapFileChanged("M  docs/roadmap.md\n").ok, true);
    for (const bad of [" M docs/roadmap.md\n M README.md\n", "?? x.md\n", " D docs/roadmap.md\n", "R  docs/roadmap.md -> docs/r.md\n"]) {
      assert.equal(verifyOnlyRoadmapFileChanged(bad).ok, false, bad);
    }
  });

  it("FAC-015 AC3: an issue title cannot put HTML or a marker into the status view (#1198)", () => {
    assert.equal(escapeTitle(`x ${END_MARKER} <b>&\ny`), "x &lt;!-- roadmap-status:end --&gt; &lt;b&gt;&amp; y");
    const status = computeRoadmapStatus({
      issues: [{ number: 70, title: `evil ${END_MARKER}`, state: "OPEN", labels: [], milestone: WAVE1, body: "" }],
    });
    const rendered = renderRoadmapStatus(status);
    assert.ok(!rendered.includes(END_MARKER), "no marker look-alike in the output");
    const roadmap = applyStatusToRoadmap(`a\n${START_MARKER}\nold\n${END_MARKER}\nb\n`, rendered);
    assert.equal(verifyOnlyMarkersChanged(`a\n${START_MARKER}\nold\n${END_MARKER}\nb\n`, roadmap).ok, true);
  });

  it("FAC-015 AC5: any change to an issue starts the refresh with no agent (#1198)", () => {
    const wf = readFileSync(WORKFLOW_PATH, "utf8");
    const types = /\n  issues:\n    types: \[([^\]]+)\]/.exec(wf);
    assert.ok(types, "the workflow runs on issue events");
    const list = types[1].split(",").map((t) => t.trim());
    for (const t of ["opened", "edited", "closed", "reopened", "labeled", "unlabeled", "milestoned", "demilestoned"]) {
      assert.ok(list.includes(t), `issues: ${t}`);
    }
    for (const path of ["docs/specs/**", "docs/roadmap.md", "factory/scripts/refresh-roadmap.mjs"]) {
      assert.ok(wf.includes(`      - ${path}\n`), `push to main on ${path}`);
    }
  });

  it("FAC-015 AC6, FAC-012 AC6: the refresh workflow commits to main with contents: write and issues: read only, and opens no branch or pull request (#1198)", () => {
    const wf = readFileSync(WORKFLOW_PATH, "utf8");
    assert.doesNotMatch(wf, /gh pr\b|pulls|pull-requests:\s*write|chore\/roadmap-refresh/, "no refresh branch or pull request");
    for (const pushLine of wf.split("\n").filter((l) => /\bgit push\b/.test(l))) {
      assert.doesNotMatch(pushLine, /\s-f\b|--force|\s\+/, "never force-pushes");
    }
    assert.match(wf, /git push origin HEAD:main\b/);
    assert.match(wf, /--verify-markers-only --base/);
    const refreshJob = wf.slice(wf.indexOf("\n  refresh:"));
    const perms = /\n    permissions:\n((?:      .+\n)+)/.exec(refreshJob);
    assert.ok(perms, "refresh job declares its permissions");
    assert.deepEqual(
      perms[1].trim().split("\n").map((l) => l.trim()).sort(),
      ["contents: write", "issues: read"],
    );
    // Its own commit cannot start it again: GITHUB_TOKEN pushes start no workflow, and the
    // push trigger also skips the bot's own pushes.
    assert.match(wf, /github\.actor != 'github-actions\[bot\]'/);
  });
});
