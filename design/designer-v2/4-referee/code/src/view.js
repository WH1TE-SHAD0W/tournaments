// Small parts that every screen uses: elements, movement, the bar, the table, the dialog.
const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];
function h(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split("."), e = document.createElement(tag || "div");
  if (cls.length) e.className = cls.join(" ");
  if (tag === "button") e.type = "button";
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "style") e.style.cssText = v; else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.flat(9).filter((k) => k != null && k !== false));
  return e;
}
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const A = "cubic-bezier(.5,0,.12,1)", B = "cubic-bezier(.22,.8,.24,1)";
const move = (e, frames, duration, easing = B, more = {}) => (e && !calm() ? e.animate(frames, { duration, easing, fill: "backwards", ...more }).finished.catch(() => {}) : Promise.resolve());
const rest = (ms) => new Promise((r) => setTimeout(r, calm() ? 0 : ms));
const buzz = (p) => { try { if (navigator.userActivation?.hasBeenActive ?? true) navigator.vibrate?.(p); } catch { /* not allowed */ } };
let sayLast = "";
let sayOut = null; // what was true at that moment goes again, so that nothing old is read later
const say = (t) => { const e = $("#say"); if (t !== sayLast) e.textContent = sayLast = t; clearTimeout(sayOut); if (t) sayOut = setTimeout(() => say(""), 6000); };

// A second tap on the same spot is not meant for what has just come up there: after a question, a screen or a row of buttons
// has changed, a press is ignored for a moment. Keys and the demo are not. It counts from when the finger comes down.
const quietUntil = { all: 0, half: 0, tools: 0, undo: 0 };
const changedHere = (ms, what = ["all", "half"]) => { for (const k of what) quietUntil[k] = Math.max(quietUntil[k], now() + ms); };
const tooEarly = (e) => { const at = (s) => e.target.closest?.(s), t = now(); if (at("#demo, input, label")) return false; return at(".table .half") ? t < quietUntil.half : t < quietUntil.all || (at(".tools") && t < quietUntil.tools) || (at(".undo") && t < quietUntil.undo); };
let ignored = false;
document.addEventListener("pointerdown", (e) => { if (!e.isTrusted) return; ignored = tooEarly(e); if (ignored) { changedHere(300, Object.keys(quietUntil)); e.stopPropagation(); } }, true); // a third one of the same burst neither
document.addEventListener("click", (e) => { if (e.isTrusted && e.detail > 0 && ignored && !e.target.closest?.("#demo")) { e.stopPropagation(); e.preventDefault(); } }, true);

// Opens from where it stood on the screen before. Its box grows, so names, numbers and the ball are never pulled out of shape,
// and the margins make up for the rest: nothing around it moves.
function grow(el, from, ms = 650, { below = [], beside = [] } = {}) {
  if (!from || !el || calm()) return;
  const to = el.getBoundingClientRect(), c = getComputedStyle(el), px = (v) => parseFloat(v) || 0, mt = px(c.marginTop), mb = px(c.marginBottom), ml = px(c.marginLeft), mr = px(c.marginRight);
  const high = Math.max(from.height, to.height * 0.55); // lower than that, names and numbers lie on each other
  const x = from.left - to.left, y = Math.max(0, Math.min(from.top - to.top, innerHeight - to.top - high)); // never over the heading, never outside
  // What stands under it or beside it is pushed along, so the table passes over nothing.
  const down = Math.max(0, y + high - to.height), right = Math.max(0, x + from.width - to.width);
  if (down) for (const e of below) move(e, [{ transform: `translateY(${down}px)` }, { transform: "none" }], ms, A);
  if (right) for (const e of beside) move(e, [{ transform: `translateX(${right}px)` }, { transform: "none" }], ms, A);
  el.classList.add("growing");
  move(el, [
    { width: `${from.width}px`, height: `${high}px`, marginTop: `${mt + y}px`, marginBottom: `${mb - y + to.height - high}px`, marginLeft: `${ml + x}px`, marginRight: `${mr - x + to.width - from.width}px` },
    { width: `${to.width}px`, height: `${to.height}px`, marginTop: `${mt}px`, marginBottom: `${mb}px`, marginLeft: `${ml}px`, marginRight: `${mr}px` },
  ], ms, A).then(() => el.classList.remove("growing"));
  // What has one size on the table grows with it.
  for (const e of $$(".won,.nm,.ball", el)) {
    const left = e.closest(".half") ? e.closest(".half").classList.contains("l") : e.dataset.at === "l";
    const transformOrigin = e.matches(".nm") ? (left ? "0 0" : "100% 0") : e.matches(".won") ? (left ? "100% 100%" : "0 100%") : e.dataset.at ? (left ? "100% 0" : "0 0") : "50% 50%";
    move(e, [{ transformOrigin, transform: `scale(${high / to.height})` }, { transformOrigin, transform: "none" }], ms, A);
  }
}
// A half that is filled or emptied: the old look is drawn back like a sheet, so each letter is always on its own ground.
function wipe(e, old, toNet, ms = 600) {
  $$(".veil", e).forEach((v) => v.remove());
  if (calm()) return;
  const v = h(`div.veil.${old}`, { "aria-hidden": "true" }, $(".fill", e).cloneNode(), [".reel", ".nm", ".won", ".marks", ".unsent", ".tally"].map((s) => $(s, e).cloneNode(true)));
  e.append(v);
  const atRight = e.classList.contains("l") === toNet; // where the last of it goes
  move(v, [{ clipPath: "inset(0)" }, { clipPath: atRight ? "inset(0 0 0 100%)" : "inset(0 100% 0 0)" }], ms, A, { fill: "both" }).then(() => v.remove());
}

