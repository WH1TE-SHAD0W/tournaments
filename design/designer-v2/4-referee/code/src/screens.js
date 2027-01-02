// The screens: the list, before the first point, scoring, and the end of the sign-in.
const app = $("#app");
let cur = null, listAt = 0;
function changed(why) { cur?.update(why); }
// The phone's own Back leads to the list, and asks like "Zápasy" does.
let stepping = false;
function trail(name) {
  if (name !== "list" && !history.state?.in) history.pushState({ in: 1 }, "");
  else if (name === "list" && history.state?.in) { stepping = true; history.back(); }
}
addEventListener("popstate", () => {
  if (stepping) { stepping = false; return; }
  if (!cur || W.screen.name === "list") return;
  if (dlg.el?.open) { shut(); history.pushState({ in: 1 }, ""); return; }
  if (cur.back) { cur.back(); if (W.screen.name !== "list") history.pushState({ in: 1 }, ""); } else go("list");
});
// While a match is scored the screen stays on.
let awake = null;
async function stayOn(on) { try { if (on && !document.hidden) awake = await navigator.wakeLock?.request("screen"); else if (!on) { await awake?.release(); awake = null; } } catch { /* the phone decides */ } }
document.addEventListener("visibilitychange", () => stayOn(W?.screen.name === "score"));
function go(name, id, opts = {}) {
  if (document.body.dataset.screen === "list") listAt = scrollY;
  if (cur) changedHere(450);
  cur?.leave?.(); shut();
  W.screen = { name, id: id ?? null, ...(opts.take ? { take: true } : {}) };
  document.body.dataset.screen = name;
  cur = { list: listScreen, start: startScreen, score: scoreScreen, out: outScreen }[name](id, opts);
  app.replaceChildren(...cur.parts); app.className = name;
  save(); trail(name); stayOn(name === "score");
  cur.update("first"); scrollTo(0, name === "list" ? listAt : 0); cur.shown?.(); // the list is where it was left
  if (!opts.quiet) ($("h1", app) ?? app).focus?.({ preventScroll: true });
}
const title = (t = "") => h("h1", { tabindex: "-1" }, t);
const swapText = (e, t) => { if (e.textContent !== t) { e.textContent = t; return true; } return false; };
const barState = (e) => { const bad = !reach(); e.classList.toggle("lost", bad); return bad ? (W.offline ? T.lost : T.mute) : null; };
const hall = () => { const d = new Date(Date.parse(`${DATA.tournament.date}T${DATA.tournament.now}:00Z`) + now() - W.t0); return d.toISOString().slice(11, 16); };
const remains = (m) => R.noShowMinutes * 60 * sec - (now() - m.calledAt);
const late = (m) => m.status === "called" && remains(m) <= 0;

