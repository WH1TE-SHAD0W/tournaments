// The demo: its strip, every state by address, and a match that plays itself. Not part of the page's own design.
const S = DATA.situations, MO = DATA.toScore.moments, TAPS = DATA.toScore.taps.join(""), MID = DATA.toScore.match;
const D = { title: "Ukážka, údaje sú vymyslené", play: "Prehrať", stop: "Zastaviť", reset: "Začať znova", self: "Prehrať celý zápas", jump: "Prejsť na", happens: "Čo sa môže stať", signed: "Ukážka: prihlásenie je iná stránka. Tu už máš prihlásenie za sebou." };
let strip = null, playing = null;

function fresh(list) { listAt = 0; later = null; waitingLong = false; W = world(); if (list) W.list = list; }
// The match of the sample after so many points; the sets before are confirmed.
function at(taps, { seen = false } = {}) {
  fresh(); const m = get(MID), pace = 15 * sec;
  Object.assign(m, { status: "playing", mine: true, referee: DATA.toScore.referee, left: DATA.toScore.left, first: DATA.toScore.firstServer });
  m.started = now() - taps * pace - 20 * sec;
  let time = m.started;
  for (let i = 0; i < taps; i++) {
    let s = replay(m);
    if (s.over) m.log.push({ k: "set", t: (time += 20 * sec) - 0 }); else if (s.change) m.log.push({ k: "ends", t: time });
    m.log.push({ k: "p", w: TAPS[i], t: Math.min(time += pace, now()) });
  }
  if (seen) m.log.push({ k: replay(m).over ? "set" : "ends", t: now() - 5 * sec });
  const k = (i) => m.started + i * pace;
  for (const x of DATA.toScore.also) if (taps >= x.afterTap && taps > x.afterTap - 1) { if (x.do === "timeout") m.t[x.player] = { at: k(x.afterTap), end: Math.min(k(x.afterTap) + 60 * sec, now() - 1) }; else m.y[x.player] = true; }
  m.log.forEach((e) => { e.t = Math.min(e.t, now() - 2 * sec); });
  m.lastTap = now(); W.queue[MID] = []; W.me = DATA.toScore.referee;
  return m;
}
const hold = (i, n) => { for (let j = 0; j < n; j++) queue(MID).push({ k: "p", w: TAPS[i + j], t: now(), id: `w${j}` }); };
const play = () => go("score", MID);
const ready = (o = {}) => { W.form = { id: MID, left: DATA.toScore.left, first: DATA.toScore.firstServer, name: o.name ?? DATA.toScore.referee }; };
function takenAway(by, n) { const m = get(W.screen.id); m.mine = false; m.referee = by; m.lastTap = now(); m.lostPoints = n; W.queue[m.id] = []; later = null; }
function corrected(m, n) { W.queue[m.id] = []; W.checks[m.id] = { n }; later = null; }
const scoring = () => W?.screen.name === "score" && get(W.screen.id)?.mine;

