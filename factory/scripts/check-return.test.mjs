import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { differs, findPlaywright } from "./built-site.mjs";
import { changesByItself, check, gone, judgePress, parseArgs, vanished } from "./check-return.mjs";

const browser = { skip: findPlaywright() ? false : "Playwright is not on this machine" };
const page = (script) => {
  const dir = mkdtempSync(join(tmpdir(), "return-"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><title>t</title><style>p{height:300px;margin:0}.in{opacity:0}</style>${Array.from({ length: 12 }, (_, i) => `<p class="in">Paragraph with the letter ${"abcdefghijkl"[i].repeat(3)}</p>`).join("")}<script>const show=()=>document.querySelectorAll(".in").forEach((p)=>{if(p.getBoundingClientRect().top<innerHeight)p.style.opacity=1});${script}</script>`);
  return dir;
};

test("missing texts are found, and a clock that moved on is none", () => {
  const t = (text, kind = "P") => ({ text, kind });
  assert.deepEqual(gone([t("It is 7:19 now"), t("The end")], [t("It is 7:20 now")]), ["The end"]);
  // On a page that lives, another name in the same kind of place has taken over; a kind that is gone is gone.
  assert.deepEqual(gone([t("Ada and Bob", "LI"), t("The end", "H2")], [t("Cid and Dee", "LI")], true), ["The end"]);
});

test("a page that changes by itself: twice is a clock, once is an opening", () => {
  const r = (...texts) => texts.map((text) => ({ text, kind: "P" }));
  assert.equal(changesByItself([r("It is 7:19:01"), r("It is 7:19:03"), r("It is 7:19:04")]), true);
  assert.equal(changesByItself([r("Loading it"), r("Ready now"), r("Ready now")]), false);
});

test("a press: what goes away from under the finger, and a way that is too fast to watch", () => {
  const p = { before: [10, 200, 110, 240], after: [10, 60, 110, 100], from: 500, to: 500, ms: 0, stage: true, there: true, alone: false, open: false, elsewhere: false };
  const kind = (more, ...rest) => { const f = judgePress({ ...p, ...more }, 800, ...rest); return f && `${f.advice ? "advice " : ""}${f.kind}`; };
  assert.equal(kind({}), "moved");
  assert.equal(kind({ alone: true }), "advice moved"); // a piece that is put somewhere
  for (const more of [{ after: [10, 210, 150, 260] }, { there: false }, { open: true }, { elsewhere: true }, { to: 700, ms: 1600 }]) assert.equal(kind(more), null, JSON.stringify(more));
  assert.equal(kind({ to: 2500, ms: 700 }), "advice too fast");
  assert.equal(kind({ to: 2500, ms: 2400 }), null);
  assert.equal(kind({ to: 2500, ms: 700, stage: false }), null); // nothing is told on the way
  assert.equal(kind({ to: 2500, ms: 700 }, true), null); // one of a list of places
  assert.equal(kind({ to: 9500, ms: 700 }), null); // it leaves the story
});

test("options", () => {
  assert.deepEqual(parseArgs(["--at", "800,2100"]).at, [800, 2100]);
  assert.throws(() => parseArgs(["--at", "top"]), /places in px/);
  assert.throws(() => parseArgs(["--sizes", "390"]), /390x844/);
  assert.deepEqual(parseArgs(["--only", "start,jumps"]).only, ["start", "jumps"]);
  assert.throws(() => parseArgs(["--only", "end"]), /places, jumps, start, press, phone/);
});

test("a page that breaks when it is loaded again is blank after a reload, and its error is reported", browser, async () => {
  const dir = page("if(performance.getEntriesByType('navigation')[0].type==='reload')setTimeout(()=>{throw new Error('lost the place')},50);else{show();addEventListener('scroll',show);requestAnimationFrame(show)}");
  const r = await check({ dir, sizes: ["390x844"], at: [1500], only: ["places"] });
  assert.deepEqual(r.map((f) => [f.kind, f.way]), [["blank", "reload"], ["error", "after a reload there, 1500 px"]]);
});

test("a page that looks where it is when it starts is whole", browser, async () => {
  assert.deepEqual(await check({ dir: page("show();addEventListener('scroll',show);requestAnimationFrame(show)"), sizes: ["390x844"], at: [1500], only: ["places"] }), []);
});

const cell = (detail, r = 100) => ({ r, g: 100, b: 100, detail });
const film = (...frames) => frames.map(([t, ...d]) => ({ t, cells: d.map((x) => (typeof x === "number" ? cell(x) : x)) }));
test("a picture that vanishes and comes back is found; one that passes in front, a change of scene and a single frame are not", () => {
  assert.deepEqual(vanished(film([0, 0, 0], [500, 20, 20], [800, 0, 20], [1100, 20, 20])), { at: 800, ms: 300, share: 50 });
  assert.equal(vanished(film([0, 20, 20], [500, 40, 20], [800, 20, 20])), null); // something with detail of its own passes
  assert.equal(vanished(film([0, 20, 20], [500, 0, 0], [800, cell(20, 220), cell(20, 220)])), null); // another picture comes
  assert.equal(vanished(film([0, 20, 20], [500, 0, 0], [520, 20, 20])), null);
  assert.equal(vanished([]), null);
});

test("how much of two pictures differs", () => {
  assert.equal(differs([cell(20), cell(20)], [cell(20), cell(20, 200)]), 50);
});

// A stage that stays and shows the scene of the place; `follows` says whether it also hears of the page's own jump.
const stage = (follows) => {
  const dir = mkdtempSync(join(tmpdir(), "return-"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><title>t</title><style>body{margin:0;height:6000px}.s{position:fixed;inset:0;font:40px sans-serif;background:repeating-linear-gradient(45deg,#fff 0 20px,#246 20px 40px)}.s.b{background:repeating-linear-gradient(0deg,#fc0 0 30px,#a00 30px 60px)}button{position:fixed;bottom:0;left:0}</style>
<div class="s" id="s"><p id="t">The first scene</p></div><button onclick="${follows ? "" : "quiet=true;"}window.scrollTo(0,4000)">To the second scene</button>
<script>let quiet=false;const draw=()=>{const b=scrollY>2000;s.className=b?"s b":"s";t.textContent=b?"The second scene":"The first scene"};addEventListener("scroll",()=>{if(quiet){quiet=false;return}draw()});draw()</script>`);
  return dir;
};
test("a jump that leaves the old picture standing is found, and one that is followed is not", browser, async () => {
  const [f, ...rest] = await check({ dir: stage(false), sizes: ["390x844"], only: ["jumps"] });
  assert.deepEqual([f.kind, f.what, f.at, f.missing, rest.length], ["jump", "To the second scene", 4000, 1, 0]);
  assert.ok(f.differs > 50);
  assert.deepEqual(await check({ dir: stage(true), sizes: ["390x844"], only: ["jumps"] }), []);
});

test("the right words under the picture of another place, after a reload", browser, async () => {
  const dir = mkdtempSync(join(tmpdir(), "return-"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><title>t</title><style>body{margin:0;height:6000px}.s{position:fixed;inset:0;font:40px sans-serif;background:repeating-linear-gradient(45deg,#fff 0 20px,#246 20px 40px)}.s.b{background:repeating-linear-gradient(0deg,#fc0 0 30px,#a00 30px 60px)}</style>
<div class="s" id="s"><p id="t"></p></div><script>const say=()=>{t.textContent=scrollY>2000?"The second scene":"The first scene"};addEventListener("scroll",()=>{say();if(performance.getEntriesByType("navigation")[0].type!=="reload")s.className=scrollY>2000?"s b":"s"});say()</script>`);
  assert.deepEqual((await check({ dir, sizes: ["390x844"], at: [4000], only: ["places"] })).map((f) => [f.kind, f.way]), [["picture", "reload"]]);
});

test("a picture that vanishes in the first seconds is found on a real page", browser, async () => {
  const page = (script) => {
    const dir = mkdtempSync(join(tmpdir(), "return-"));
    writeFileSync(join(dir, "index.html"), `<!doctype html><title>t</title><style>body{margin:0}div{height:600px;background:repeating-linear-gradient(45deg,#fff 0 20px,#246 20px 40px)}</style><div id="d"></div><script>${script}</script>`);
    return dir;
  };
  const [f] = await check({ dir: page("setTimeout(()=>{d.style.visibility='hidden'},900);setTimeout(()=>{d.style.visibility=''},1400)"), sizes: ["390x844"], only: ["start"] });
  assert.equal(f.kind, "flicker");
  assert.ok(f.ms > 200, `${f.ms} ms`);
  assert.deepEqual(await check({ dir: page(""), sizes: ["390x844"], only: ["start"] }), []);
});

test("buttons that jump up when one is pressed are found; one that opens something below it is not", browser, async () => {
  const dir = (way) => { const d = mkdtempSync(join(tmpdir(), "return-")); writeFileSync(join(d, "index.html"), `<!doctype html><title>t</title><style>body{margin:0;font:18px sans-serif}button{height:44px}#a{height:200px}</style><div id="a">A picture stands here</div><div><button onclick="${way}">Take it away</button><button>Leave it be</button></div><p id="b" hidden>What comes after it</p>`); return d; };
  const found = async (way) => (await check({ dir: dir(way), sizes: ["390x844"], only: ["press"] })).map((f) => [f.kind, f.what, f.from[1] - f.to[1]]);
  assert.deepEqual(await found("a.style.height='20px'"), [["moved", "Take it away", 180]]);
  assert.deepEqual(await found("b.hidden=false"), []);
});

test("a Next that rushes through a stage is advice, and one that takes its time is nothing", browser, async () => {
  const dir = (ms) => { const d = mkdtempSync(join(tmpdir(), "return-")); writeFileSync(join(d, "index.html"), `<!doctype html><title>t</title><style>body{margin:0;height:6000px}.s{position:fixed;inset:0;font:30px sans-serif}button{position:fixed;top:300px;left:20px}</style><div class="s" id="s">A stage that stays</div><button onclick="const t=performance.now(),go=()=>{const k=Math.min(1,(performance.now()-t)/${ms});window.scrollTo(0,2000*k);if(k<1)requestAnimationFrame(go)};go()">Next</button><script>addEventListener("scroll",()=>{s.style.background=scrollY>1000?"#fc0":"#fff"})</script>`); return d; };
  assert.deepEqual((await check({ dir: dir(600), sizes: ["390x844"], only: ["press"] })).map((f) => [f.kind, f.advice, f.by]), [["too fast", true, 2000]]);
  assert.deepEqual(await check({ dir: dir(2600), sizes: ["390x844"], only: ["press"] }), []);
});

test("a running clock and a list that changes its names are not missing after a reload; a page that comes back empty is", browser, async () => {
  const dir = (breaks) => { const d = mkdtempSync(join(tmpdir(), "return-")); writeFileSync(join(d, "index.html"), `<!doctype html><title>t</title><style>body{margin:0;height:3000px}</style><main id="m"><p id="c"></p><ul><li id="n"></li></ul></main>
<script>const names=["Ada plays Bob","Cid plays Dee","Eva plays Fay","Gil plays Hal"],draw=()=>{const s=Math.floor(Date.now()/1000);c.textContent="The clock says "+s;n.textContent=names[s%4]};addEventListener("scroll",()=>{m.style.marginTop=scrollY+"px"});draw();setInterval(draw,200);${breaks ? "if(performance.getEntriesByType('navigation')[0].type==='reload')m.remove()" : ""}</script>`); return d; };
  const found = async (b) => (await check({ dir: dir(b), sizes: ["390x844"], at: [900], only: ["places"] })).filter((f) => f.kind !== "error").map((f) => [f.kind, f.way, Boolean(f.advice)]);
  assert.deepEqual(await found(false), []);
  assert.deepEqual(await found(true), [["blank", "reload", false]]);
});

test("a page that stays empty when the window changes its size while it loads is found with a phone's window; one that measures again is not", browser, async () => {
  const dir = (measures) => { const d = mkdtempSync(join(tmpdir(), "return-")); writeFileSync(join(d, "a.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100"/></svg>'); writeFileSync(join(d, "index.html"), `<!doctype html><title>t</title><meta name="viewport" content="width=device-width"><style>body{margin:0}#d{display:none;height:600px;background:repeating-linear-gradient(45deg,#fff 0 20px,#246 20px 40px)}</style><p>The words are always there</p><img src="a.svg" alt=""><div id="d"></div>
<script>let early=false;addEventListener("resize",()=>{early=true});addEventListener("load",()=>{if(!early||${measures})d.style.display="block"})</script>`); return d; };
  const slow = (await check({ dir: dir(false), sizes: ["390x844"], only: ["phone"] })).filter((f) => /slow/.test(f.way));
  assert.deepEqual(slow.map((f) => [f.kind, f.device, f.times, Boolean(f.advice)]), [["phone", "iPhone 13", 1, false], ["phone", "Pixel 7", 1, false]]);
  assert.deepEqual(await check({ dir: dir(true), sizes: ["390x844"], only: ["phone"] }), []);
});