/* ---------- the list ---------- */
function listScreen() {
  const bar = h("header.bar"), head = title(), lead = h("div.lead"), body = h("div.tables"), tiles = new Map();
  let shape = "", shownIds = new Set(W.matches.filter(open).map((m) => m.id));
  const press = (m) => {
    if (m.status === "playing" && m.mine) return go("score", m.id, { from: rect(m) });
    if (!open(m)) return;
    if (!reach()) { W.told = { id: m.id, text: T.offlineNo }; say(T.offlineNo); changed(); return; }
    if (m.status === "playing") return takeOver(m, rect(m));
    const no = refused(m);
    if (no) { W.told = { id: m.id, table: m.table, text: no }; say(no); changed(); return; }
    go("start", m.id, { from: rect(m) });
  };
  const rect = (m) => $(".surf", tiles.get(m.id))?.getBoundingClientRect();
  const surf = (m) => {
    const play = m.status === "playing", s = play ? score(m) : null, l = m.mine ? s.left : "a";
    return h("span.surf", null, [l, O(l)].map((p, i) => h(`span.half.${i ? "r" : "l"}`, null, (play || m.status === "called") && h("i.fill"), h("span.nm", null, m[p]), play && h("b.pts", null, String(s.now[p])))), h("i.net"), play && h("span.score", null, `${s.won[l]}:${s.won[O(l)]}`));
  };
  const tile = (m) => {
    const e = tiles.get(m.id) ?? h("button.match", { "data-id": m.id, onclick: () => press(get(m.id)) });
    tiles.set(m.id, e);
    const play = m.status === "playing", busy = m.status === "queued" && m.table && W.matches.some((x) => x.table === m.table && x.status === "playing");
    const w = m.mine ? waiting(m.id) : 0;
    const info = !open(m) ? "" : m.mine ? (w ? `${T.unsent}: ${w}` : "") : play ? T.by(m.referee) : m.status === "called" ? (late(m) ? T.late : T.left(clock(remains(m)))) : busy ? T.tableBusy : !m.table || W.matches.some((x) => x.table === m.table && x.status === "called") ? "" : T.tableFree;
    const state = { called: T.called, queued: T.queued, playing: T.playing, finished: T.done }[m.status];
    const act = !open(m) ? "" : m.mine ? T.goOn : play ? T.take : busy ? "" : T.start;
    const big = m.status === "called" || m.mine, s = play ? score(m) : null, told = W.told?.id === m.id ? W.told.text : "", sign = [told, m.a, m.b, m.status, state, act, s && JSON.stringify([s.now, s.won, s.left]), m.mine].join("|");
    if (e.dataset.sign !== sign) {
      if (e.dataset.sign) changedHere(450, ["all"]); // something has just moved or changed here by itself: a press may have been meant for what stood there before
      const high = $(".surf", e)?.offsetHeight;
      e.dataset.sign = sign; e.className = `match ${m.status}${m.mine ? " mine" : ""}${busy ? " busy" : ""}`;
      e.toggleAttribute("disabled", !open(m));
      e.replaceChildren(h("span.line", null, h("span.state", null, state), h("span.info", null, info)), surf(m), h("span.line", null, told ? h("span.told", null, told) : h("span.where", null, where(m)), act && !big && !told && h("span.act", null, act)), ...(big ? [h("span.main", null, act)] : []));
      if (high && m.status === "finished") $(".surf", e).style.minHeight = `${high}px`; // what stands below stays where it is
    } else swapText($(".info", e), info);
    return e;
  };
  const result = (r) => {
    const l = r.left, o = O(l), col = (p) => h(`div.half.${p === l ? "l" : "r"}${p === r.winner ? "" : ".lost"}`, null, h("i.fill"), h("span.nm", null, r[p]), h("span.tally", null, r.sets.map((s) => { const [x, y] = p === "a" ? s : [s[1], s[0]]; return h(`b${x > y ? ".w" : ""}`, null, String(x)); }), r.rest && h("b", null, String(p === "a" ? r.rest[0] : r.rest[1]))));
    return h("section.result", null, h("div.table.still", null, col(l), col(o), h("i.net"), T.how[r.how] && h("span.how", null, T.how[r.how])), h("p", null, `${r.where}. ${T.stored}`));
  };
  return {
    parts: [bar, h("div.in", null, head, lead, body)],
    update(why) {
      const bad = barState(bar), r = W.result; app.classList.toggle("after", !!r);
      const ok = W.list === "ok" && W.matches.some(open);
      for (const m of W.matches) if (open(m)) shownIds.add(m.id);
      const left = h("b", null, T.tournament), right = bad ? h("span", null, bad) : h("span", null, hall());
      if (bar.textContent !== left.textContent + right.textContent) bar.replaceChildren(left, right);
      const state = W.list === "ok" ? (ok || r ? "ok" : "empty") : W.list;
      const list = W.matches.filter((m) => shownIds.has(m.id) && (open(m) || m.id !== r?.id));
      const mine = list.filter((m) => m.mine && m.status === "playing"), rank = { playing: 0, finished: 0, called: 1, queued: 2 };
      const groups = new Map();
      for (const m of list.filter((x) => !mine.includes(x))) groups.set(m.table ?? 99, [...(groups.get(m.table ?? 99) ?? []), m]);
      const order = [...groups.keys()].sort((a, b) => (r ? (b === r.table) - (a === r.table) : 0) || a - b);
      const now2 = JSON.stringify([state, W.notice, r?.id, mine.map((m) => m.id), order.map((k) => groups.get(k).map((m) => m.id))]);
      if (now2 !== shape) {
        shape = now2;
        swapText(head, state === "empty" ? T.empty : state === "failed" ? T.failed : state === "loading" ? T.loading : r ? (T.win(r[r.winner])) : T.choose);
        fit(head);
        lead.replaceChildren(...[W.notice && h("p.notice", { role: "status" }, W.notice), r && state === "ok" && result(r),
          state === "empty" && h("p.hint", null, T.emptyMore),
          (state === "failed" || state === "loading") && h(`div.torn.${state}`, { "aria-hidden": "true" }, h("i"), h("i"), h("i.ball")),
          state === "empty" && h("div.nobody", { "aria-hidden": "true" }, h("i.net")),
          state === "failed" && h("p.hint", null, T.failedMore), state === "failed" && h("button.main", { onclick: () => { W.list = "loading"; changed(); setTimeout(() => { W.list = "ok"; save(); changed(); }, 1400); } }, T.again)].filter(Boolean));
        body.replaceChildren(...(state === "ok" ? [
          mine.length && h("section.own", null, h("h2", null, T.mine), mine.map((m) => h("div.row", null, m.table ? plate(m.table) : h("span"), h("div.stack", null, tile(m))))),
          ...order.map((k, i) => h("section", null, k === 99 ? h("h2", null, T.noTable) : r && k === r.table && i === 0 ? h("h2", null, T.next(k)) : r && i === 1 ? h("h2", null, T.others) : null, h("div.row", null, k === 99 ? h("span") : plate(k), h("div.stack", null, groups.get(k).map(tile))))),
        ].filter(Boolean) : []));
        if (why === "result") move($(".result .lost .fill", lead), [{ transform: "none" }, { transform: `translateX(${r.left === r.winner ? "" : "-"}100%)` }], 800, A);
      } else if (state === "ok") list.forEach(tile);
    },
    shown() { fit(head); },
    resize: () => fit(head),
    leave() { W.notice = null; W.told = null; W.result = null; },
  };
}
function takeOver(m, from) {
  const on = () => go("start", m.id, { take: true, from });
  if (now() - (m.lastTap ?? 0) < R.lockRunsOutAfterSeconds * sec) ask2({ title: T.tkAsk(m.table), text: T.tkMore(m.referee), body: shown(m, score(m).left, { score: score(m) }), actions: [[T.tkGo, () => { from = $(".pair", dlg.el).getBoundingClientRect(); on(); }]] }); // the table goes on from where one has just looked at it
  else on();
}