const JUMP = {
  list: () => { fresh(); go("list"); },
  start: () => { fresh(); W.form = null; go("start", MID); },
  "start-filled": () => { fresh(); ready(); go("start", MID); },
  score: () => { at(8); play(); },
  "first-set-won": () => { at(MO.firstSetWon); play(); },
  "second-set": () => { at(MO.firstSetWon, { seen: true }); play(); },
  "ten-all": () => { at(MO.secondSetAt10All); play(); },
  "second-set-won": () => { at(MO.secondSetWon); play(); },
  "change-ends": () => { at(MO.lastSetChangeOfEnds); play(); },
  "match-won": () => { at(MO.matchWon); play(); },
  stored: () => { const m = at(MO.matchWon); const w = replay(m).lead, l = replay(m).left; m.log.push({ k: "set", t: now() }); finish(m, "", w); W.result.left = l; const r = W.result; go("list"); W.result = r; changed(); save(); },
  timeout: () => { const m = at(15); m.t.b = { at: now(), end: now() + 60 * sec }; play(); },
  offline: () => { at(S.connectionLost.afterTap); W.offline = true; play(); let i = 0; const go1 = () => { if (i < S.connectionLost.tapsWhileOffline && scoring() && W.offline) { const p = TAPS[S.connectionLost.afterTap + i++]; finger($(`.half[data-p=${p}]`)); pressHalf(p); setTimeout(go1, 420); } }; setTimeout(go1, 500); },
  "back-online": () => { at(S.connectionLost.afterTap); W.offline = true; hold(S.connectionLost.afterTap, S.connectionLost.tapsWhileOffline); play(); setTimeout(() => { if (W.offline) set("offline", false); }, 2500); },
  "no-answer": () => { at(S.noAnswer.afterTap); hold(S.noAnswer.afterTap, 1); W.muteSince = now() - S.noAnswer.seconds * sec; waitingLong = true; play(); },
  "taken-over": () => { at(S.takenOver.afterTap); play(); takenAway(S.takenOver.by, S.takenOver.tapsWaiting); changed(); },
  "organiser-changed": () => { const m = at(S.changedByOrganiser.afterTap), [a] = S.changedByOrganiser.now; while (replay(m).now.a > a) m.log.splice(m.log.findLastIndex((e) => e.w === "a"), 1); corrected(m, S.changedByOrganiser.tapsWaiting); play(); },
  "dead-phone": () => { fresh(); get(S.deadPhone.match).lastTap = now() - S.deadPhone.lastTapSecondsAgo * sec; W.happened = 1; go("start", S.deadPhone.match, { take: true }); },
  "too-late": () => { fresh(); ready(); W.rival = S.alreadyStarted.by; go("start", MID); setTimeout(() => $("form button[type=submit]")?.click(), 500); },
  "not-come": () => { fresh(); get(MID).calledAt = now() - S.notCome.calledSecondsAgo * sec; go("start", MID); },
  "signed-out": () => { at(12); W.queue[MID] = []; W.outLost = 2; W.checks[MID] = { n: 2, out: true }; go("out"); },
  empty: () => { fresh(); W.matches = []; go("list"); },
  "list-failed": () => { fresh("failed"); go("list"); },
  "list-loading": () => { fresh("loading"); go("list"); },
  "no-table": () => { fresh(); Object.assign(get("m24"), { table: null }); go("list"); },
  auto: () => { JUMP.list(); auto(); },
};
const LABEL = {
  moments: { "first-set-won": "Koniec 1. setu", "ten-all": "10:10 v 2. sete", "second-set-won": "Koniec 2. setu", "change-ends": "Výmena strán", "match-won": "Koniec zápasu" },
  situations: { "taken-over": "Zápas prevzal niekto iný", "organiser-changed": "Organizátor zmenil skóre", "dead-phone": "Prevziať po vybitom telefóne", "too-late": "Niekto začal skôr", "not-come": "Hráč sa nedostavil", "signed-out": "Prihlásenie sa skončilo", empty: "Nie je čo počítať", "list-failed": "Zoznam sa nenačíta" },
  switches: { offline: "Bez spojenia", "no-answer": "Bez odpovede 35 s", "long-names": "Dlhé mená" },
};
const isOn = (k) => (k === "offline" ? W.offline : k === "no-answer" ? !!W.muteSince : !!W.long);
function set(k, on) {
  if (k === "offline") { W.offline = on; if (on) W.muteSince = null; if (!on && queue(MID).length) waitingLong = true; }
  else if (k === "no-answer") { W.muteSince = on ? now() - S.noAnswer.seconds * sec : null; if (on) W.offline = false; }
  else longNames(on);
  save(); drawStrip();
  if (k === "long-names") { const { name, id, take } = W.screen; go(name, id, { take, quiet: true }); } else changed();
  if (!on && reach()) for (const m of W.matches) if (m.mine && W.screen.id === m.id) flush(m.id);
}
function longNames(on) {
  const m = get(MID); W.long = on; if (!m) return;
  const was = DATA.tables[0].matches[0], b = S.longNames.b;
  const from = on ? [was.a, was.b] : [S.longNames.a.name, `${b.name}, ${b.nickname}`], to = on ? [S.longNames.a.name, `${b.name}, ${b.nickname}`] : [was.a, was.b];
  m.a = to[0]; m.b = to[1]; if (W.result?.id === m.id) { W.result.a = m.a; W.result.b = m.b; }
}
function jump(k) {
  stop(); const long = W?.long;
  if (k === "long-names") { if (!W) JUMP.score(); return set(k, true); }
  // What happens to the match that is open, happens to that match.
  if (k === "taken-over" && scoring()) { takenAway(S.takenOver.by, waiting(W.screen.id)); save(); changed(); }
  else if (k === "organiser-changed" && scoring() && replay(get(W.screen.id)).last) { const m = get(W.screen.id); const n = waiting(m.id); takeBack(m); corrected(m, n); save(); changed(); }
  else if (k === "signed-out" && scoring()) { const n = waiting(W.screen.id); W.queue[W.screen.id] = []; W.outLost = n; W.checks[W.screen.id] = { n, out: true }; go("out"); }
  else JUMP[k]();
  if (long && !W.long && get(MID)) set("long-names", true);
  save(); drawStrip();
}
function signIn() { go("list"); W.notice = D.signed; changed(); }

