import qrcode from "qrcode-generator";
import { text as t, years, meta } from "./content.js";
import { reg, fills, switches, has, toggle, clear, list, robotCheck, send, fresh } from "./server.js";

const $ = (s) => document.getElementById(s), all = (s, e = document) => [...e.querySelectorAll(s)];
const app = $("app"), form = $("form"), L = reg.limits;
const LINK = `odkaz:${reg.tournament.id}`, DRAFT = `rozpisana:${reg.tournament.id}`, TROUBLE = `nepreslo:${reg.tournament.id}`, LOOKING = `odkaz-otvoreny:${reg.tournament.id}`;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const A = "cubic-bezier(.5,0,.12,1)", B = "cubic-bezier(.22,.8,.24,1)";
const store = (s, k, v) => { try { if (v === undefined) return s.getItem(k); v === null ? s.removeItem(k) : s.setItem(k, v); } catch { /* private window: the page works without */ } return null; };
const heard = (s) => { $("heard").textContent = ""; requestAnimationFrame(() => ($("heard").textContent = s)); };

let opened = false, until = 0, view = "form", busy = false, last = null, robot = { state: "loading", run: null }, timer = 0, oldNick = "";
const refused = new Map();
/** Capitals, accents and spaces make no difference between two nicknames. */
const alike = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, "");
const refusal = () => (isPublic() ? undefined : refused.get(alike($("nickname").value)));

/* ---------- values ---------- */
const radio = (n) => form.querySelector(`[name=${n}]:checked`)?.value;
const trim = (id) => $(id).value.trim();
const isPublic = () => radio("public") === "yes";
const ageOf = () => { const a = trim("age"); return /^\d+$/.test(a) && +a >= L.age[0] && +a <= L.age[1] ? +a : null; };
const needsParent = () => { const a = ageOf(); return a !== null && a < L.parentUnder; };
const len = (s) => [...s].length;

const rules = {
  name: () => { const n = len(trim("name")); return !n ? t.errors.nameEmpty : n > L.name[1] ? t.errors.nameLong(n) : ""; },
  nickname: () => { if (isPublic()) return ""; const n = len(trim("nickname")); return !n ? t.errors.nickEmpty : n < L.nickname[0] ? t.errors.nickShort : n > L.nickname[1] ? t.errors.nickLong(n) : ""; },
  age: () => { const a = trim("age"); return !a ? t.errors.ageEmpty : !/^-?\d+$/.test(a) ? t.errors.ageWhole : ageOf() === null ? t.errors.ageRange : ""; },
  sex: () => (radio("sex") ? "" : t.errors.sex),
  parent: () => (needsParent() && !$("parent").checked ? t.errors.parent : ""),
  phone: () => { const p = trim("phone"); return has("kontakty") && p && !(/^[\d\s+\-()]+$/.test(p) && /\d/.test(p) && p.length >= L.phone[0] && p.length <= L.phone[1]) ? t.errors.phone : ""; },
  email: () => { const e = trim("email"); return !has("kontakty") || !e ? "" : e.length > L.email ? t.errors.emailLong(e.length) : /^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(e) ? "" : t.errors.email; },
};
const DESCRIBED = { age: "age-hint", phone: "contact-hint", email: "contact-hint", sex: "age-hint" };
const control = (q) => (q === "sex" ? form.querySelector("[name=sex]:checked") ?? form.querySelector("[name=sex]") : $(q));
function mark(q, message) {
  const e = $(`${q}-err`), c = q === "sex" ? document.querySelector("[data-q=sex]") : $(q);
  if (e.textContent !== message) e.textContent = message;
  e.hidden = !message;
  message ? c.setAttribute("aria-invalid", "true") : c.removeAttribute("aria-invalid");
  const d = [DESCRIBED[q], message && e.id].filter(Boolean).join(" ");
  d ? c.setAttribute("aria-describedby", d) : c.removeAttribute("aria-describedby");
}

