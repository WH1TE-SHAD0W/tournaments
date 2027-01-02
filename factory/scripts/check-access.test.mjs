import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findPlaywright } from "./built-site.mjs";
import { check, findAxe, judgeWalk, once, parseArgs, spoken } from "./check-access.mjs";

const browser = { skip: !findPlaywright() ? "Playwright is not on this machine" : !findAxe() ? "axe-core is not on this machine" : false };
const page = (html) => {
  const dir = mkdtempSync(join(tmpdir(), "access-"));
  writeFileSync(join(dir, "index.html"), html);
  return dir;
};

test("options", () => {
  assert.deepEqual(parseArgs(["--do", "#a", "--only", "keys,reader"]).states, ["", "#a"]);
  assert.throws(() => parseArgs(["--only", "ears"]), /axe, keys, zoom, reader/);
});

test("one fault is one line with everywhere it was found; advice is one line per rule", () => {
  const f = (kind, what, when) => ({ kind, rule: "r", what, when });
  assert.deepEqual(once([f("fault", "a", "390"), f("fault", "a", "1280"), f("fault", "b", "390")]).map((x) => [x.what, x.when]), [["a", ["390", "1280"]], ["b", ["390"]]]);
  assert.deepEqual(once([f("advice", "a", "390"), f("advice", "b", "390")]).map((x) => x.what), ["a and 1 more"]);
});

test("a walk with Tab: what it misses, where it is held, what isn't seen, and what is reached another way", () => {
  const c = (n, more = {}) => ({ n, name: `c${n}`, native: true, tag: "BUTTON", tabindex: null, inGroup: false, out: false, hidden: false, ...more });
  const s = (n, more = {}) => ({ n: String(n), key: String(n), same: String(n), name: `c${n}`, free: 9, visible: true, top: n * 10, left: 0, right: 100, ...more });
  const rules = (x) => judgeWalk({ back: [], ended: true, ...x }).map((f) => `${f.rule}: ${f.what}`);
  assert.deepEqual(rules({ all: [c(1), c(2, { inGroup: true })], stops: [s(1)] }), []); // the arrows get to the next one of a group
  assert.deepEqual(rules({ all: [c(1), c(2, { native: false }), c(3, { out: true, tabindex: "-1" })], stops: [s(1)] }), ["only a mouse can use it: c2", "the keyboard is kept away from it: c3"]);
  assert.deepEqual(rules({ all: [c(1), c(2)], stops: [s(1)], ended: false }), ["the focus is trapped: c1"]);
  assert.deepEqual(rules({ all: [c(1)], stops: [s(1, { free: 0 })] }), ["the focus is covered or off the screen: c1"]);
  assert.deepEqual(rules({ all: [c(1), c(2)], stops: [s(1, { top: 900 }), s(2, { top: 10 })] }), ["the order jumps back up: c2"]);
  assert.deepEqual(rules({ all: [c(1), c(2)], stops: [s(1, { top: 900 }), s(2, { top: 10, left: 500, right: 600 })] }), []); // the next column
  assert.deepEqual(rules({ all: [c(1), c(2)], stops: [s(1), s(2)], back: [s(2)] }), ["Shift+Tab doesn't come back to it: c1"]);
  // The page has put new elements in the place of old ones, or taken one away: known by its place, and no fault. What still stands there is one.
  const at = (n, was) => ({ ...c(n), same: `B${n}`, was }), stop = (n, same) => s(n, { n: null, same });
  assert.deepEqual(rules({ all: [at(1), at(2)], stops: [stop(1, "B1")], left: [at(1, null)] }), []);
  assert.deepEqual(rules({ all: [at(1), at(2)], stops: [stop(1, "B1")], left: [at(1, null), at(2, 2)] }), ["Tab never gets there: c2"]);
});

test("what a screen reader is given: names, roles and states in order, and what has no name", () => {
  const n = (nodeId, role, name, childIds = [], properties = [], more = {}) => ({ nodeId, role: { value: role }, name: { value: name }, childIds, properties, ...more });
  const p = (name, value) => ({ name, value: { value } });
  assert.deepEqual(spoken([n("1", "RootWebArea", "t", ["2", "3", "5", "6"]), n("2", "heading", "Hello", ["4"], [p("level", 1)]), n("3", "button", "", [], [p("expanded", false)]), n("4", "StaticText", "Hello"), n("5", "StaticText", "Words"), n("6", "generic", "x", [], [], { ignored: true })]), ["[heading, level 1] Hello", "[button, closed] WITHOUT A NAME", "Words"]);
  assert.deepEqual(spoken([n("1", "region", "46 people were hurt (all)", ["2", "3", "4"]), n("2", "StaticText", "46 people were hurt (all)"), n("3", "StaticText", "4"), n("4", "StaticText", "badly")]), ["[region] 46 people were hurt (all)", "4", "badly"], "a number inside another number isn't said yet");
});