function drawStrip() {
  const b = (t, f, on) => h("button", { onclick: f, "aria-pressed": on == null ? null : String(!!on) }, t);
  const group = (t, kids) => h("section", null, h("h2", null, t), h("p", null, kids));
  const det = strip ??= h("details"), close = () => { det.open = false; };
  det.replaceChildren(h("summary", null, h("span", null, D.title)), h("div", null,
    group(D.jump, Object.entries(LABEL.moments).map(([k, t]) => b(t, () => { close(); jump(k); }))),
    group(D.happens, [...Object.entries(LABEL.switches).map(([k, t]) => b(t, () => { close(); stop(); if (k !== "long-names" && !isOn(k) && !scoring()) return jump(k); set(k, !isOn(k)); }, isOn(k))), ...Object.entries(LABEL.situations).map(([k, t]) => b(t, () => { close(); jump(k); }))])));
  $("#demo").replaceChildren(det, h("button.play", { onclick: () => { close(); if (playing) stop(); else jump("auto"); } }, playing ? D.stop : D.play), h("button", { onclick: () => { close(); stop(); W = null; jump("list"); } }, D.reset));
}

/* ---------- plays by itself ---------- */
function finger(e, fx = 0.5, fy = 0.72) {
  if (!e) return; const r = e.getBoundingClientRect(), f = h("i.finger", { style: `left:${r.left + r.width * fx}px;top:${r.top + r.height * fy}px` });
  document.body.append(f); (e.closest("dialog") ?? document.body).append(f);
  setTimeout(() => f.remove(), 420);
}
const pressHalf = (p) => { const e = $(`.table .half[data-p=${p}]`), r = e?.getBoundingClientRect(); e?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.72 })); };
function stop() { if (playing) { playing.off = true; playing = null; drawStrip(); } }
async function auto() {
  const me = playing = { off: false }; drawStrip();
  const wait = (ms) => new Promise((r, no) => setTimeout(() => (me.off ? no("off") : r()), ms));
  const until = async (f) => { for (let i = 0; i < 120; i++) { const x = f(); if (x) return x; await wait(80); } throw "off"; };
  const click = async (sel, pause = 700) => { const e = await until(() => { const x = typeof sel === "string" ? $(sel) : sel(); return x && !x.getAttribute("aria-disabled") ? x : null; }); await wait(pause); finger(e, 0.5, 0.5); await wait(140); e.click(); };
  const byText = (t, root = "#app") => () => $$(`${root} button`).find((x) => ($("span:not(.sr)", x) ?? x).textContent === t);
  try {
    await click(`.match[data-id=${MID}]`, 1200);
    await until(() => $("#name")); await wait(900);
    if (DATA.toScore.left === "b") await click(byText(T.swap));
    await wait(1100); { const e = $(`.half[data-p=${DATA.toScore.firstServer}]`); finger(e); await wait(120); pressHalf(DATA.toScore.firstServer); }
    const inp = $("#name"); inp.value = ""; await wait(600);
    for (const c of DATA.toScore.referee) { inp.value += c; inp.dispatchEvent(new Event("input")); await wait(130); }
    await click("form button[type=submit]");
    await until(() => scoring() && $(".score .panel, main.score .panel")); await wait(1300);
    for (let i = 0; i < TAPS.length; i++) {
      const p = TAPS[i]; await until(() => scoring() && !replay(get(MID)).over && !score(get(MID)).change && !$(".trading") && !queue(MID).length);
      finger($(`.table .half[data-p=${p}]`)); await wait(70); pressHalf(p);
      await wait(i < 6 ? 950 : i < 12 ? 650 : 430);
      if (i === 4) { // a wrong one, and back
        finger($(`.table .half[data-p=${O(TAPS[5])}]`)); await wait(70); pressHalf(O(TAPS[5])); await wait(700); await click(".undo", 400); await wait(900);
      }
      for (const x of DATA.toScore.also) if (x.afterTap === i + 1) {
        if (x.do === "timeout") { await click(byText(T.timeout)); await click(() => $$("#dialog .pair .half").find((b) => b.textContent.includes(get(MID)[x.player])), 900); await click(byText(T.toGo, "#dialog"), 900); await until(() => byText(T.toEnd)()); await wait(3500); await click(byText(T.toEnd)); await wait(900); }
        else { await click(byText(T.card)); await click(() => $$("#dialog .pickcard").find((b) => b.getAttribute("aria-label") === `${T.yellow}: ${get(MID)[x.player]}`), 900); await click(byText(T.yGo, "#dialog"), 900); await wait(900); }
      }
      const s = score(get(MID));
      if (s.over || s.change) { await wait(900); await click("main .arm", 900); await wait(1200); }
    }
    await until(() => W.screen.name === "list"); playing = null; drawStrip();
  } catch (e) { if (e !== "off") throw e; if (playing === me) { playing = null; drawStrip(); } }
}