/* ---------- the table ---------- */
/** The largest size at which a name fits its place: in one line, narrower if need be, or in several when they can be clearly larger. */
function fit(e, most, high) {
  const wide = e.parentElement.clientWidth;
  let best = [0, 78, "nowrap"];
  for (const s of [78, 70, 62]) {
    e.style.cssText = `white-space:nowrap;font-stretch:${s}%;font-size:${most}px`;
    const size = Math.min(most, (most * wide) / e.scrollWidth) * 0.99;
    if (size > best[0] * 1.12) best = [size, s, "nowrap"];
  }
  if (best[0] < most * 0.6) for (let size = most; size > best[0] * 1.25 && size >= 15; size--) {
    e.style.cssText = `white-space:normal;font-stretch:66%;font-size:${size}px`;
    if (e.offsetHeight <= high && e.scrollWidth <= wide + 1) { best = [size, 66, "normal"]; break; }
  }
  e.style.cssText = `white-space:${best[2]};font-stretch:${best[1]}%;font-size:${Math.max(15, best[0])}px`;
  if (best[0] < 15) e.style.whiteSpace = "normal";
}
function say(id, value, none = "") {
  const e = $(id);
  e.textContent = value || none;
  e.classList.toggle("none", !value);
}
function table() {
  const nick = trim("nickname"), name = trim("name"), pub = isPublic() ? name : rules.nickname() || refusal() ? "" : nick, F = t.table;
  const set = (near, far) => { app.dataset.near = near; app.dataset.far = far; };
  $("sheet").hidden = true;
  const near = (l, n, s, none) => { $("near-l").textContent = l; say("near-n", n, none); $("near-s").textContent = s; };
  const far = (l, n, s) => { $("far-l").textContent = l; say("far-n", n); $("far-s").textContent = s; };
  const sheet = (w) => { near("", "", ""); far("", "", ""); $("sheet").textContent = w; $("sheet").hidden = false; };
  if (view === "form") {
    const sex = radio("sex"), age = ageOf();
    const facts = [age === null ? "vek" : years(age), sex ? t.form.sexes[sex] : "pohlavie"];
    if (has("kontakty")) { if (trim("phone")) facts.push("telefón"); if (trim("email")) facts.push("e-mail"); }
    near(F.everyone, pub, F.results, isPublic() ? F.name : F.nickname);
    far(F.organiser, name, name ? facts.join(", ") : `${F.name}, ${facts.join(", ")}`);
    set(pub ? "full" : "ring", "green");
  } else if (view === "confirmed") { near("", last.pub, F.confirmed); far(F.desk, "", ""); $("far-n").append(...F.missing.flatMap((w, i) => (i ? [document.createElement("br"), w] : [w]))); $("far-n").classList.remove("none"); set("full", "missing"); }
  else if (view === "pending" || view === "waitlist") { near("", last.pub, F[view]); far(F.desk, F.decides, ""); set("ring", "green"); }
  else if (view === "kept") { near("", "", ""); far("", "", ""); set("full", "green"); }
  else if (view === "closed") { sheet(F.closed); set("none", "dash"); }
  else if (view === "full") { sheet(F.full); set("green", "green"); }
  else if (view === "unknown") { sheet(F.unknown); set("none", "torn"); }
  const h = document.querySelector(".tt").clientHeight, big = innerWidth >= 900 ? 1.25 : 1;
  const lines = (side) => ["l", "s"].filter((k) => $(`${side}-${k}`).offsetHeight).reduce((n, k) => n + $(`${side}-${k}`).offsetHeight, 0);
  for (const [side, part, most] of [["near", 0.44, 54], ["far", 0.37, view === "form" ? 24 : 32]]) {
    const room = h * part - lines(side) - (view === "form" ? 8 : 4);
    if (side === "far" && view === "confirmed") { $("far-n").style.cssText = `white-space:nowrap;font-stretch:76%;font-size:${Math.min(36, room / 2.3)}px`; continue; }
    fit($(`${side}-n`), Math.max(15, Math.min(most * big, room / 1.12)), room);
  }
  // Last: a long name that hasn't found its size yet makes the whole page wider on a phone.
  const line = $("strip").querySelector("b");
  line.textContent = $("near-n").textContent; line.className = $("near-n").className;
  if (view === "form") fit(line, 24, 34);
}

