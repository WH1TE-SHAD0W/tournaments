import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findPlaywright } from "./built-site.mjs";
import { check, faultsOf, mb, weigh } from "./check-media.mjs";

test("weigh: bytes per kind", () => {
  assert.deepEqual(weigh([["/a.webp", 10], ["/b.mp4", 20], ["/c.js", 5], ["/index.html", 1]]), { pictures: 10, films: 20, code: 5, other: 1 });
  assert.equal(mb(1048576 * 1.5), "1.50 MB");
});

test("faults: soft pictures, no alt attribute, sound that starts alone, other sites; an empty alt is decoration", () => {
  const screen = { name: "phone", shown: [{ file: "a.webp", enlarged: 2, alt: "A" }, { file: "b.webp", enlarged: 1.2, alt: "" }, { file: "c.webp", enlarged: 1, alt: null }], films: [{ file: "f.mp4", startsAlone: true, muted: false }, { file: "g.mp4", startsAlone: true, muted: true }], outside: ["x.example"] };
  assert.deepEqual(faultsOf([screen]), ["phone: a.webp is enlarged 2.0 times", "phone: c.webp has no alt attribute", "phone: f.mp4 starts by itself with sound", "phone: asks x.example"]);
});

test("a small picture shown large is found on a real page, by the size of its file", { skip: findPlaywright() ? false : "Playwright is not on this machine" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "media-"));
  writeFileSync(join(dir, "dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
  writeFileSync(join(dir, "index.html"), '<!doctype html><title>t</title><img src="dot.png" srcset="dot.png 100w" sizes="100px" width="100" alt="Dot">');
  const [phone] = await check({ dir });
  assert.equal(phone.shown[0].enlarged, 200);
  assert.equal(phone.opening.pictures > 0, true);
});

test("what a worker fetches is weighed too", { skip: findPlaywright() ? false : "Playwright is not on this machine" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "media-"));
  writeFileSync(join(dir, "big.bin"), Buffer.alloc(300000));
  writeFileSync(join(dir, "w.js"), "fetch('/big.bin').then((r) => r.arrayBuffer())");
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>t</title><script>new Worker('/w.js')</script>");
  const [phone] = await check({ dir });
  assert.ok(phone.opening.other >= 300000 && phone.opening.other < 310000, String(phone.opening.other));
});