/* ---------- what happens by itself ---------- */
function elsewhere() {
  const list = DATA.elsewhere, t = (now() - W.t0) / sec;
  while (W.happened < list.length && list[W.happened].at <= t) {
    const e = list[W.happened++], m = get(e.match); if (!m || m.mine || W.screen.take && W.screen.id === m.id) continue;
    if (e.type === "finished" && m.status === "playing") m.status = "finished";
    if (e.type === "called" && m.status === "queued") { m.status = "called"; m.calledAt = now(); }
    if (W.notice && W.about === m.table) W.notice = null;
    if (W.told?.table === m.table) { W.told = null; say(""); } // it is no longer true
    save(); if (W.screen.name === "list") changed();
  }
}
let waitedSince = null;
function tick() {
  const id = W.screen.id, n = id ? (W.queue[id] ?? []).length : 0;
  waitedSince = n && !sending && !reach() || n > 1 ? waitedSince ?? now() : n ? waitedSince : null;
  waitingLong = n > 0 && (!reach() || (waitingLong && n > 0));
  if (!reach()) later = null;
  elsewhere(); (cur.tick ?? cur.update)();
}
addEventListener("pointerdown", (e) => { if (playing && e.isTrusted && !e.target.closest?.("#demo")) stop(); }, true);
addEventListener("pointerdown", (e) => { const d = $("#demo details"); if (d?.open && !e.target.closest("#demo")) d.open = false; });
addEventListener("resize", () => { cur?.resize?.(); if (document.activeElement?.matches("input")) document.activeElement.scrollIntoView({ block: "nearest" }); }); // the keyboard has come up
document.addEventListener("touchmove", (e) => { if (e.target.closest?.(".score .table")) e.preventDefault(); }, { passive: false });

const wish = new URLSearchParams(location.search).get("demo"), had = wish ? null : keep.get(() => sessionStorage, KEY);
if (wish) history.replaceState(history.state, "", location.pathname);
if (had) { W = JSON.parse(had); go(W.screen.name, W.screen.id, { take: W.screen.take }); drawStrip(); }
else {
  const parts = (wish ?? "list").split(",").map((x) => x.trim()), main = parts.find((x) => JUMP[x]) ?? (parts.includes("long-names") ? "score" : "list");
  jump(main); if (parts.includes("long-names")) set("long-names", true);
}
document.fonts?.ready.then(() => cur?.resize?.());
setInterval(tick, 250);
