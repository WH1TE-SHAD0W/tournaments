import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileOf, findPlaywright } from "./built-site.mjs";
import { check, group, lost, parseArgs, standsStill } from "./check-craft.mjs";

// CI has no browser; a machine that designs pages does.
const browser = { skip: findPlaywright() ? false : "Playwright is not on this machine" };
const page = (css, body) => {
  const dir = mkdtempSync(join(tmpdir(), "craft-"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><title>t</title><style>body{margin:0;font:16px/24px sans-serif}${css}</style>${body}`);
  return dir;
};
const kinds = async (dir, more = {}) => (await check({ dir, sizes: ["320x640"], ...more })).map((f) => `${f.kind}: ${f.what} ${f.more}`.trim());
const long = `<p>Words to read on this page.</p>${"<p>Some more words to read here.</p>".repeat(30)}<p>The last words of the page.</p>`;

test("options: states start with the page as it opens, and a wrong size is refused", () => {
  const o = parseArgs(["--path", "/a/", "--do", "#x > wait:200", "--sizes", "390x844"]);
  assert.deepEqual([o.paths, o.states, o.sizes], [["/a/"], ["", "#x > wait:200"], ["390x844"]]);
  assert.throws(() => parseArgs(["--sizes", "390"]), /390x844/);
  assert.throws(() => parseArgs(["--colour"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--path"]), /needs a value/);
});

test("group: one fault over many steps is one line, and a short empty stretch is none", () => {
  const f = { path: "/", size: "320x640", height: 640, state: "", more: "" };
  const r = group([{ ...f, kind: "cut off", what: "Name", at: 0 }, { ...f, kind: "cut off", what: "Name", at: 100 }, { ...f, kind: "empty screen", what: "at 5 px", at: 5 }]);
  assert.deepEqual(r.map((g) => [g.kind, g.from, g.to, g.times]), [["cut off", 0, 100, 2]]);
});

test("fileOf: an app's own route gets the start page, a missing file and a way out of the folder get nothing", () => {
  const dir = page("", "x");
  assert.equal(fileOf(dir, "/listen/AB12?demo=lost"), join(dir, "index.html"));
  assert.equal(fileOf(dir, "/missing.js"), null);
  assert.equal(fileOf(dir, "/../../etc/hosts"), null);
});

test("a small drawing over part of a label is found, although most of the label is free", browser, async () => {
  const dir = page(".s{position:sticky;top:0;height:640px}.l{position:absolute;left:10px;top:60px;background:#fff}svg{position:absolute;left:15px;top:20px;pointer-events:none}",
    '<div style="height:1200px"><div class="s"><span class="l">Morning train, number 9409</span><svg width="70" height="80"><circle class="clock" cx="35" cy="40" r="34" fill="#fff"/></svg></div></div>');
  assert.deepEqual(await kinds(dir), ["covered: Morning train, number 9409 by circle.clock"]);
});

test("what only passes by is no fault: text under a bar that stays, a label that takes another's place", browser, async () => {
  const bar = page(".b{position:sticky;top:0;height:50px;background:#eee}", `<div class="b"></div>${long}`);
  assert.deepEqual(await kinds(bar), []);
  const swap = page("span{position:absolute;left:10px;top:10px;padding:4px;background:#fff}div{padding-top:50px}", `<span>Drawing</span><span>Photo from there</span><div>${long}</div>`);
  assert.deepEqual(await kinds(swap), []);
});

test("a bar that stays over the last words is a fault: nobody can scroll them clear", browser, async () => {
  const dir = page(".b{position:fixed;bottom:0;left:0;right:0;height:28px;background:#eee}p{margin:0}", `${long}<div class="b"></div>`);
  assert.deepEqual(await kinds(dir), ["covered: The last words of the page. by DIV.b"]);
});

test("a state is reached by clicks: a message over the title is found only after it", browser, async () => {
  const dir = page("#m{position:absolute;top:0;left:0;display:none}#m.on{display:block}h1{margin:0;font-size:20px}", `<h1>Opening keynote</h1><button onclick="m.className='on'">Copy</button><div id="m">Could not copy this</div>${long}`);
  const r = await check({ dir, sizes: ["320x640"], states: ["", "text=Copy > wait:50"] });
  assert.deepEqual(r.map((f) => [f.state, f.kind]), [["text=Copy > wait:50", "text on text"]]);
  await assert.rejects(check({ dir, sizes: ["320x640"], states: ["#nowhere"] }), /can't be clicked/);
});

test("cut-off text and text over the edge are found; data-craft=ok is left alone", browser, async () => {
  const css = ".c{width:60px;overflow:hidden;white-space:nowrap}.e{position:absolute;left:250px;top:200px;white-space:nowrap}";
  const body = (ok) => `<p class="c" ${ok}>A name that is too long</p><span class="e" ${ok}>Over the edge of it</span>${long}`;
  assert.deepEqual((await kinds(page(css, body("")))).map((k) => k.split(":")[0]).sort(), ["cut off", "over the edge"]);
  assert.deepEqual(await kinds(page(css, body('data-craft="ok"'))), []);
});

test("behind an open dialog nothing counts, inside it everything does; the first visible match is clicked", browser, async () => {
  const dir = page("dialog{width:200px;height:120px}", `<h1>The page behind it</h1><button hidden class="open">Hidden</button><button class="open" onclick="d.showModal()">Open</button><dialog id="d"><p style="position:absolute;top:10px">One text</p><p style="position:absolute;top:12px">Other text</p></dialog>${long}`);
  const r = await check({ dir, sizes: ["320x640"], states: ["", ".open"] });
  assert.deepEqual(r.map((f) => [f.state, f.kind, f.what]), [[".open", "text on text", "One text"]]);
});

test("large type in close lines is no fault as long as the letters don't touch", browser, async () => {
  const dir = (gap) => page(`h1,h2{margin:0;font:700 80px/1 sans-serif}h2{margin-top:${gap}px}`, `<h1>ONE</h1><h2>TWO</h2>${long}`);
  assert.deepEqual(await kinds(dir(-8)), []);
  assert.deepEqual(await kinds(dir(-50)), ['text on text: ONE with "TWO"']);
});

test("a target outside the screen is found, also when it comes only after a step; a next slide and a skip link are not", browser, async () => {
  const css = ".t{position:fixed;top:300px;width:120px;height:60px}.row{display:flex;overflow:hidden;width:320px}.row div{flex:0 0 300px}.skip{position:absolute;top:-80px}";
  const dir = page(css, `<a class="skip" href="#x">Skip to the end</a><button class="t" id="b" style="left:20px" onclick="this.style.left='330px';this.textContent='Press again'">Press</button><div class="row"><div><button>First slide</button></div><div><button>Second slide</button></div></div>${long}`);
  assert.deepEqual((await kinds(dir)).filter((k) => /reach/.test(k)), []);
  const r = await check({ dir, sizes: ["320x640"], states: ["#b > wait:50 > #b"] });
  assert.deepEqual([...new Set(r.map((f) => `${f.kind}: ${f.what}`).filter((k) => /reach/.test(k)))], ["out of reach: Press again"]);
  await assert.rejects(check({ dir, sizes: ["320x640"], states: ["#nobody"] }), /can't be clicked/);
});

test("a stretch is still only while the stage is there and the picture is that of its beginning, also when it drifts", () => {
  const cell = (r) => [{ r, g: 0, b: 0, detail: 0 }], step = (at, r, staged = true) => ({ at, staged, cells: cell(r) });
  assert.deepEqual(standsStill([step(0, 0), step(100, 0), step(200, 0), step(300, 90), step(400, 90)], 200), [{ from: 0, to: 200 }]);
  assert.deepEqual(standsStill([step(0, 0), step(100, 20), step(200, 40), step(300, 60)], 200), []);
  assert.deepEqual(standsStill([step(0, 0, false), step(100, 0, false), step(200, 0, false)], 200), []);
});

// A stage that stays for 4000 px and changes at the places in `at`; everything else is as it was.
const stage = (at) => page(".way{height:4640px}.s{position:sticky;top:0;height:640px;background:repeating-linear-gradient(45deg,#fff 0 20px,#246 20px 40px)}.s p{margin:0;background:#fff;font-size:30px;line-height:1.2}", `<div class="way"><div class="s" id="s"><p id="t">The first scene of all</p></div></div>${long}<script>const at=${JSON.stringify(at)};addEventListener("scroll",()=>{const n=at.filter((y)=>scrollY>=y).length;s.style.filter="hue-rotate("+n*60+"deg)"})</script>`);
test("a stage that stands still for more than a screen of scrolling is found, with where; one that goes on changing is not", browser, async () => {
  const [f, ...rest] = (await check({ dir: stage([300, 700, 1100, 2500, 2900, 3300, 3700]), sizes: ["320x640"] })).filter((x) => x.kind === "stands still");
  assert.equal(rest.length, 0);
  assert.ok(f.from >= 1100 && f.from <= 1180 && parseInt(f.what) > 1250 && parseInt(f.what) <= 1400, `${f.from}, ${f.what}`);
  assert.deepEqual((await kinds(stage([300, 700, 1100, 1500, 1900, 2300, 2700, 3100, 3500, 3900]))).filter((k) => /still/.test(k)), []);
});

test("what was typed comes along to the page that a link promises it to", browser, async () => {
  assert.equal(lost({ label: "email", type: "email" }, [{ label: "your address", type: "email", value: "" }]), true);
  assert.equal(lost({ label: "email", type: "email" }, [{ label: "code", type: "text", value: "" }]), false); // it asks for something else
  const form = (keeps, says) => page("", `<main id="m"><label>Email <input type="email" id="e"></label><button onclick="go()">${says}</button></main><script>const go=()=>{const v=e.value;m.innerHTML='<h1>Log in</h1><label>Email <input type="email" id="e"></label>';e.value=${keeps ? "v" : "''"}}</script>`);
  const found = async (dir, state) => (await check({ dir, sizes: ["320x640"], states: [state] })).map((f) => `${f.kind}: ${f.what}`);
  assert.deepEqual(await found(form(false, "Log in with this email"), "type:#e=ada@example.org"), ["typed in vain: log in with this email"]);
  assert.deepEqual(await found(form(true, "Log in with this email"), "type:#e=ada@example.org"), []);
  // Nothing is promised, or the opposite.
  for (const says of ["Log in", "Don't use this email", "Use another email"]) assert.deepEqual(await found(form(false, says), "type:#e=ada@example.org"), [], says);
});

test("a state that isn't there on one of several pages is skipped there and named; on none, or on the only one, it is an error", browser, async () => {
  const dir = page("", `<h1>The start page</h1><a href="/b/">On</a>${long}`);
  mkdirSync(join(dir, "b"));
  writeFileSync(join(dir, "b/index.html"), "<!doctype html><title>b</title><h1>The second page</h1><button id='x'>Press this</button>");
  const r = await check({ dir, paths: ["/", "/b/"], sizes: ["320x640"], states: ["#x"] });
  assert.deepEqual(r.map((f) => [f.kind, f.advice, f.state, f.more]), [["skipped", true, "#x", "/ 320x640"]]);
  await assert.rejects(check({ dir, paths: ["/", "/b/"], sizes: ["320x640"], states: ["#nobody"] }), /on any of \/, \/b\//);
});

test("a scene in 3D isn't drawn where only texts and boxes are read, and its picture is still taken for a fault", { skip: findPlaywright() ? false : "Playwright is not on this machine" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "scene-")), out = mkdtempSync(join(tmpdir(), "scene-out-"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><title>t</title><canvas id="c" width="80" height="80"></canvas><button onclick="document.body.dataset.on=1">Go</button><p style="position:absolute;top:200px;left:20px">One line of text stands here</p><p style="position:absolute;top:204px;left:24px">Another line of text on it</p>
    <script>const g = c.getContext("webgl"); if (g) addEventListener("scroll", () => g.drawArrays(g.POINTS, 0, 1));</script>`);
  const found = await check({ dir, sizes: ["320x640"], states: ["button"], out });
  assert.ok(found.length > 0 && found.every((f) => f.size === "320x640"));
  assert.ok(readdirSync(out).some((f) => f.endsWith(".png")));
});