/* ---------- before the first point ---------- */
function startScreen(id, { take, from, name } = {}) {
  const m = get(id), bar = h("header.bar"), head = title(), more = h("p.more");
  W.form ??= {}; const f = W.form.id === id ? W.form : (W.form = { id, left: "a", first: null, name: name ?? (myName() || W.me || "") });
  const s = take ? score(m) : null;
  const choose = (p) => { f.first = p; err.serve = false; save(); paint(); t.serve(p); t.print(p); say(T.whoChosen(m[p])); };
  const t = makeTable(m, take ? s.left : f.left, take ? { role: "div" } : { tap: choose });
  t.el.classList.add(take ? "still" : "setup");
  const err = { serve: false, name: false };
  const swapRow = h("div.swap", null, h("p", { id: "swap-more" }), h("button.btn", { onclick: async () => { f.left = O(f.left); save(); const b = t.ball.dataset.at; await t.trade(f.left); if (b && f.first) { delete t.ball.dataset.at; t.serve(f.first, false); } paint(); } }, T.swap));
  const input = h("input", { id: "name", name: "name", maxlength: R.refereeName[1], autocomplete: "name", required: true, "aria-describedby": "name-more", oninput: () => { f.name = input.value; if (err.name && input.value.trim()) { err.name = false; paint(); } save(); } });
  input.value = f.name;
  const hint = h("p", { id: "name-more" }), goBtn = h("button", { type: "submit" }, take ? T.take : T.start);
  goBtn.type = "submit";
  const form = h("form", { novalidate: true, onsubmit: (e) => { e.preventDefault(); send(); } }, h("label", { for: "name" }, T.name), input, hint, goBtn);
  const lateBox = h("div.late", null, h("p", null, T.lateMore), h("button.main", { onclick: () => noShow() }, T.walkover));
  const absent = h("div.absent", null, h("button.btn", { onclick: () => noShow() }, T.absent), h("span"));
  const noShow = () => {
    if (!reach()) return net();
    const who = (p) => ask2({ title: T.woAsk(m[p]), text: T.woMore(m[O(p)]), body: shown(m, t.left, { winner: O(p) }), actions: [[T.woGo, () => { shut(); ask(() => { finish(m, "walkover", O(p)); listAt = 0; go("list"); }); }]] });
    ask2({ title: T.woWho, body: pick(m, t.left, who) });
  };
  const net = () => { swapText(hint, T.offlineNo); hint.className = "err"; };
  let busy = false;
  const send = () => {
    f.name = input.value.trim(); err.serve = !take && !f.first; err.name = !f.name; paint();
    if (err.serve) { t.half[t.left].focus(); return; }
    if (err.name) { input.focus(); return; }
    if (busy) return; if (!reach()) return net();
    busy = true;
    keep.set(() => localStorage, NAME, f.name);
    ask(() => {
      busy = false;
      const no = take ? (m.status === "playing" ? null : T.over(label(m))) : W.rival ? (Object.assign(m, { status: "playing", referee: W.rival, started: now(), lastTap: now(), left: "a", first: "a" }), refused(m)) : refused(m);
      delete W.rival;
      if (no) { listAt = 0; go("list"); W.notice = no; W.about = m.table; return; }
      const box = t.el.getBoundingClientRect();
      if (!take) Object.assign(m, { left: f.left, first: f.first, started: now(), log: [] });
      Object.assign(m, { status: "playing", mine: true, referee: f.name, lastTap: now() });
      W.queue[m.id] = []; W.form = null;
      go("score", m.id, { from: box, fill: !take });
    });
  };
  const paint = () => {
    const l = late(m) && !take;
    swapText(head, l ? T.lateTitle : take ? T.takeTitle : f.first ? T.whoChosen(m[f.first]) : T.who); fit(head);
    swapText(more, take ? T.takeMore : f.first ? "" : T.whoMore);
    const sw = $("p", swapRow); swapText(sw, err.serve ? T.noServe : T.swapMore); sw.className = err.serve ? "err" : "";
    swapText(hint, err.name ? T.noName : T.nameMore); hint.className = err.name ? "err" : ""; input.toggleAttribute("aria-invalid", err.name); if (err.name) input.setAttribute("aria-invalid", "true");
    goBtn.className = l ? "btn" : "main";
    for (const p of ["a", "b"]) if (!take) { t.half[p].setAttribute("aria-pressed", String(f.first === p)); swapText($(".marks", t.half[p]), f.first === p ? T.first : ""); }
    lateBox.hidden = !l; absent.hidden = take || l || m.status !== "called"; more.hidden = l;
  };
  return {
    parts: [bar, h("div.in", null, h("div.top", null, head, more, lateBox), h("div.left", null, t.el, take ? null : swapRow), h("div.right", null, form, absent))],
    update() {
      const bad = barState(bar);
      if (!bar.firstChild) bar.append(h("button.link", { onclick: () => go("list") }, T.back), h("span.at", null, m.table ? plate(m.table) : null, h("span", null, where(m))));
      swapText($(".at > span:last-child", bar), bad ?? where(m));
      paint();
      if (!absent.hidden) swapText($("span", absent), T.left(clock(remains(m))));
      if (take) { for (const p of ["a", "b"]) { t.number(p, s.now[p], false); swapText($(".won", t.half[p]), String(s.won[p])); } t.serve(s.over ? null : s.server, false); }
      else if (t.ball.dataset.at == null) t.serve(f.first ?? 0, false);
    },
    shown() {
      const side = [$(".top"), $(".right"), bar], box = $(".right", app).getBoundingClientRect(), wide = box.left >= t.el.getBoundingClientRect().right;
      grow(t.el, from, 650, wide ? { below: [$(".swap", app)].filter(Boolean), beside: side } : { below: [$(".swap", app), $(".right", app)].filter(Boolean) }); fit(head);
    },
    resize: () => fit(head),
  };
}