test("a page with known faults: each is found, by the look that is for it", browser, async () => {
  const dir = page(`<!doctype html><html><title>t</title><style>
body{margin:0;font:18px/1.3 sans-serif}.grey{color:#bbb}.quiet:focus{outline:none}.bar{position:fixed;bottom:0;left:0;right:0;height:90px;background:#036}.fake{cursor:pointer;padding:12px}.box{margin:0;height:24px;width:230px;overflow:hidden}canvas{display:block;width:100%;height:420px}[role=dialog]{position:fixed;top:40px;left:20px;background:#fff}</style>
<h1>A page with known faults</h1><p class="grey">Grey words on white</p><button class="quiet">Nobody sees me focused</button><div class="fake" onclick="this.textContent='pressed'">Only for a mouse</div>
<button onpointerdown="this.textContent='used'">Hears the finger, not the key</button><button onclick="d.hidden=false">Open the note</button><div role="dialog" aria-label="Note" id="d" hidden><button onclick="d.hidden=true">Close the note</button></div>
<canvas></canvas><p class="box">Exactly this much fits in it</p><p style="height:900px">Text</p><a href="#y" style="display:block">Under the bar</a><div class="bar"></div></html>`);
  const r = await check({ dir, sizes: ["390x844"] }), has = (rule, what) => assert.ok(r.faults.some((f) => f.rule === rule && f.what.includes(what)), `${rule}: ${what} is missing in ${JSON.stringify(r.faults.map((f) => [f.rule, f.what]))}`);
  has("color-contrast", ".grey");
  has("html-has-lang", "html");
  has("only a mouse can use it", "Only for a mouse");
  has("the focus can't be seen", "Nobody sees me");
  has("the focus is covered or off the screen", "Under the bar");
  has("a click works, Enter and Space don't", "Hears the finger");
  has("Escape doesn't close it", "Open the note");
  has("a large picture has no text", "canvas");
  has("lost with wide text spacing", "Exactly this much");
  assert.equal(r.faults.length, 9, JSON.stringify(r.faults.map((f) => [f.rule, f.what])));
  assert.ok(r.percent < 100 && r.advice.length > 0);
});

test("a page without faults has none, and its text for a screen reader is complete, with what is announced after a click", browser, async () => {
  const dir = page(`<!doctype html><html lang="en"><title>A good page</title><meta name="viewport" content="width=device-width"><style>body{margin:16px;font:18px/1.5 sans-serif}button,a{display:inline-block;padding:12px;margin:4px}canvas{display:block;width:100%;height:420px;background:#369}</style>
<main><h1>A good page</h1><button id="c" onclick="n.textContent=++i+' counted'">Count</button><p id="n" role="status">0 counted</p><button onclick="d.showModal()">Open the note</button><dialog id="d" aria-label="Note"><p>A note.</p><button onclick="d.close()">Close</button></dialog>
<canvas role="img" aria-label="A blue field"></canvas><p style="height:900px">More words.</p><a href="#top">Back to the start</a></main><script>let i=0</script></html>`), out = mkdtempSync(join(tmpdir(), "reader-"));
  const r = await check({ dir, sizes: ["390x844"], states: ["", "#c"], out });
  assert.deepEqual([r.faults, r.percent], [[], 100]);
  const [start, after] = r.written.map((f) => readFileSync(f, "utf8"));
  assert.match(start, /\[heading, level 1\] A good page\n\[button\] Count[\s\S]*\[image\] A blue field[\s\S]*\[link\] Back to the start/);
  assert.match(start, /Announced by itself, in this order:\nnothing/);
  assert.match(after, /in this order:\n1 counted/);
});

test("an open dialog: what has the focus when it opens was reached, and what can't be reached in it is still found", browser, async () => {
  const dialog = (more) => page(`<!doctype html><html lang="en"><title>End</title><style>body{font:18px/1.4 sans-serif}button{min-height:44px;font:inherit}</style><main><h1>End it</h1><button id="ask" onclick="d.showModal()">End the talk</button><a href="#ask">Behind the dialog</a></main>
<dialog id="d" aria-label="End it?"><form method="dialog"><button>Keep it running</button><button>End it now</button>${more}</form></dialog></html>`);
  const faults = async (more) => (await check({ dir: dialog(more), sizes: ["390x844"], states: ["#ask"], only: ["keys"] })).faults.map((f) => `${f.rule}: ${f.what}`);
  assert.deepEqual(await faults(""), []);
  assert.deepEqual(await faults('<button tabindex="-1">Only with a mouse</button>'), ["the keyboard is kept away from it: Only with a mouse"]);
});

test("a page with a running clock on its buttons and links has no fault of order or reach, and a state that one address lacks is skipped and named", browser, async () => {
  const dir = page(`<!doctype html><html lang="en"><title>Clock</title><style>body{font:18px/1.4 sans-serif}button,a{display:block;min-height:44px}</style><main><h1>Now</h1><a id="l" href="#now">0</a><button id="b">0</button><button id="g">Goes soon</button><button>The last one</button></main><script>let i=0;setInterval(()=>{i++;l.textContent="Second "+"abcdefghij"[i%10].repeat(5);b.textContent="Game "+"klmnopqrst"[i%10].repeat(5);if(i===10)g.remove()},300)</script></html>`);
  mkdirSync(join(dir, "b"));
  writeFileSync(join(dir, "b/index.html"), '<!doctype html><html lang="en"><title>B</title><main><h1>B</h1><button id="x">Press this</button></main></html>');
  const r = await check({ dir, paths: ["/", "/b/"], sizes: ["390x844"], states: ["", "#x"], only: ["keys"] });
  assert.deepEqual(r.faults.map((f) => `${f.rule}: ${f.what}`), []);
  assert.deepEqual(r.skipped, [{ state: "#x", step: "#x", where: ["/ 390x844"] }]);
});

test("a target half under a bar that stays isn't small: it is measured where it is free", browser, async () => {
  const at = (width) => page(`<!doctype html><html lang="en"><title>Targets</title><main><h1>Targets</h1><div style="position:fixed;inset:0 0 auto;height:60px;background:#fff;z-index:2"></div><p style="margin-top:${width}px"><button style="width:60px;height:48px">One</button><button style="width:60px;height:48px">Two</button></p><div style="height:2000px"></div></main></html>`);
  const found = await check({ dir: at(0), only: ["axe"], sizes: ["390x844"] });
  assert.deepEqual(found.faults?.filter?.((f) => f.rule === "target-size") ?? found.filter((f) => f.rule === "target-size"), []);
});