// One line that must fit: narrower first, then smaller.
function fit(e) {
  e.style.fontSize = e.style.fontStretch = "";
  if (getComputedStyle(e).whiteSpace !== "nowrap") return;
  for (let w = 80; w >= 62 && e.scrollWidth > e.clientWidth; w -= 6) e.style.fontStretch = `${w}%`;
  for (let s = parseFloat(getComputedStyle(e).fontSize); s > 17 && e.scrollWidth > e.clientWidth; s--) e.style.fontSize = `${s / 16}rem`;
}

const plate = (n, more = "") => h(`span.plate${more}`, { "aria-label": `${T.table} ${n}` }, String(n));
const cardMark = (c) => h(`i.card${c === "red" ? ".red" : ""}`);
const tMark = () => h("i.t", null, "T");

// The table seen from above. The halves belong to the players, so they carry everything with them when they change sides.
// A palm or two thumbs that come down together are one touch: two players never win a point in the same moment.
const touch = { id: null, t: 0, p: null };
for (const k of ["pointerup", "pointercancel"]) addEventListener(k, (e) => { if (e.pointerId === touch.id) touch.id = null; });
function makeTable(m, left, { tap, role = "button", hideMarks = null } = {}) {
  const el = h("div.table"), half = {};
  for (const p of ["a", "b"]) {
    half[p] = h(`${role}.half`, { "data-p": p }, h("i.fill"), h("i.beat"), h("span.reel", { "aria-hidden": "true" }, h("b.n")), h("span.nm", { "aria-hidden": hideMarks }, m[p]), h("span.sr"), h("span.won", { "aria-hidden": "true" }), h("span.marks", { "aria-hidden": hideMarks }), h("span.unsent", { "aria-hidden": "true" }), h("span.tally", { "aria-hidden": "true" }));
    if (tap) {
      let down = 0, finger = null; // a second finger beside one that still rests on this half is no point
      half[p].addEventListener("pointerdown", (e) => { if (e.button > 0 || (finger != null && finger !== e.pointerId)) return; if (e.isTrusted) { if (now() - touch.t < 300 && (touch.p !== p || (touch.id != null && touch.id !== e.pointerId))) return; finger = touch.id = e.pointerId; touch.t = now(); touch.p = p; } down = now(); tap(p, e); });
      for (const k of ["pointerup", "pointercancel"]) addEventListener(k, (e) => { if (e.pointerId === finger) finger = null; });
      half[p].addEventListener("click", (e) => { if (e.detail === 0 && now() - down > 60) tap(p, e); });
    }
    el.append(half[p]);
  }
  const ball = h("i.ball"), net = h("i.net");
  el.append(net, ball);
  const t = {
    el, half, ball, left: null,
    side(l) { t.left = l; half[l].classList.replace("r", "l") || half[l].classList.add("l"); half[O(l)].classList.replace("l", "r") || half[O(l)].classList.add("r"); },
    // Both walk round the net: one in front, one behind.
    async trade(l) {
      if (l === t.left) return;
      const w = half.a.offsetWidth;
      // Inside a half, name, sets and marks cross to its other edge on the way.
      const inner = () => ["a", "b"].flatMap((p) => $$(".nm,.won,.marks", half[p]).map((e) => { const g = document.createRange(); g.selectNodeContents(e); const c = e.matches(".nm") ? g.getBoundingClientRect() : e.getBoundingClientRect(); return [e, c.left - half[p].getBoundingClientRect().left]; }));
      const was = inner(); ball.classList.add("away"); t.side(l);
      const over = $(".won", half[l]).offsetHeight; // the marks hop over the sets, they don't slip behind them
      inner().forEach(([e, x], i) => { const d = was[i][1] - x; move(e, [{ transform: `translateX(${d}px)` }, ...(e.matches(".marks") ? [{ transform: `translate(${d / 2}px,${-over}px)` }] : []), { transform: "none" }], 900, A); });
      el.classList.add("trading");
      await Promise.all(["l", "r"].map((s) => { const k = s === "l" ? w : -w, e = half[s === "l" ? l : O(l)], front = s === "l"; return move(e, [{ transform: `translateX(${k}px)`, zIndex: front ? 4 : 1 }, { transform: `translateX(${k / 2}px) scale(${front ? 1.05 : 0.88})`, zIndex: front ? 4 : 1 }, { transform: "none", zIndex: front ? 4 : 1 }], 900, A); }));
      el.classList.remove("trading"); ball.classList.remove("away");
    },
    serve(p, hop = true) {
      const was = ball.dataset.at, at = p ? (p === t.left ? "l" : "r") : "";
      ball.hidden = !p && p !== 0; if (!p && p !== 0) { delete ball.dataset.at; return; }
      const a = ball.getBoundingClientRect(); ball.dataset.at = at; if (was === at || was == null || !hop) return;
      const b = ball.getBoundingClientRect(), x = a.left - b.left, y = a.top - b.top;
      move(ball, [{ transform: `translate(${x}px,${y}px)` }, { transform: `translate(${x / 2}px,${y / 2 - 34}px) scale(1.35)`, offset: 0.45 }, { transform: "none", offset: 0.82 }, { transform: "translateY(-9px)", offset: 0.91 }, { transform: "none" }], 620, "ease-out");
    },
    // The number turns like a counter: up for a point, back down when it is taken back.
    number(p, n, turn = true) {
      const reel = $(".reel", half[p]), old = $(".n:not(.gone)", reel), was = old.textContent;
      if (was === String(n)) return;
      $$(".gone", reel).forEach((e) => e.remove());
      if (was === "" || !turn || calm()) { old.textContent = n; return; }
      const up = n > Number(was) ? 1 : -1, fresh = h("b.n", null, String(n));
      old.classList.add("gone"); reel.append(fresh);
      move(fresh, [{ transform: `translateY(${up * 105}%)` }, { transform: `translateY(${up * -5}%)`, offset: 0.6 }, { transform: "none" }], 340, B);
      move(old, [{ transform: "none" }, { transform: `translateY(${up * -115}%)` }], 260, B).then(() => old.remove());
    },
    // Where the thumb came down. Backwards when the point is taken back.
    print(p, e, back) {
      const b = half[p].getBoundingClientRect(), x = e?.clientX ? e.clientX - b.left : b.width / 2, y = e?.clientY ? e.clientY - b.top : b.height * 0.6;
      move($(".beat", half[p]), [{ opacity: back ? 0 : 1 }, { opacity: back ? 1 : 0.9, offset: 0.25 }, { opacity: 0 }], 520, "ease-out");
      if (calm() || back) return;
      const r = h("i.ring", { style: `left:${x}px;top:${y}px` }); half[p].append(r);
      move(r, [{ transform: "scale(.25)", opacity: 1 }, { transform: "scale(1)", opacity: 0 }], 480, "ease-out").then(() => r.remove());
    },
  };
  t.side(left);
  return t;
}

