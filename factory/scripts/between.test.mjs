import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findPlaywright } from "./built-site.mjs";
import { between, parseArgs, worth } from "./between.mjs";

const cell = (r) => [{ r, g: 0, b: 0, detail: 0 }];
test("only pictures in which something changed are shown, with the first and the last, and no more than fit", () => {
  assert.deepEqual(worth([cell(0), cell(0), cell(90), cell(90), cell(180), cell(180)]), [0, 2, 4, 5]);
  assert.equal(worth(Array.from({ length: 40 }, (_, i) => cell(i % 2 ? 0 : 200)), 12).length, 12);
});

test("states come from checks.json or --do, and wrong use is named", () => {
  const f = join(mkdtempSync(join(tmpdir(), "between-")), "checks.json");
  writeFileSync(f, '{ "paths": ["/a/"], "states": ["#x", { "name": "y", "do": "#y > wait:100" }] }');
  assert.deepEqual([parseArgs(["--out", "o", "--checks", f]).paths, parseArgs(["--out", "o", "--checks", f]).states], [["/a/"], ["#x", "#y > wait:100"]]);
  assert.throws(() => parseArgs(["--out", "o"]), /No states/);
  assert.throws(() => parseArgs(["--do", "#x"]), /--out/);
});

test("the way to a state is filmed, and one in which nothing moves is named", { skip: findPlaywright() ? false : "Playwright is not on this machine" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "between-")), out = join(dir, "out");
  writeFileSync(join(dir, "index.html"), '<!doctype html><title>t</title><button id="go" onclick="b.style.translate=\'0 400px\'">Go</button><button id="no">No</button><div id="b" style="width:200px;height:120px;background:#c00;transition:translate .6s"></div>');
  const said = await between({ dir, out, paths: ["/"], states: ["#go", "#no", "#gone"], sizes: ["390x844"], for: 900 });
  assert.deepEqual(said, ["390x844: not reached: #gone", "390x844: 1 ways in 1 sheets", "390x844: nothing moved: / #no"]);
  assert.deepEqual(readdirSync(out), ["between-390x844-1.jpg"]);
});
