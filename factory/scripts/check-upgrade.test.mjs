import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { claims, compare, made, read, scores } from "./check-upgrade.mjs";

const OLD = { text: "Orders\nThe shop in Trnava opened in 1998 and sells 4,800 lamps a year.\nIt has 12 people.\n“We never close on Mondays,” says Anna Smith.\nNews\n01 / 05", features: [{ kind: "link", value: "https://example.test/a" }, { kind: "control", value: "Pause" }, { kind: "address", value: "/#news" }, { kind: "film", value: "lamp.mp4" }] };
const same = { ...OLD, features: [...OLD.features], places: [] };
const change = (from, to) => ({ ...same, text: OLD.text.replace(from, to) });
const issues = (after, ledger, sources) => compare(OLD, after, ledger, sources).problems.map((p) => `${p.group}: ${p.item}`);

describe("check-upgrade (factory/rules/upgrade.md)", () => {
  it("finds the numbers, names and quotes of a text, and no counters", () => {
    assert.deepEqual(claims(OLD.text).map((c) => `${c.kind} ${c.value}`), ["number 1998", "number 4800", "name Trnava", "number 12", "name Mondays", "name Anna", "name Smith", "quote We never close on Mondays,"]);
  });

  it("passes a version that says and does the same", () => {
    assert.deepEqual(issues(same), []);
    assert.deepEqual(scores(compare(OLD, same)), { content: 100, features: 100, sourced: 100 });
  });

  it("names every fact, quote and feature that is gone", () => {
    assert.deepEqual(issues(change("1998", "the nineties")), ["content: number: 1998"]);
    assert.deepEqual(issues(change(" in Trnava", "")), ["content: name: Trnava"]);
    assert.deepEqual(issues(change("never close", "rarely close")), ["content: quote: We never close on Mondays,", "invented: quote: We rarely close on Mondays,"]);
    assert.deepEqual(issues({ ...same, features: OLD.features.slice(1) }), ["features: link: https://example.test/a"]);
    assert.ok(scores(compare(OLD, change("1998", "long ago"))).content < 100);
  });

  it("does not take a short number for the same fact when it stands somewhere else", () => {
    assert.deepEqual(issues(change("It has 12 people.", "Open until 12.")), ["content: number: 12"]);
    assert.equal(made({ kind: "number", value: "4800", where: "" }, "4 800 kusov"), true);
    assert.equal(made({ kind: "number", value: "7:19", where: "" }, "at 07:19:32"), true);
  });

  it("names what is neither in the old version nor in a source", () => {
    const more = change("a year.", "a year and won 7 awards in Vienna.");
    assert.deepEqual(issues(more), ["invented: number: 7", "invented: name: Vienna"]);
    assert.deepEqual(issues(more, {}, "In 2024 it won 7 awards in Vienna."), []);
    assert.deepEqual(issues(more, { added: [{ text: "number: 7", source: "owner, issue comment" }, { text: "name: Vienna", source: "" }] }), ["invented: name: Vienna"]);
  });

  it("accepts a change only when the new version has what the ledger says", () => {
    const after = { ...same, features: [...OLD.features.filter((f) => f.value !== "Pause"), { kind: "control", value: "Stop" }] };
    assert.deepEqual(issues(after, { kept: [{ old: "control: Pause", now: "control: Stop" }] }), []);
    assert.deepEqual(issues(after, { kept: [{ old: "control: Pause", now: "control: Hold" }] }), ["features: control: Pause"]);
    assert.deepEqual(issues(after, { kept: [{ old: "control: P*", now: "control: Stop" }] }), []);
  });

  it("lets go of what the new version already tells, or what tells nothing, when the ledger says so", () => {
    const after = { ...same, features: OLD.features.filter((f) => f.kind !== "film") };
    const left = (e) => compare(OLD, after, { kept: [{ old: "film: lamp.mp4", ...e }] });
    assert.deepEqual(left({ covered: "sells 4,800 lamps" }).problems, []);
    assert.equal(left({ covered: "sells 4,800 lamps" }).features.left, 1);
    assert.equal(left({ covered: "a drawing of the lamp" }).problems.length, 1);
    assert.deepEqual(left({ nothing: "a loading animation" }).problems, []);
  });

  it("names what the new version shows twice", () => {
    const after = { ...same, repeats: ["picture: lamp.webp"] };
    assert.deepEqual(issues(after), ["repeated: picture: lamp.webp"]);
    assert.deepEqual(issues(after, { repeats: [{ text: "picture: lamp.webp", reason: "before and after" }] }), []);
  });

  it("accepts a loss only with a reason and the owner's approval", () => {
    const after = { ...same, features: OLD.features.filter((f) => f.kind !== "film") };
    assert.deepEqual(issues(after, { kept: [{ old: "film: lamp.mp4", reason: "out of date" }] }), ["features: film: lamp.mp4"]);
    assert.deepEqual(issues(after, { kept: [{ old: "film: lamp.mp4", reason: "out of date", approved: "issue comment" }] }), []);
  });

  it("reports a ledger line that nothing needs", () => {
    assert.deepEqual(issues(same, { kept: [{ old: "control: Pauze", now: "control: Pause" }] }), ["ledger: control: Pauze"]);
  });

  it("keeps an old address when its place exists, linked or not", () => {
    const after = { ...same, features: OLD.features.filter((f) => f.kind !== "address") };
    assert.deepEqual(issues(after), ["features: address: /#news"]);
    assert.deepEqual(issues({ ...after, places: ["/#news"] }), []);
  });

  it("reads what only a press shows", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "upgrade-"));
    writeFileSync(join(dir, "index.html"), `<!doctype html><title>A</title><h1 id="top">Lamps</h1><button onclick="document.querySelector('p').textContent='We sold 731 of them.'">More</button><p></p><a href="https://example.test/b">b</a><img alt="A red lamp" width="200"><img alt="" width="200">`);
    let r;
    try { r = await read(dir, ["/"]); } catch (e) { if (/Playwright is not installed|Executable doesn't exist/.test(e.message)) return t.skip("no browser here"); throw e; }
    assert.ok(r.text.includes("731"));
    assert.ok(r.places.includes("/#top"));
    assert.deepEqual(r.repeats, [], "a picture that has not loaded is not shown twice");
    assert.deepEqual(r.features.filter((f) => f.kind !== "head"), [{ kind: "link", value: "https://example.test/b" }, { kind: "control", value: "More" }, { kind: "picture", value: "A red lamp" }]);
  });
});