// Who or what: a question that covers the page. The steps of one matter follow each other in it.
// After a touch Safari draws the ring round what gets the focus, and the first answer looks as if it was chosen. It comes with the first key.
addEventListener("pointerdown", () => { document.body.dataset.touch = ""; }, true); addEventListener("keydown", () => { delete document.body.dataset.touch; }, true);
const dlg = { el: null };
function ask2({ title, text, body, actions = [], close = T.stay, kind = "" }) {
  const d = dlg.el ??= $("#dialog");
  changedHere(350);
  d.className = kind;
  const head = h("h2", { id: "dialog-title" }, title);
  if (text) d.setAttribute("aria-describedby", "dialog-text"); else d.removeAttribute("aria-describedby");
  d.replaceChildren(h("div.box", null,
    h("div.ask", null, head, text && h("p", { id: "dialog-text" }, text)),
    body && h("div.choices", null, body),
    h("div.acts", null, h("button.btn.back", { onclick: () => shut() }, close), actions.map(([t, f, c = "main"]) => h(`button.${c}`, { onclick: () => f() }, t)))));
  if (!d.open) d.showModal();
  $(close === T.stay ? "button" : ".main", d).focus({ preventScroll: true }); d.scrollTop = 0;
}
const shut = () => { if (dlg.el?.open) { dlg.el.close(); changedHere(450); } };
// Both players on the sides on which they stand.
const pick = (m, left, choose, cls = "") => h(`div.pair${cls}`, null, [left, O(left)].map((p, i) => h(`button.half.${i ? "r" : "l"}`, { onclick: () => choose(p) }, h("i.fill"), h("span.nm", null, m[p]))), h("i.net"));
// The same table as an answer: whose mark it is, or who wins.
const shown = (m, left, { winner, mark = {}, score: s }) => h("div.pair.shown", { "aria-hidden": "true" }, [left, O(left)].map((p, i) => h(`div.half.${i ? "r" : "l"}${winner && winner !== p ? ".out" : ""}`, null, h("i.fill"), h("span.nm", null, m[p]), s ? h("b.big", null, String(s.now[p])) : h("span.mark", null, mark[p]?.()), s && h("span.says", null, `${T.sets} ${s.won[p]}`), winner === p && h("span.says", null, T.wins))), h("i.net"));