/* ---------- movement ---------- */
const box = (e) => e.getBoundingClientRect();
let flying = null;
/** The public name goes over the net to the organiser, or comes back. */
function fly(word, from, to, toFar) {
  flying?.cancel();
  if (calm() || !word || !from.width || !to.width) return;
  const e = document.createElement("b"), ink = "#0d2019", [a, z] = toFar ? [ink, "#fff"] : ["#fff", ink], over = toFar ? 0.3 : 0.62;
  e.className = "nm fly"; e.setAttribute("aria-hidden", "true"); e.textContent = word;
  e.style.cssText = `left:${from.left}px;top:${from.top}px;font-size:${from.size}px;font-stretch:78%`;
  app.append(e);
  const s = to.size / from.size, x = to.left - from.left, y = to.top - from.top;
  flying = e.animate([
    { transform: "none" },
    { transform: `translate(${x / 2}px,${y / 2 - 26}px) scale(${(1 + s) / 2 + 0.15})`, offset: 0.5 },
    { transform: `translate(${x}px,${y}px) scale(${s})` },
  ], { duration: 620, easing: "cubic-bezier(.4,0,.3,1)" });
  // It changes its colour at the net, at once: a grey one could be read on neither half.
  e.animate([{ color: a }, { color: a, offset: over }, { color: z, offset: over }, { color: z }], { duration: 620 });
  // On the way back it leaves from the name that the organiser keeps: that one is seen again when the other is clear of it.
  if (!toFar) $("far-n").animate([{ visibility: "hidden" }, { visibility: "hidden" }], { duration: 270 });
  // One name, not two: where it lands stays empty until it is there.
  app.dataset.flying = toFar ? "far" : "near";
  const mine = flying;
  mine.onfinish = mine.oncancel = () => { e.remove(); if (flying === mine) { flying = null; delete app.dataset.flying; } };
}
const spot = (id) => { const e = $(id), b = box(e); return { left: b.left, top: b.top, width: b.width, size: parseFloat(getComputedStyle(e).fontSize) }; };

const ball = document.querySelector(".ball");
const NEAR = [92, 87, 1], FAR = [84, 25, 0.72];
let hop = null, alive = 0;
const place = ([x, y, s]) => { ball.style.left = `${x}%`; ball.style.top = `${y}%`; ball.style.transform = `scale(${s})`; };
function serve(from, to, ms = 620, delay = 0) {
  hop?.cancel();
  ball.hidden = false;
  place(to);
  if (calm()) return Promise.resolve();
  const mid = [(from[0] + to[0]) / 2 + 2, 14, 1];
  const k = ([x, y, s], offset, easing) => ({ left: `${x}%`, top: `${y}%`, transform: `scale(${s})`, offset, easing });
  hop = ball.animate([k(from, 0, "ease-out"), k(mid, 0.45, "ease-in"), k(to, 0.85, "ease-out"), k([to[0], to[1] - 4, to[2]], 0.93, "ease-in"), k(to, 1)], { duration: ms, delay, fill: "backwards" });
  return hop.finished.catch(() => {});
}
/** While the answer is on its way the ball stays in play on the organiser's side. */
async function rally() {
  const me = ++alive;
  await serve(NEAR, FAR);
  while (me === alive && !calm()) {
    hop = ball.animate([{ top: `${FAR[1]}%`, easing: "ease-out" }, { top: `${FAR[1] - 14}%`, easing: "ease-in" }, { top: `${FAR[1]}%` }], { duration: 460 });
    await hop.finished.catch(() => {});
  }
}
const stopBall = (hide = true) => { alive++; hop?.cancel(); ball.hidden = hide; };

/** The same table in its new place and size: it grows from where it just was, and uncovers the words above it. */
function grow(before) {
  const tt = document.querySelector(".tt"), now = box(tt);
  if (calm() || !before.width) return;
  const o = { duration: 620, easing: "cubic-bezier(.16,.9,.3,1)" }, sy = before.height / now.height, dy = before.top - now.top;
  const from = (x, y) => [{ transform: `scale(${x},${y})` }, { transform: "none" }];
  const svg = tt.querySelector("svg"), net = tt.querySelector(".net"), stage = tt.parentElement;
  net.style.transformOrigin = `50% ${-net.offsetTop}px`;
  svg.animate(from(before.width / now.width, sy), o).finished.finally(() => stage.classList.remove("growing"));
  net.animate(from(before.width / now.width, sy), o);
  for (const e of all(".on")) e.animate([{ transform: `translateY(${e.offsetTop * (sy - 1)}px)` }, { transform: "none" }], o);
  $("near-s").animate([{ visibility: "hidden" }, { visibility: "hidden", offset: 0.55 }, { visibility: "visible" }], o);
  if (view === "confirmed") document.querySelector(".far-t").animate([{ visibility: "hidden" }, { visibility: "hidden" }], { duration: 560 });
  // What stands below the table is seen from the first moment, not uncovered by it.
  stage.classList.add("growing");
  // On a phone the words come in from above and push the table down: nothing lies on them for a moment.
  const work = document.querySelector(".work"), one = box(work).right > now.left;
  (one ? document.querySelector("main") : tt.parentElement).animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], o);
  if (one) work.animate([{ transform: `translateY(${before.height - now.height}px)` }, { transform: "none" }], o);
}

