import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { colourShares, fileFor, parseArgs, parseSteps } from "./shoot.mjs";

// Only the parts that need no browser: CI has none.
describe("shoot (ADR 0017)", () => {
  it("reads sizes, themes and defaults", () => {
    const o = parseArgs(["--out", "x", "--sizes", "390, 1280", "--theme", "dark,light", "--reduced"]);
    assert.deepEqual(o.sizes, [390, 1280]);
    assert.deepEqual(o.theme, ["dark", "light"]);
    assert.equal(o.reduced, true);
    assert.equal(o.dir, "dist");
    assert.deepEqual(o.film, []);
  });

  it("refuses a missing folder, an unknown option and a size that is no width", () => {
    assert.throws(() => parseArgs([]), /--out/);
    assert.throws(() => parseArgs(["--out", "x", "--size", "390"]), /Unknown option/);
    assert.throws(() => parseArgs(["--out", "x", "--sizes", "phone"]), /--sizes/);
    assert.throws(() => parseArgs(["--out"]), /needs a value/);
  });

  it("splits film steps, also when a selector holds a colon or a child combinator", () => {
    assert.deepEqual(parseSteps("see:#a > click:li:nth-child(2) > b > drag:#k:40,-10 > key:ArrowRight > wait:500"), [
      { kind: "see", target: "#a" },
      { kind: "click", target: "li:nth-child(2) > b" },
      { kind: "drag", target: "#k", dx: 40, dy: -10 },
      { kind: "key", target: "ArrowRight" },
      { kind: "wait", ms: 500 },
    ]);
  });

  it("reads a scroll step, up as well as down", () => {
    assert.deepEqual(parseSteps("scroll:1800:3000 > scroll:-600:900"), [
      { kind: "scroll", px: 1800, ms: 3000 },
      { kind: "scroll", px: -600, ms: 900 },
    ]);
    assert.throws(() => parseSteps("scroll:far"), /scroll:/);
  });

  it("adds up near shades and leaves out traces", () => {
    const px = (n, r, g, b) => Array(n).fill([r, g, b, 255]).flat();
    const shares = colourShares([...px(598, 20, 30, 40), ...px(2, 28, 36, 44), ...px(300, 250, 250, 240), ...px(97, 255, 90, 30), ...px(3, 0, 200, 0)]);
    assert.deepEqual(shares.map((s) => s.percent), [60, 30, 10]);
  });

  it("names a step it cannot read", () => {
    assert.throws(() => parseSteps("hover:#a"), /Unknown step "hover:#a"/);
    assert.throws(() => parseSteps("wait:soon"), /milliseconds/);
    assert.throws(() => parseSteps("drag:#a"), /drag:/);
  });

  it("serves only files inside the folder", () => {
    const root = mkdtempSync(join(tmpdir(), "shoot-"));
    try {
      const dist = join(root, "dist");
      mkdirSync(join(dist, "work"), { recursive: true });
      writeFileSync(join(dist, "work", "index.html"), "page");
      writeFileSync(join(root, "secret.txt"), "secret");
      assert.equal(fileFor(dist, "/work/?a=1"), join(dist, "work", "index.html"));
      assert.equal(fileFor(dist, "/missing"), null);
      assert.equal(fileFor(dist, "/%2e%2e/secret.txt"), null);
      assert.equal(fileFor(dist, "/%zz"), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