/* ---------- scoring ---------- */
function scoreScreen(id, { from, fill } = {}) {
  const m = get(id), bar = h("header.bar"), head = title(), flow = h("p.flow");
  let setsSeen = 0, out = false, busy = false, flashing = null, mode = "", no = false, quiet = 0, lastPrint = null, armed = null;
  const sides = (s) => (s.change ? O(s.left) : s.left); // at the change of ends the picture goes first
  const st = () => score(m), held = () => queue(id).length > 0 && waitingLong;
  const running = () => ["a", "b"].find((p) => m.t[p] && now() < m.t[p].end) ?? null;
  const flash = (t, ms = 3500) => { flashing = { t, until: now() + ms }; say(t); update(); };

  // Why it can't be done stands under the table already: point at it, and leave the heading alone.
  const nudge = () => { const e = $(".note", row); if (!e) return false; say(""); say(mode === "desk" ? T.deskWhy : e.textContent); e.classList.remove("look"); void e.offsetWidth; e.classList.add("look"); setTimeout(() => e.classList.remove("look"), 1600); return true; };
  const tap = (p, e) => {
    quiet = now(); arm();
    if (busy || !m.mine || running()) return;
    const s = st();
    if (s.change || s.over) { for (const q of ["a", "b"]) move(t.half[q], [{ scale: 1 }, { scale: 0.96 }, { scale: 1 }], 200); if (no) flash(T.noMore); return; }
    if (W.checks[id]) { delete W.checks[id]; }
    flashing = null; lastPrint = [p, e];
    add(m, { k: "p", w: p }); buzz(18); no = false;
    t.print(p, e); update();
    const x = st(); say(`${m[x.left]} ${x.now[x.left]}, ${m[O(x.left)]} ${x.now[O(x.left)]}.${x.over || x.change ? ` ${head.textContent}` : ` ${T.serves(m[x.server])}`}`);
  };
  const t = makeTable(m, sides(st()), { tap, hideMarks: "true" });
  const sheet = h("div.sheet", { hidden: true }, h("span.nm"), h("b.secs"), h("i.strip"));
  t.el.append(sheet);

  // Only when the server has every point. A press that comes while the last one is on its way waits for it.
  const sure = (f) => { if (!reach() || held()) return; if (queue(id).length) { later = f; return; } ask(f); };
  const undo = h("button.undo", { onclick: () => {
    if (busy || !m.mine || running()) return;
    const s = st();
    if (!s.last) return flash(T.nothing);
    if (!reach() || held()) return nudge();
    flashing = null;
    sure(() => { const l = st().last; if (!l) return; takeBack(m); no = false; buzz([14, 50, 14]); t.print(l.w, null, true); const x = st(); say(`${T.undo}: ${m[l.w]} ${l.was - 1}. ${T.serves(m[x.server])}`); });
  } }, h("span.slot.l", { "aria-hidden": "true" }), h("span.sr"), h("span.word", { "aria-hidden": "true" }, h("b", null, T.undo), h("small")), h("span.slot.r", { "aria-hidden": "true" }));
  const row = h("div.tools"), panel = h("div.panel", null, undo, row);

  const arm = () => {
    const b = $(".arm", row); if (!b) return;
    b.setAttribute("aria-disabled", "true"); b.getAnimations({ subtree: true }).forEach((x) => x.cancel());
    clearTimeout(armed); armed = setTimeout(() => b.removeAttribute("aria-disabled"), 1000);
    $("i", b).animate([{ transform: "scaleX(0)" }, { transform: "none" }], { duration: 1000, easing: "linear" });
  };
  const sureBtn = (text, f) => h("button.main.arm", { "aria-disabled": "true", onclick: (e) => { if (e.currentTarget.getAttribute("aria-disabled")) return; f(); } }, h("i"), h("span", null, text));
  const btn = (text, f, c = "btn") => h(`button.${c}`, { onclick: f }, text);
  const close = () => { const s = st(); if (busy || !s.over) return; sure(() => { const x = replay(m); if (!x.over) return; if (x.match) { m.log.push({ k: "set", t: now() }); ending(x.lead); } else { m.log.push({ k: "set", t: now() }); no = false; } }); };
  const ending = async (w) => {
    busy = true; const end = replay(m); finish(m, "", w); for (const p of ["a", "b"]) swapText($(".sr", t.half[p]), `${m[p]}, ${T.sets} ${end.won[p]}`); W.result.left = t.left; save();
    swapText(head, T.win(m[w])); fit(head); swapText(flow, T.stored); row.replaceChildren(); undo.classList.add("void"); panel.classList.add("idle"); mode = "end";
    const lose = t.half[O(w)]; t.el.classList.remove("hold"); t.el.classList.add("sealed"); lose.classList.add("lost");
    say(`${T.win(m[w])}. ${T.stored}`); buzz([30, 60, 30]);
    await move($(".tally", t.half[w]), [{ transform: "none" }, { transform: "scale(1.16)", offset: 0.4 }, { transform: "none" }], 700, B);
    await new Promise((r) => setTimeout(r, 1500));
    if (W.screen.name === "score" && W.screen.id === id) { const box = t.el.getBoundingClientRect(), keepR = W.result; listAt = 0; go("list"); W.result = keepR; changed(); const e = $(".result .table"); move(e, [{ height: `${box.height}px` }, { height: `${e.offsetHeight}px` }], 650, A); }
  };
  const endNow = (how, w) => ask(() => { finish(m, how, w); W.result.left = t.left; const r = W.result; listAt = 0; go("list"); W.result = r; changed("result"); });

  /* what is asked */
  const blocked = () => { if (reach() && !held()) return false; flash(T.offlineNo, 2500); return true; };
  const askTimeout = () => {
    if (blocked()) return;
    const choose = (p) => (m.t[p] ? backTimeout(p) : ask2({ title: T.toAsk(m[p]), text: T.toMore, body: shown(m, t.left, { mark: { [p]: tMark } }), actions: [[T.toGo, () => { shut(); flashing = null; ask(() => { m.t[p] = { at: now(), end: now() + R.timeoutSeconds * sec }; }); }]] }));
    const body = pick(m, t.left, choose);
    $$(".half", body).forEach((e, i) => { const p = i ? O(t.left) : t.left; if (m.t[p]) e.append(h("span.used", null, tMark(), T.toUsed), h("span.un", null, T.cancelWord)); });
    ask2({ title: T.toWho, body });
  };
  const backTimeout = (p) => ask2({ title: T.toBack(m[p]), text: T.toBackMore, body: shown(m, t.left, {}), actions: [[T.cancelIt, () => { shut(); ask(() => { m.t[p] = null; }); }]] });
  const askCard = () => {
    if (blocked()) return;
    const y = (p) => (m.y[p]
      ? ask2({ title: T.yBack(m[p]), text: T.yBackMore, body: shown(m, t.left, {}), actions: [[T.cancelIt, () => { shut(); ask(() => { delete m.y[p]; }); }]] })
      : ask2({ title: T.yAsk(m[p]), text: T.yMore, body: shown(m, t.left, { mark: { [p]: () => cardMark() } }), actions: [[T.yGo, () => { shut(); ask(() => { m.y[p] = true; }); }]] }));
    const r = (p) => ask2({ title: T.rAsk(m[p]), text: T.rMore(m[O(p)]), body: shown(m, t.left, { winner: O(p), mark: { [p]: () => cardMark("red") } }), actions: [[T.rGo, () => { shut(); endNow("red", O(p)); }]] });
    ask2({ title: T.cardWho, body: h("div.cards", null, [t.left, O(t.left)].map((p) => h("div", null, h("span.nm", null, m[p]), h(`button.pickcard${m.y[p] ? ".given" : ""}`, { onclick: () => y(p), "aria-label": `${T.yellow}: ${m[p]}` }, cardMark(), h("span", null, m.y[p] ? T.given : T.yellow), m.y[p] && h("span.un", null, T.cancelWord)), h("button.pickcard", { onclick: () => r(p), "aria-label": `${T.red}: ${m[p]}` }, cardMark("red"), h("span", null, T.red))))) });
  };
  const askMore = () => {
    const give = () => { if (blocked()) return shut(); ask2({ title: T.guWho, body: pick(m, t.left, (p) => ask2({ title: T.guAsk(m[p]), text: T.guMore(m[O(p)]), body: shown(m, t.left, { winner: O(p) }), actions: [[T.guGo, () => { shut(); endNow("gaveup", O(p)); }]] })) }); };
    const report = (w) => { shut(); if (blocked()) return; ask(() => flash(T.reported(w), 5000)); };
    ask2({ title: T.moreTitle, body: h("div.list", null, no && btn(T.timeout, askTimeout), no && btn(T.card, askCard), h("section", null, h("h3", null, T.problem), h("p", null, T.problemMore), h("div.three", null, T.problems.map((w) => btn(w[0].toUpperCase() + w.slice(1), () => report(w))))), h("section.apart", null, h("h3", null, T.giveUp), h("p", null, T.giveMore), btn(T.giveBtn, give))) });
  };
  const leaveIt = () => { const n = waiting(id); if (!n || !m.mine) return go("list"); if (!held() && reach()) { later = () => go("list"); return; } ask2({ title: T.leave, text: T.leaveMore(n), body: h("div.held", { "aria-hidden": "true" }, Array.from({ length: Math.min(n, 12) }, () => h("i"))), close: T.leaveGo, actions: [[T.leaveStay, shut]] }); const b = $(".back", dlg.el); b.addEventListener("click", () => go("list")); };

  const tools = () => [h("button.btn.timeout", { onclick: askTimeout }, tMark(), h("span", null, T.timeout)), btn(T.card, askCard), btn(T.more, askMore)];
  const note = (x) => [h("p.note", null, x)];

  const unsent = () => { const n = waiting(id); return h("span.queue", { role: "img", "aria-label": `${T.unsent}: ${n}` }, h("span", null, `${T.unsent}: ${n}`), n ? h("span.dots", null, Array.from({ length: Math.min(n, 8) }, () => h("i"))) : null); };
  const times = () => {
    const s = st(), bad = m.mine && (barState(bar) || (held() ? T.mute : null));
    bar.classList.toggle("lost", !!bad);
    const key = bad ? `bad${bad}${waiting(id)}` : "ok";
    if (bar.dataset.key !== key) {
      const gone = bar.dataset.key?.startsWith("bad") && Number($$(".dots i", bar).length) > waiting(id);
      bar.dataset.key = key;
      bar.replaceChildren(h("button.link", { onclick: leaveIt }, T.back), m.table ? plate(m.table) : "", bad ? h("span.bad", null, h("b", null, bad), unsent()) : h("span.time", null, h("span"), h("span")), bad ? "" : h("span.saved"));
      if (gone && bad) move($(".dots", bar), [{ transform: "translateX(20px)" }, { transform: "none" }], 220);
    }
    if (!bad) {
      const [x, y] = $$(".time span", bar); swapText(x, T.set(s.sets.length + 1, mins(now() - s.since))); swapText(y, T.match(mins(now() - m.started)));
      const e = $(".saved", bar), full = !queue(id).length; if (swapText(e, m.mine ? (full ? T.saved : T.sending) : "")) e.classList.toggle("ok", full && !!m.mine);
    }
    const r = running();
    if (r) { const left = Math.ceil((m.t[r].end - now()) / sec); swapText($(".secs", sheet), String(left)); $(".strip", sheet).style.transform = `scaleX(${Math.max(0, left - 1) / R.timeoutSeconds})`; }
  };

  function paintRows(s, r) {
    const bad = !reach() || held(), muted = W.muteSince && now() - W.muteSince >= R.callTheDeskAfterSeconds * sec;
    const want = !m.mine ? "taken" : r ? "timeout" : muted ? "desk" : s.change ? "change" : bad ? (s.over ? `lostend${s.match}` : waiting(id) ? "lost" : "lostnone") : W.checks[id] ? "check" : s.over ? (no ? `open${s.match}` : `ask${s.match}${s.lead}`) : "play";
    const l = sides(s), n = waiting(id);
    const say2 = flashing && now() < flashing.until ? flashing.t : want === "taken" ? T.taken(m.referee) : r ? T.timeout : want === "desk" ? T.desk : s.change ? T.ends : want === "check" ? T.check : s.over ? (no && !bad ? (s.match ? T.openMatch : T.openSet)(`${s.now[l]}:${s.now[O(l)]}`) : s.match ? T.askMatch(`${s.won[l] + (s.lead === l)}:${s.won[O(l)] + (s.lead !== l)}`) : T.askSet(`${s.now[l]}:${s.now[O(l)]}`)) : T.serves(m[s.server]);
    if (swapText(head, say2)) fit(head);
    // taking back: what stands at the player now, and what will
    const shut2 = bad || !!r;
    undo.classList.toggle("off", shut2 || !s.last); if (shut2) undo.setAttribute("aria-disabled", "true"); else undo.removeAttribute("aria-disabled");
    for (const q of ["l", "r"]) {
      const e = $(`.slot.${q}`, undo), mineSide = s.last && !shut2 && (s.last.w === l) === (q === "l"), k = mineSide ? `${s.last.was}>${s.last.was - 1}` : "";
      if (e.dataset.k !== k) { e.dataset.k = k; e.replaceChildren(...(k ? [h("span", null, String(s.last.was)), h("i.to"), h("b", null, String(s.last.was - 1))] : [])); }
    }
    swapText($("small", undo), s.last && s.last.set < s.sets.length && !shut2 ? T.undoSet(s.last.set + 1) : "");
    swapText($(".sr", undo), s.last && !shut2 ? `${T.undo} ${$("small", undo).textContent}: ${m[s.last.w]}, ${s.last.was - 1}` : T.undo);
    const gone = want === "taken" || want === "timeout"; if (undo.hidden && !gone) changedHere(450, ["undo"]); undo.hidden = gone;
    panel.classList.toggle("wide", undo.hidden);
    if (want === "desk") swapText(flow, ""); 
    if (want !== mode) {
      mode = want; changedHere(450, ["tools"]);
      const k = want.replace(/(true|false).*$/, ""); row.className = `tools ${k}`;
      row.replaceChildren(...({
        play: tools, lost: () => note(T.lostTap), lostnone: () => note(T.lostNone), lostend: () => note(T.lostEnd(s.match)), desk: () => note(""),
        ask: () => [btn(T.no, () => { no = true; update(); }), sureBtn(s.match ? T.yesMatch(m[s.lead]) : T.yesSet, close)],
        open: () => [btn(s.match ? T.endMatch : T.endSet, () => { no = false; quiet = now(); update(); }), btn(T.more, askMore)],
        change: () => [sureBtn(T.endsDone, () => { if (!st().change) return; add(m, { k: "ends" }); update(); })],
        check: () => [h("p.note", null, `${W.checks[id].out ? T.wasOut : T.changed} ${T.gone(W.checks[id].n)}`.trim()), btn(T.ok, () => { delete W.checks[id]; update(); })],
        taken: () => [h("p.note", null, `${T.takenMore} ${T.gone(m.lostPoints ?? 0)}`.trim()), btn(T.retake, () => { if (!reach()) return flash(T.offlineNo); takeOver(m, t.el.getBoundingClientRect()); }), btn(T.list, () => go("list"), "main")],
        timeout: () => [h("p.note", null, T.toCounts), btn(T.toWrong, () => { const p = running(); if (p) { if (blocked()) return; backTimeout(p); } }), btn(T.toEnd, () => { const p = running(); if (!p || blocked()) return; ask(() => { if (m.t[p]) m.t[p].end = now(); }); })],
      })[k]().filter(Boolean));
      if ($(".arm", row)) arm();
    }
    if (want === "desk") swapText($(".note", row), T.deskMore(Math.floor((now() - W.muteSince) / sec)));
  }
  function paintTable(s, r, turn = true) {
    const bad = !reach() || held(), final = s.match && !r && m.mine && !no;
    t.el.classList.toggle("final", final); t.el.classList.toggle("owes", final && bad && queue(id).length > 0); t.el.classList.toggle("closed", !m.mine); t.el.classList.toggle("hold", m.mine && !r && (s.change || s.over)); t.el.dataset.rows = s.sets.length + 1;
    for (const p of ["a", "b"]) {
      const e = t.half[p];
      const empty = !!(m.mine && s.over && !no && !r && p !== s.lead);
      if (e.classList.contains("lost") !== empty) { if (turn) wipe(e, empty ? "full" : "bare", !empty); e.classList.toggle("lost", empty); }
      t.number(p, s.now[p], turn); e.disabled = !!r || !m.mine;
      swapText($(".won", e), String(s.won[p]));
      const marks = `${m.t[p] ? "T" : ""}${m.y[p] ? "Y" : ""}`, k = $(".marks", e);
      if (k.dataset.k !== marks) { k.dataset.k = marks; k.replaceChildren(...[m.t[p] && tMark(), m.y[p] && cardMark()].filter(Boolean)); }
      const n = m.mine && bad ? queue(id).filter((x) => x.w === p).length : 0;
      swapText($(".unsent", e), n ? `${T.unsent} ${n}` : "");
      const ta = $(".tally", e), rows = [...s.sets, s.now], tk = final ? JSON.stringify(rows) : "";
      if (ta.dataset.k !== tk) {
        ta.dataset.k = tk; ta.replaceChildren(...(final ? rows.map((x) => h(`b${x[p] > x[O(p)] ? ".w" : ""}`, null, String(x[p]))) : []));
        if (final) [...ta.children].forEach((b, i, all) => move(b, i === all.length - 1 ? [{ transform: "scale(2.6) translateY(-20%)" }, { transform: "none" }] : [{ transform: `translateX(${p === t.left ? "-" : ""}130%)` }, { transform: "none" }], 520, A, { delay: i === all.length - 1 ? 0 : 160 + i * 90 }));
      }
      swapText($(".sr", e), `${m[p]}, ${s.now[p]}, ${T.sets} ${s.won[p] + (final && p === s.lead ? 1 : 0)}${p === s.server && !s.over ? `, ${T.serves("").trim().toLowerCase()}` : ""}${m.t[p] ? `, ${T.timeout.toLowerCase()} ${T.toUsed}` : ""}${m.y[p] ? `, ${T.yellow.toLowerCase()}` : ""}`);
    }
    t.serve(r || s.over || s.change || !m.mine ? null : s.server);
    if (!!r !== out) {
      out = !!r;
      if (r) { sheet.hidden = false; swapText($(".nm", sheet), m[r]); sheet.dataset.side = r === t.left ? "l" : "r"; move(sheet, [{ transform: "translateY(-112%) rotate(-3deg)" }, { transform: "none" }], 620, B).then(() => t.el.classList.toggle("under", !!running())); }
      else t.el.classList.remove("under"), move(sheet, [{ transform: "none" }, { transform: "translateY(-112%) rotate(2deg)" }], 420, "cubic-bezier(.5,0,.8,.5)").then(() => { if (!running()) sheet.hidden = true; });
    }
  }
  async function update(why) {
    if (mode === "end") return;
    times();
    if (busy) return;
    const s = st(), r = running();
    if (sides(s) !== t.left && why !== "first") {
      // First the set lies at the winner, then both change sides and take it along, only then the numbers turn.
      busy = true;
      const fresh = !s.change && (!s.last || s.last.set < s.sets.length);
      if (s.change) { for (const p of ["a", "b"]) t.number(p, s.now[p]); t.serve(null); swapText(head, T.ends); fit(head); undo.classList.add("off"); row.classList.add("wait"); mode = ""; await rest(650); }
      if (fresh) { t.el.classList.remove("final", "hold"); for (const p of ["a", "b"]) if (t.half[p].classList.contains("lost")) { wipe(t.half[p], "bare", true); t.half[p].classList.remove("lost"); } for (const p of ["a", "b"]) { const e = $(".won", t.half[p]); if (swapText(e, String(s.won[p]))) move(e, [{ transform: "translateY(-60%) scale(1.5)" }, { transform: "none" }], 420, B); } swapText(head, T.ends); fit(head); undo.classList.add("off"); row.classList.add("wait"); mode = ""; await rest(620); }
      else if (!s.change) { t.el.classList.remove("hold", "final"); if (W.checks[id] == null) swapText(head, s.sets.length < setsSeen ? T.backTo(s.sets.length + 1) : T.ends); fit(head); undo.classList.add("off"); row.classList.add("wait"); mode = ""; }
      await t.trade(sides(s));
      busy = false; delete t.ball.dataset.at;
      return update();
    }
    setsSeen = s.sets.length;
    paintRows(s, r); paintTable(s, r, why !== "first"); times();
  }
  return {
    back: () => leaveIt(),
    parts: [bar, t.el, h("div.head", null, head, flow), panel],
    update,
    tick() { if (flashing && now() > flashing.until) { flashing = null; } update(); },
    shown() {
      flush(id); fit(head);
      if (fill) for (const p of ["a", "b"]) wipe(t.half[p], "bare", false, 700);
      grow(t.el, from, 700);
    },
    resize: () => fit(head),
  };
}

/* ---------- the sign-in has ended ---------- */
function outScreen() {
  const head = title(T.out);
  return { parts: [h("header.bar", null, h("b", null, T.tournament), h("span", null, hall())), h("div.in", null, head, h("p", null, [T.gone(W.outLost ?? 0), T.outMore].filter(Boolean).join(" ")), h("div.nobody", { "aria-hidden": "true" }, h("i.net")), h("button.main", { onclick: () => signIn() }, T.signIn))], update() {}, shown() { fit(head); } };
}
T.cancelWord = "Zrušiť";