/* ---------- screens ---------- */
function settle() { app.classList.add("still"); requestAnimationFrame(() => requestAnimationFrame(() => app.classList.remove("still"))); }
function show(next, { focus = true } = {}) {
  // A new question begins with an empty half: the last answer doesn't drain out of it.
  if (next === "form" && view !== "form") settle();
  view = next;
  clearInterval(timer); until = 0; $("send").classList.remove("waits");
  if (focus) scrollTo(0, next === "form" ? 0 : Math.min(scrollY, app.offsetTop));
  app.dataset.view = next;
  app.classList.remove("lost");
  const late = { closed: 1, full: 1, unknown: 1 }[next], after = { confirmed: 1, pending: 1, waitlist: 1, kept: 1 }[next];
  form.hidden = next !== "form"; $("done").hidden = !after; $("late").hidden = !late;
  $("trouble").hidden = true;
  $("tell").hidden = next !== "confirmed";
  const kept = store(localStorage, LINK), second = next === "form" && !!kept;
  $("back").hidden = !second;
  document.querySelector(".bar b").hidden = next === "unknown";
  document.querySelector("footer").hidden = next === "unknown"; document.querySelector("footer .lk").hidden = !!late; document.querySelector(".astext").hidden = next !== "form";
  const F = t.form, W = {
    form: () => ({ title: F.title, body: second ? F.next : has("listina") ? F.leadWaiting : has("schvalovanie") ? F.leadApproval : F.lead }),
    closed: () => (last?.sent ? t.late.closedSent : t.late.closed), full: () => (last?.sent ? t.late.fullSent : t.late.full), unknown: () => t.late.unknown,
  }[next]?.() ?? t.done[next];
  $("title").textContent = W.title;
  $("lead").textContent = W.body; $("lead").hidden = !W.body;
  heard(next === "form" ? "" : W.title);
  document.querySelector(".stage").setAttribute("aria-label", next === "form" ? t.table.label : t.table.state);
  document.title = next === "form" ? meta.title : next === "unknown" ? W.title : `${W.title}, ${reg.tournament.name}`;
  if (next === "confirmed") $("tell").querySelector("b").textContent = last.name;
  if (late) {
    $("more").textContent = (next === "closed" && typed() ? t.late.closedSent.more : W.more) ?? ""; $("more").hidden = !W.more;
    $("retry").hidden = next !== "closed"; $("retry").textContent = t.late.again;
    $("go").textContent = next === "unknown" ? t.late.unknown.list : t.tournamentPage;
    $("go").href = next === "unknown" ? reg.links.tournaments : reg.links.tournament;
  }
  if (next !== "kept") document.querySelector(".pass").prepend(document.querySelector(".qr"));
  if (after) {
    const child = next !== "kept" && last.child, code = document.querySelector(".qr");
    if (next === "kept") document.querySelector(".tt").append(code);
    link(next === "kept" ? kept : last.link);
    $("link-h").textContent = next !== "confirmed" ? t.link.titleOpen : child ? t.link.titleChild : t.link.title;
    $("passing").textContent = child ? t.link.passChild : t.link.pass;
  }
  $("restored").hidden = true;
  if (next === "form") { $("contacts").hidden = !has("kontakty"); $("goes").textContent = has("kontakty") ? F.goesContacts : F.goesWhat; label(F.send); depend(); }
  table();
  if (focus) { $("title").focus({ preventScroll: true }); }
}
function link(url) {
  const q = qrcode(0, "M");
  q.addData(url); q.make();
  const n = q.getModuleCount(), quiet = 4;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  svg.setAttribute("aria-hidden", "true"); svg.setAttribute("viewBox", `0 0 ${n + 2 * quiet} ${n + 2 * quiet}`); svg.setAttribute("shape-rendering", "crispEdges"); path.setAttribute("d", d); path.setAttribute("fill", "#0d2019");
  svg.append(path);
  document.querySelector(".qr").replaceChildren(svg);
  $("url").href = url; $("url").textContent = url;
  for (const id of ["copy", "ask-copy"]) $(id).textContent = t.link.copy;
  link.saved = false;
}

