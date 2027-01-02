import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { SITES, ask, report } from "./design-tools.mjs";

const all = (open) => SITES.map((s) => ({ ...s, open }));
const here = { playwright: "/x", chromium: true, webkit: "/y", blender: true, sites: all(true) };

test("nothing is asked when all is there, nor for what only some jobs need", () => {
  assert.equal(ask(report(here)), "");
  assert.equal(ask(report({ ...here, blender: false, sites: SITES.map((s) => ({ ...s, open: !s.only })) })), "");
});
test("a site that isn't allowed is named with its reason, and the person is asked once for all of them", () => {
  const r = report({ ...here, webkit: null, sites: SITES.map((s) => ({ ...s, open: s.host !== "cdn.playwright.dev" })) }), text = ask(r);
  assert.deepEqual(r.allow, ["cdn.playwright.dev"]);
  assert.match(text, /not allowed: cdn\.playwright\.dev \(WebKit/);
  assert.match(text, /add_allowed_hosts \["cdn\.playwright\.dev"\]/);
  assert.match(text, /says no, go on without it/);
});
test("a machine without curl says nothing about sites, and one without Playwright isn't ready", () => {
  assert.deepEqual(report({ ...here, sites: all(null) }).allow, []);
  assert.equal(report({ ...here, playwright: null, chromium: false, webkit: null }).ready, false);
});
test("the hook speaks only when a design agent is started, once per session, and never blocks", () => {
  const hook = (type, session) => spawnSync(process.execPath, ["factory/guards/design-tools-hint.mjs"], { input: JSON.stringify({ session_id: session, tool_input: { subagent_type: type } }), encoding: "utf8", env: { ...process.env, PATH: "", PW_WEBKIT: "/none" } });
  const id = `t${process.pid}-${Date.now()}`;
  for (const r of [hook("reviewer", id), hook(undefined, id)]) assert.deepEqual([r.status, r.stdout], [0, ""]);
  assert.equal(hook("designer", id).status, 0);
  assert.deepEqual([hook("designer", id).status, hook("designer", id).stdout], [0, ""]);
});
