import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeLabelChanges, extractClosingIssues, processEvent } from "./issue-status-labels.mjs";

describe("issue-status-labels", () => {
  describe("extractClosingIssues", () => {
    it("FAC-013 AC3: extracts Closes, Fixes, and Resolves issue numbers case-insensitively and deduplicates", () => {
      const body = `
## Problem
Something broke.

Closes #75
fixes #12
RESOLVES #99
closes #75
Closed: #101
`;
      assert.deepEqual(extractClosingIssues(body), [75, 12, 99, 101]);
    });

    it("FAC-013 AC3: ignores bare placeholders and non-closing references", () => {
      const body = `
Refs #14
Part of #38
Related to #22
Closes #
Closes #<N>
Fixes #0
`;
      assert.deepEqual(extractClosingIssues(body), []);
      assert.deepEqual(extractClosingIssues(""), []);
      assert.deepEqual(extractClosingIssues(null), []);
    });
  });

  describe("computeLabelChanges", () => {
    it("FAC-013 AC3: adds status:in-review and removes other status:* labels when PR opens", () => {
      assert.deepEqual(
        computeLabelChanges({
          event: "pull_request_target",
          action: "opened",
          state: "open",
          currentLabels: ["type:chore", "status:in-progress", "area:infra"],
        }),
        { add: ["status:in-review"], remove: ["status:in-progress"] },
      );

      assert.deepEqual(
        computeLabelChanges({
          event: "pull_request",
          action: "reopened",
          state: "open",
          currentLabels: ["status:triage", "status:ready", "status:blocked"],
        }),
        { add: ["status:in-review"], remove: ["status:triage", "status:ready", "status:blocked"] },
      );
    });

    it("FAC-013 AC3: does not re-add status:in-review if already present on PR edit", () => {
      assert.deepEqual(
        computeLabelChanges({
          event: "pull_request_target",
          action: "edited",
          state: "open",
          currentLabels: ["status:in-review", "area:infra"],
        }),
        { add: [], remove: [] },
      );
    });

    it("FAC-013 AC3: ignores edited event when PR is already closed", () => {
      assert.deepEqual(
        computeLabelChanges({
          event: "pull_request_target",
          action: "edited",
          state: "closed",
          currentLabels: ["area:infra"],
        }),
        { add: [], remove: [] },
      );
    });

    it("FAC-013 AC5: never adds status:in-progress or status:blocked and clears all status:* labels when PR merges", () => {
      const openChanges = computeLabelChanges({
        event: "pull_request_target",
        action: "opened",
        state: "open",
        currentLabels: [],
      });
      assert.equal(openChanges.add.includes("status:in-progress"), false);
      assert.equal(openChanges.add.includes("status:blocked"), false);
      assert.deepEqual(openChanges.add, ["status:in-review"]);

      assert.deepEqual(
        computeLabelChanges({
          event: "pull_request_target",
          action: "closed",
          merged: true,
          currentLabels: ["type:feature", "status:in-review", "status:blocked", "area:web"],
        }),
        { add: [], remove: ["status:in-review", "status:blocked"] },
      );
    });

    it("FAC-013 AC5: removes only status:in-review when PR is closed without merging", () => {
      assert.deepEqual(
        computeLabelChanges({
          event: "pull_request_target",
          action: "closed",
          merged: false,
          currentLabels: ["type:feature", "status:in-review", "status:in-progress"],
        }),
        { add: [], remove: ["status:in-review"] },
      );

      assert.deepEqual(
        computeLabelChanges({
          event: "pull_request_target",
          action: "closed",
          merged: false,
          currentLabels: ["status:in-progress"],
        }),
        { add: [], remove: [] },
      );
    });

    it("FAC-013 AC5: removes all status:* labels when an issue is closed directly", () => {
      assert.deepEqual(
        computeLabelChanges({
          event: "issues",
          action: "closed",
          currentLabels: ["type:chore", "status:ready", "status:blocked", "area:infra"],
        }),
        { add: [], remove: ["status:ready", "status:blocked"] },
      );
    });
  });

  describe("processEvent", () => {
    it("FAC-013 AC3: updates referenced issues and skips pull requests or missing issues", async () => {
      const calls = [];
      const issues = new Map([
        [75, { number: 75, labels: [{ name: "status:in-progress" }, { name: "area:infra" }] }],
        [76, { number: 76, pull_request: {}, labels: [{ name: "status:triage" }] }],
      ]);
      const api = {
        async getIssue(num) {
          return issues.get(num) ?? null;
        },
        async addLabels(num, labels) {
          calls.push(["add", num, labels]);
        },
        async removeLabel(num, label) {
          calls.push(["remove", num, label]);
        },
      };

      await processEvent({
        eventName: "pull_request_target",
        payload: {
          action: "opened",
          pull_request: {
            state: "open",
            merged: false,
            body: "Implements feature.\n\nCloses #75\nCloses #76\nCloses #999",
          },
        },
        api,
      });

      assert.deepEqual(calls, [
        ["remove", 75, "status:in-progress"],
        ["add", 75, ["status:in-review"]],
      ]);
    });

    it("FAC-013 AC5: removes status:in-review from an issue unlinked during an open PR edit", async () => {
      const calls = [];
      const issues = new Map([
        [74, { number: 74, labels: [{ name: "status:in-review" }] }],
        [75, { number: 75, labels: [{ name: "status:ready" }] }],
      ]);
      const api = {
        async getIssue(num) {
          return issues.get(num) ?? null;
        },
        async addLabels(num, labels) {
          calls.push(["add", num, labels]);
        },
        async removeLabel(num, label) {
          calls.push(["remove", num, label]);
        },
      };

      await processEvent({
        eventName: "pull_request_target",
        payload: {
          action: "edited",
          changes: { body: { from: "Closes #74" } },
          pull_request: {
            state: "open",
            merged: false,
            body: "Closes #75",
          },
        },
        api,
      });

      assert.deepEqual(calls, [
        ["remove", 75, "status:ready"],
        ["add", 75, ["status:in-review"]],
        ["remove", 74, "status:in-review"],
      ]);
    });
  });
});