/* ---------- the form ---------- */
/** Questions that depend on an answer come and go with it. */
function depend() {
  const open = isPublic();
  $("nick-box").hidden = open;
  $("stays").textContent = open ? t.form.staysWhat : t.form.staysNick;
  $("pub-hint").textContent = open ? t.form.publicYes : t.form.publicNo;
  const p = needsParent();
  if (!p) { $("parent").checked = false; mark("parent", ""); }
  $("parent-box").hidden = !p;
}
function save() {
  const v = { name: $("name").value, age: $("age").value, sex: radio("sex"), showName: isPublic(), nickname: isPublic() ? "" : $("nickname").value, parentConfirms: $("parent").checked, phone: $("phone").value, email: $("email").value, refused: refusal() };
  const any = v.name || v.age || v.sex || !v.showName || v.phone || v.email;
  store(sessionStorage, DRAFT, any ? JSON.stringify(v) : null);
}
function fill(v = {}) {
  for (const k of ["name", "age", "nickname", "phone", "email"]) $(k).value = v[k] ?? "";
  for (const r of all("[name=sex]")) r.checked = r.value === v.sex;
  for (const r of all("[name=public]")) r.checked = (r.value === "yes") === (v.showName ?? true);
  $("parent").checked = !!v.parentConfirms; oldNick = "";
  Object.keys(rules).forEach((q) => mark(q, ""));
  // A nickname that was refused stays refused after loading again.
  if (v.refused) { refused.set(alike($("nickname").value), v.refused); mark("nickname", v.refused); }
  depend();
}
const label = (s) => { $("send").firstElementChild.textContent = s; };
/** Something appears above what is under the finger: the page moves with it, so that the button stays. */
function steady(e, change) { const y = box(e).top; change(); scrollBy(0, box(e).top - y); }

form.addEventListener("input", (e) => {
  const q = e.target.name || e.target.id;
  if (q === "public") {
    const open = isPublic(), name = trim("name"), from = spot(open ? "far-n" : "near-n");
    if (open) { oldNick = $("nickname").value; $("nickname").value = ""; mark("nickname", ""); } else $("nickname").value = oldNick;
    steady(e.target, depend);
    table();
    if (name) fly(name, from, spot(open ? "near-n" : "far-n"), !open);
  } else { depend(); table(); }
  if (rules[q] && !$(`${q}-err`).hidden) { const m = rules[q](); if (!m || q !== "name") mark(q, m); }
  // A nickname that can't be used says why, also when it comes back or is written in another way.
  if (refusal()) mark("nickname", refusal()); else if (q === "public" && !isPublic() && trim("nickname")) mark("nickname", rules.nickname());
  save();
});
// What everybody sees comes back while the public name is decided: the near half of the table, or one line of it above a keyboard.
// It never lies on the question itself, and goes when one scrolls on.
const wide = matchMedia("(min-width:900px),(min-width:600px) and (max-height:480px)"), vv = window.visualViewport;
function pin() {
  const low = !wide.matches && (vv ? vv.height * vv.scale : innerHeight) <= 560, a = document.activeElement, q = form.contains(a) ? a.closest("[data-q]") : null;
  document.documentElement.classList.toggle("low", low);
  app.style.setProperty("--off", `${vv?.offsetTop ?? 0}px`);
  const on = view === "form" && !busy && !wide.matches && ["name", "nickname", "public"].includes(q?.dataset.q), top = on ? box(q).top - (low ? vv?.offsetTop ?? 0 : 0) : 0;
  app.classList.toggle("pin", on && !low && top >= document.querySelector(".stage").offsetHeight - document.querySelector(".tt").offsetHeight * 0.385 - 6);
  app.classList.toggle("lined", on && low && top >= $("strip").offsetHeight - 2 && box($("near-n")).top < (vv?.offsetTop ?? 0));
}
let pinning = 0;
const repin = () => { cancelAnimationFrame(pinning); pinning = requestAnimationFrame(pin); };
for (const e of ["focusin", "focusout"]) form.addEventListener(e, repin);
addEventListener("scroll", repin, { passive: true });
for (const e of ["resize", "scroll"]) vv?.addEventListener(e, repin);
// A wrong answer is told when one leaves it, but only after the tap that left it has landed.
let pressed = false;
const tapped = (yes) => document.documentElement.classList.toggle("tapped", yes);
addEventListener("pointerdown", () => { pressed = true; tapped(true); }, true);
addEventListener("keydown", (e) => { if (/^(Tab|Enter|Arrow)/.test(e.key)) tapped(false); }, true);
addEventListener("pointerup", () => setTimeout(() => { pressed = false; later.splice(0).forEach((f) => f()); }, 30), true);
addEventListener("pointercancel", () => { pressed = false; later.splice(0).forEach((f) => f()); }, true);
const later = [];
form.addEventListener("focusout", (e) => {
  const q = e.target.id;
  if (!["name", "nickname", "age", "phone", "email"].includes(q) || !trim(q) || busy) return;
  const check = () => { if (trim(q) && $(`${q}-err`).hidden) steady(document.activeElement === document.body ? $("send") : document.activeElement, () => mark(q, rules[q]())); };
  pressed ? later.push(check) : check();
});
// Enter leads to the next question that is still open.
form.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !e.target.matches("input") || e.isComposing) return;
  const open = Object.keys(rules).find((q) => q !== e.target.id && rules[q]());
  if (open && !rules[e.target.id]?.()) { e.preventDefault(); control(open).focus(); }
});

