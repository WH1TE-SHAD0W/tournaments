import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { MODELS, explain, kind, parse, pictureIn, request } from "./make-image.mjs";

const args = (...more) => ["--prompt", "a red lamp on a table", "--out", "lamp.png", ...more];

describe("make-image (factory/rules/pictures.md)", () => {
  it("asks for one small picture unless told otherwise", () => {
    assert.deepEqual(request(parse(args())), { model: MODELS[0], input: "a red lamp on a table", response_format: { type: "image", aspect_ratio: "16:9", image_size: "1K", mime_type: "image/png" } });
  });

  it("sends the pictures it starts from", () => {
    const f = join(mkdtempSync(join(tmpdir(), "image-")), "sketch.jpg");
    writeFileSync(f, "x");
    const r = request(parse(args("--ref", f, "--transparent")));
    assert.deepEqual(r.input[1], { type: "image", data: "eA==", mime_type: "image/jpeg" });
    assert.equal(r.response_format.background, "transparent");
  });

  it("refuses what can't work or shouldn't leave the machine", () => {
    for (const bad of [["--out", "a.png"], args("--ratio", "7:5"), args("--size", "9K"), args("--ref", "missing.png"), args("--colour", "red"), ["--prompt", "x", "--out", "a.jpg", "--transparent"], ["--prompt", "a card for anna@example.test", "--out", "a.png"]]) assert.throws(() => parse(bad), undefined, bad.join(" "));
  });

  it("finds the picture in the answer, or says what came instead", () => {
    assert.equal(pictureIn({ steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: "Here" }, { type: "image", data: "eA==" }] }] }).data, "eA==");
    assert.throws(() => pictureIn({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "I can't draw that." }] }] }), /can't draw that/);
  });

  it("knows a file by its first bytes, not by its name", () => {
    assert.equal(kind(Buffer.from([0xff, 0xd8, 0xff])), "image/jpeg");
    assert.equal(kind(Buffer.from([0x89, 0x50, 0x4e])), "image/png");
  });

  it("says what to do about a missing key, and never shows one", () => {
    assert.match(explain(400, "API key not valid"), /network secret for generativelanguage\.googleapis\.com/);
    assert.match(explain(429, ""), /budget/);
  });
});
