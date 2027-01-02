import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findPlaywright } from "./built-site.mjs";

const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("./sentences.mjs", import.meta.url)), ...args], { encoding: "utf8" });
const real = { skip: findPlaywright() ? false : "Playwright is not on this machine" };

test("a sentence that outlives a press is told where it stands, and what comes by itself is waited for", real, () => {
  const dir = mkdtempSync(join(tmpdir(), "said-")), out = mkdtempSync(join(tmpdir(), "said-out-"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><title>Lamp</title><h1>The lamp is on.</h1><p id="s">Nobody is here.</p><p style="position:absolute;width:1px;height:1px;overflow:hidden">A drawing of a lamp</p>
    <button onclick="s.textContent='You switched it off.'">Switch</button><script>setTimeout(() => { if (s.textContent.startsWith("Nobody")) s.textContent = "Somebody comes."; }, 1500)</script>`);
  const r = run("--dir", dir, "--out", out, "--wait", "1", "--long", "3");
  assert.equal(r.status, 0, r.stderr);
  const orders = readFileSync(join(out, "orders.md"), "utf8"), table = readFileSync(join(out, "sentences.md"), "utf8");
  assert.match(orders, /Switch\*\*: You switched it off\. _still: The lamp is on\. \/ \(heard\) A drawing of a lamp_/);
  assert.match(orders, /by itself, after \d s\*\*: Somebody comes\. ~~Nobody is here\.~~/);
  assert.match(table, /\| You switched it off\. \| Switch \(/);
});

test("wrong use is named", () => {
  assert.match(run("--dir", "x").stderr, /--dir and --out are needed/);
  assert.match(run("--colour", "red").stderr, /Unknown or without a value: --colour/);
  assert.match(run("--help").stdout, /sentences\.md \(start here\)/);
});