function checkRobot() {
  const mine = {};
  robot = { state: "loading", mine };
  drawRobot();
  robot.run = robotCheck().then((ok) => { if (robot.mine === mine) { robot.state = ok ? "passed" : "missing"; drawRobot(); } return ok; });
  return robot.run;
}
function drawRobot() {
  const e = $("robot"), b = e.querySelector("button"), had = document.activeElement === b;
  e.dataset.state = robot.state;
  e.querySelector("p").textContent = t.robot[robot.state];
  b.hidden = !["missing", "failed"].includes(robot.state);
  if (had && b.hidden) e.focus({ preventScroll: true });
  heard(robot.state === "loading" ? "" : t.robot[robot.state]);
}
document.querySelector("#robot button").onclick = () => checkRobot();

function working(word) {
  busy = true; app.classList.add("busy"); repin();
  $("send").setAttribute("aria-disabled", "true");
  label(word);
  for (const c of form.children) if (c !== $("send")) c.inert = true;
  $("send").focus({ preventScroll: true });
  heard(word);
}
function idle(word = t.form.send) {
  busy = false; app.classList.remove("busy");
  $("send").removeAttribute("aria-disabled");
  label(word);
  for (const c of form.children) c.inert = false;
}
function trouble(title, body, focus = true) {
  const change = () => { $("trouble").hidden = false; $("trouble").firstElementChild.textContent = title; $("trouble").lastElementChild.textContent = body; };
  // While the page opens nothing is under the finger: the browser puts it back to its place by itself.
  opened ? steady($("send"), change) : change();
  if (focus) { $("trouble").focus({ preventScroll: true }); $("trouble").scrollIntoView({ block: "nearest" }); $("send").scrollIntoView({ block: "nearest" }); }
}
const toRobot = () => { $("robot").scrollIntoView({ block: "center" }); document.querySelector("#robot button").focus({ preventScroll: true }); };

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  tapped(false);
  if (busy) return;
  const wrong = Object.keys(rules).filter((q) => { const m = rules[q](); mark(q, m); return m; });
  const order = ["name", "nickname", "age", "sex", "parent", "phone", "email"].filter((q) => wrong.includes(q));
  if (order.length) { const c = control(order[0]); c.focus({ preventScroll: true }); (c.closest("[data-q]") ?? c).scrollIntoView({ block: "nearest" }); return; }
  if (until > Date.now()) { heard($("trouble").textContent); $("trouble").focus({ preventScroll: true }); return $("trouble").scrollIntoView({ block: "nearest" }); }
  if (robot.state === "missing" || robot.state === "failed") checkRobot();
  app.classList.remove("lost"); $("bar").textContent = t.bar;
  if (!$("trouble").hidden) steady($("send"), () => ($("trouble").hidden = true));
  clearInterval(timer);
  if (robot.state === "loading") {
    working(t.form.checking);
    if (!(await robot.run)) { idle(); return toRobot(); }
  }
  working(t.form.sending);
  const p = { name: trim("name"), age: ageOf(), sex: radio("sex"), nickname: isPublic() ? undefined : trim("nickname") };
  const run = (submit.run = {});
  rally();
  // Until the answer is here nobody knows whether it arrived, also when the page is loaded again meanwhile.
  store(sessionStorage, TROUBLE, "cut");
  const a = await send(p);
  if (submit.run !== run) return; // the demo was started again meanwhile
  answer(a, p);
});
const submit = {};

