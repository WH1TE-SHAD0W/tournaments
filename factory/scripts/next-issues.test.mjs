import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildQueue, fetchOpenIssues, issuesOfPull, kindRank, parseArgs, priorityRank } from "./next-issues.mjs";

const issue = (number, labels, extra = {}) => ({ number, title: `Issue ${number}`, labels, body: "", ...extra });

describe("next-issues order", () => {
  it("orders by priority, then features and frontend, then chores, then factory lessons", () => {
    const { queue } = buildQueue([
      issue(1, ["factory:lesson", "status:ready", "priority:high"]),
      issue(2, ["type:chore", "priority:high"]),
      issue(3, ["type:feature", "priority:low"]),
      issue(4, ["area:web", "type:chore", "priority:high"]),
      issue(5, ["type:feature", "priority:high"]),
      issue(6, ["type:chore", "priority:medium"]),
      issue(7, ["type:chore"]),
    ]);
    assert.deepEqual(
      queue.map((i) => i.number),
      [4, 5, 2, 1, 6, 3, 7],
    );
  });

  it("puts the earlier wave first, then the lower number", () => {
    const { queue } = buildQueue([
      issue(10, ["type:feature", "priority:high"]),
      issue(11, ["type:feature", "priority:high"], { milestone: { title: "Wave 5 · 22–23 Dec" } }),
      issue(12, ["type:feature", "priority:high"], { milestone: { title: "Wave 3 · 18–19 Dec" } }),
      issue(9, ["type:feature", "priority:high"]),
    ]);
    assert.deepEqual(
      queue.map((i) => i.number),
      [12, 11, 9, 10],
    );
  });

  it("ranks labels as documented", () => {
    assert.equal(priorityRank(["priority:low", "priority:high"]), 0);
    assert.equal(priorityRank([]), 3);
    assert.equal(kindRank(["type:bug"]), 0);
    assert.equal(kindRank(["area:docs", "type:chore"]), 1);
    assert.equal(kindRank(["factory:lesson", "area:web"]), 2);
  });
});

describe("next-issues exclusions", () => {
  it("leaves out owner actions, blocked, in-progress, in-review and epics", () => {
    const { queue, excluded } = buildQueue([
      issue(1, ["owner:action", "priority:high"]),
      issue(2, ["status:blocked"]),
      issue(3, ["status:in-progress"]),
      issue(4, ["status:in-review"]),
      issue(5, ["type:epic"]),
      issue(6, ["type:feature"]),
    ]);
    assert.deepEqual(
      queue.map((i) => i.number),
      [6],
    );
    assert.deepEqual(
      excluded.map((e) => e.reason),
      ["owner:action", "status:blocked", "status:in-progress", "status:in-review", "type:epic"],
    );
  });

  it("leaves out factory lessons the owner has not approved", () => {
    const { queue, excluded } = buildQueue([
      issue(40, ["factory:lesson", "status:triage"]),
      issue(41, ["factory:lesson", "status:ready"]),
    ]);
    assert.deepEqual(
      queue.map((i) => i.number),
      [41],
    );
    assert.deepEqual(excluded, [{ number: 40, reason: "lesson not approved" }]);
  });

  it("leaves out held issues, their children and held milestones", () => {
    const { queue, excluded } = buildQueue([
      issue(449, ["type:feature"]),
      issue(450, []),
      issue(500, ["type:feature"], { body: "Part of #449." }),
      issue(501, [], { milestone: { title: "Later · after the first release" } }),
      issue(682, ["type:chore"], { milestone: { title: "Wave 1 · held" } }),
      issue(683, ["type:chore"], { milestone: { title: "Wave 10 · 24–25 May" } }),
    ], { issues: new Set([449, 450]), milestones: ["Later", "Wave 1"] });
    assert.deepEqual(
      queue.map((i) => i.number),
      [683],
    );
    assert.deepEqual(excluded, [
      { number: 449, reason: "held" },
      { number: 450, reason: "held" },
      { number: 500, reason: "held" },
      { number: 501, reason: "held milestone Later" },
      { number: 682, reason: "held milestone Wave 1" },
    ]);
  });

  it("leaves out an issue whose Depends on or blocked-by issues are still open", () => {
    const { queue, excluded } = buildQueue([
      issue(20, ["type:feature"], { body: "- Depends on: #21, #99." }),
      issue(21, ["type:feature"]),
      issue(22, ["type:feature"], { blockedBy: [21] }),
      issue(23, ["type:feature"], { body: "Depends on: #98 (closed)" }),
    ]);
    assert.deepEqual(
      queue.map((i) => i.number),
      [21, 23],
    );
    assert.deepEqual(excluded, [
      { number: 20, reason: "depends on open #21" },
      { number: 22, reason: "depends on open #21" },
    ]);
  });

  it("leaves out an issue that already has an open PR, and ignores pull requests in the list", () => {
    const { queue, excluded } = buildQueue([
      issue(30, ["type:feature"], { openPr: 31 }),
      issue(31, ["type:feature"], { pull_request: {} }),
      issue(32, ["type:feature"]),
    ]);
    assert.deepEqual(
      queue.map((i) => i.number),
      [32],
    );
    assert.deepEqual(excluded, [{ number: 30, reason: "open PR #31" }]);
  });
});

describe("next-issues GitHub reads", () => {
  it("finds a PR's issue from Closes lines, else from its branch", () => {
    assert.deepEqual(issuesOfPull({ body: "Closes #12\nFixes #13", head: { ref: "feat/99-x" } }), [12, 13]);
    assert.deepEqual(issuesOfPull({ body: "Refs #5", head: { ref: "docs/913-showcase" } }), [913]);
    assert.deepEqual(issuesOfPull({ body: "", head: { ref: "chore/roadmap-refresh" } }), []);
  });

  it("uses REST only: issues, pulls and blocked-by links, page by page", () => {
    const calls = [];
    const page1 = Array.from({ length: 100 }, (_, k) => issue(k + 1, ["type:chore", "owner:action"]));
    const run = (args) => {
      calls.push(args.join(" "));
      const path = args[1];
      assert.equal(args[0], "api");
      assert.doesNotMatch(path, /graphql/);
      if (path.includes("/issues?") && path.endsWith("page=1")) return [...page1.slice(0, 99), { number: 500, pull_request: {} }];
      if (path.includes("/issues?")) return [issue(200, ["type:feature"]), issue(201, ["type:feature"])];
      if (path.includes("/pulls?")) return [{ number: 600, body: "Closes #201", head: { ref: "feat/201-x" } }];
      if (path.endsWith("/200/dependencies/blocked_by")) return [{ number: 7, state: "open" }, { number: 3, state: "closed" }];
      return [];
    };
    const issues = fetchOpenIssues("o/r", { run });
    assert.ok(calls.includes("api repos/o/r/issues?state=open&per_page=100&page=2"));
    assert.ok(!calls.some((c) => c.includes("/1/dependencies")), "label-excluded issues need no link call");
    const by = new Map(issues.map((i) => [i.number, i]));
    assert.equal(by.has(500), false);
    assert.deepEqual(by.get(200).blockedBy, [7]);
    assert.equal(by.get(201).openPr, 600);
    assert.deepEqual(
      buildQueue(issues).queue.map((i) => i.number),
      [],
    );
  });

  it("parses its options", () => {
    assert.deepEqual(parseArgs(["--limit", "3", "--json"]), { limit: 3, json: true, repo: null, input: null });
    assert.throws(() => parseArgs(["--limit", "0"]), /Invalid --limit/);
    assert.throws(() => parseArgs(["--nope"]), /Unknown argument/);
  });
});