/** A failed sending is still true after loading the page again. */
function unsure(focus = true, why = t.trouble.lost) {
  if (why === t.trouble.lost) { app.classList.add("lost"); $("bar").textContent = t.barLost; }
  label(t.form.again);
  trouble(why.title, why.body, focus);
}
function queue(end, focus = true) {
  until = end;
  const left = () => Math.max(0, Math.ceil((end - Date.now()) / 1000));
  trouble(t.trouble.many.title(left()), t.trouble.many.body, focus);
  label(t.form.waiting(left())); $("send").classList.add("waits");
  timer = setInterval(() => {
    if (left()) { $("trouble").firstElementChild.textContent = t.trouble.many.title(left()); label(t.form.waiting(left())); return; }
    clearInterval(timer); label(t.form.send); $("send").classList.remove("waits"); store(sessionStorage, TROUBLE, null);
    trouble(t.trouble.manyOver.title, t.trouble.manyOver.body, false); heard(t.trouble.manyOver.title);
  }, 1000);
}

function answer(a, p) {
  store(sessionStorage, TROUBLE, null);
  if (a?.link) {
    last = { link: a.link, name: p.name, pub: p.nickname ?? p.name, child: p.age < L.parentUnder, view: { active: "confirmed", pending: "pending", waitlist: "waitlist" }[a.status] };
    store(localStorage, LINK, a.link); store(sessionStorage, DRAFT, null);
    const before = box(document.querySelector(".tt")), next = last.view;
    idle(); fill(); address(true);
    stopBall(false);
    show(next);
    grow(before);
    if (next === "confirmed") serve(FAR, NEAR, 800, 450); else place(FAR);
    return;
  }
  idle(a === null ? t.form.again : undefined);
  stopBall();
  heard("");
  if (a === null) { store(sessionStorage, TROUBLE, "lost"); return unsure(); }
  if (a.field === "nickname") {
    mark("nickname", a.error === "NICKNAME_TAKEN" ? t.errors.nickTaken : t.errors.nickBad);
    refused.set(alike($("nickname").value), $("nickname-err").textContent); table(); save(); heard("");
    $("nickname").focus({ preventScroll: true }); return $("nick-box").scrollIntoView({ block: "nearest" });
  }
  if (a.error === "ROBOT_CHECK_FAILED") { robot = { state: "failed" }; drawRobot(); return toRobot(); }
  if (a.error === "RATE_LIMITED") { const end = Date.now() + a.waitSeconds * 1000; store(sessionStorage, TROUBLE, String(end)); return queue(end); }
  last = { sent: true };
  // What has closed or filled up in the meantime is so after loading again too.
  for (const [was, is] of [["zatvori-sa", "zatvorena"], ["naplni-sa", "plno"]]) if (has(was)) { toggle(is, true, false); address(); }
  const before = box(document.querySelector(".tt"));
  const gate = { REGISTRATION_CLOSED: "closed", REGISTRATION_FULL: "full", NOT_FOUND: "unknown" }[a.error];
  store(sessionStorage, TROUBLE, gate);
  show(gate);
  grow(before);
}

/* ---------- the link ---------- */
async function copy(b) {
  let ok = true;
  try { await navigator.clipboard.writeText($("url").href); } catch {
    const r = document.createRange(); r.selectNodeContents($("url"));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    if (ok) s.removeAllRanges();
  }
  link.saved ||= ok;
  b.textContent = ok ? t.link.copied : t.link.copyFailed;
  heard(b.textContent);
}
$("copy").onclick = () => copy($("copy"));
$("ask-copy").onclick = () => copy($("ask-copy"));
const typed = () => { try { return JSON.parse(store(sessionStorage, DRAFT)); } catch { return null; } };
const another = () => { store(sessionStorage, LOOKING, null); $("ask").close(); stopBall(); const d = typed(); fill(d ?? {}); show("form"); $("restored").hidden = !d; checkRobot(); };
$("next").onclick = () => (link.saved ? another() : $("ask").showModal());
$("ask-go").onclick = another;
$("ask-stay").onclick = () => $("ask").close();
$("back").onclick = () => { if (busy) return; store(sessionStorage, LOOKING, "1"); if (last?.view) show(last.view); else if (store(localStorage, LINK)) show("kept"); else show("form"); };
$("retry").onclick = async () => {
  const b = $("retry");
  if (!has("zatvorena") && !has("zatvori-sa")) return start();
  b.textContent = t.late.still; heard(t.late.still);
  setTimeout(() => (b.textContent = t.late.again), 2500);
};
addEventListener("resize", () => { table(); repin(); });
$("keeps").textContent = matchMedia("(pointer: coarse)").matches ? t.link.keepsPhone : t.link.keepsOther;

/* ---------- start, and the demo ---------- */
function address(sent = false) {
  const q = list().join(",");
  try { history.replaceState(null, "", location.pathname + (q && !sent ? `?demo=${q}` : "")); } catch { /* opened as a file */ }
  for (const b of all("[data-demo]")) if (switches.includes(b.dataset.demo)) b.setAttribute("aria-pressed", has(b.dataset.demo));
}
/** What this address shows: a closed door first, then what was typed, then the kept link, then an empty form. */
function start(opts) {
  submit.run = null; idle(); stopBall(); $("bar").textContent = t.bar;
  const gate = has("neznamy") ? "unknown" : has("zatvorena") ? "closed" : has("plno") ? "full" : "";
  let d = null;
  try { d = JSON.parse(store(sessionStorage, DRAFT)); } catch { /* nothing kept */ }
  last = last?.link ? last : null;
  // What was answered to a sending is still true: this player is not registered.
  if (gate && store(sessionStorage, TROUBLE) === gate) last = { sent: true };
  if (gate) return show(gate, opts);
  if ((!d || store(sessionStorage, LOOKING)) && store(localStorage, LINK) && start.keeps) return show("kept", opts);
  if (d) {
    fill(d);
    for (const q of ["name", "nickname", "age", "phone", "email"]) if (trim(q) && $(`${q}-err`).hidden) mark(q, rules[q]());
  }
  show("form", opts);
  // It takes the place of the first line, so that nothing moves; a line that this tournament needs stays.
  if (d && $("lead").textContent === t.form.lead) $("lead").textContent = t.form.restored; else $("restored").hidden = !d;
  const was = d && store(sessionStorage, TROUBLE);
  if (was === "lost" || was === "cut") { unsure(false, t.trouble[was]); $("lead").textContent = t.form.unsure; $("restored").hidden = true; }
  else if (+was > Date.now()) queue(+was, false);
  checkRobot();
}
/** What the demo fills in was not brought back from before. */
function note() { $("restored").hidden = true; if ($("lead").textContent === t.form.restored) $("lead").textContent = t.form.lead; }
function demo(k) {
  store(sessionStorage, LOOKING, null);
  store(sessionStorage, TROUBLE, null);
  if (fills[k]) { fill(fills[k]); save(); if (view !== "form") { start.keeps = false; start(); } note(); table(); }
  else if (k === "nacitane") { store(localStorage, LINK, reg.answers.confirmed.link); store(sessionStorage, DRAFT, null); clear(); fill(); last = null; start.keeps = true; start(); }
  else { toggle(k); last = null; start.keeps = false; start(); }
  address();
}
for (const b of all("[data-demo]")) b.onclick = () => { b.closest("details").open = false; scrollTo(0, 0); demo(b.dataset.demo); };
$("restart").onclick = () => { store(sessionStorage, LOOKING, null); store(sessionStorage, TROUBLE, null); store(localStorage, LINK, null); store(sessionStorage, DRAFT, null); clear(); last = null; fill(); start(); address(); document.querySelector(".demo details").open = false; };

const asked = new URLSearchParams(location.search).get("demo"), words = (asked ?? "").split(",").filter(Boolean);
start.keeps = asked === null || words.includes("nacitane");
words.filter((w) => switches.includes(w)).forEach((w) => toggle(w, true, false));
const filled = words.find((w) => fills[w]);
if (filled || asked === "") { fresh(); store(sessionStorage, TROUBLE, null); }
// What was typed before this script arrived stays.
const draft = () => { try { return JSON.parse(store(sessionStorage, DRAFT)) ?? {}; } catch { return {}; } };
const old = draft(), early = ["name", "age", "phone", "email"].some((k) => $(k).value && $(k).value !== (old[k] ?? "")) || (radio("sex") && radio("sex") !== old.sex) || (!isPublic() && old.showName !== false);
if (early) {
  for (const k of ["name", "age", "phone", "email"]) $(k).value ||= old[k] ?? "";
  save();
}
const at = document.activeElement;
fill();
if (words.includes("nacitane")) { store(localStorage, LINK, reg.answers.confirmed.link); store(sessionStorage, DRAFT, null); }
else if (asked !== null) store(localStorage, LINK, null);
if (filled) { fill(fills[filled]); save(); }
start({ focus: false });
if (filled || (early && !old.name && !old.age)) note();
if (early && form.contains(at)) at.focus({ preventScroll: true });
opened = true;
document.documentElement.classList.remove("wait", "more");
address();
window.early = { ready: true, sent: window.early?.sent };
if (words.includes("odoslat") || window.early.sent) form.requestSubmit();
document.fonts?.ready.then(table);
settle();
