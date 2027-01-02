(() => {
"use strict";
const DATA = {"note":"Sample data. All names are made up. Slivka is a, Dvorský is b in the match to score.","tournament":{"name":"Zimný turnaj 2026","venue":"Mestská športová hala","date":"2026-12-29","now":"13:42","bestOf":3},"rules":{"setTo":11,"ahead":2,"serveChangesEvery":2,"serveChangesEveryPointFrom":10,"changeEndsInLastSetAt":5,"timeoutSeconds":60,"timeoutsPerPlayer":1,"lockRunsOutAfterSeconds":120,"noShowMinutes":10,"callTheDeskAfterSeconds":30,"refereeName":[1,40]},"tables":[{"number":1,"outOfService":false,"matches":[{"id":"m34","table":1,"division":"Muži 18–35","stage":{"type":"group","name":"D"},"a":"Matej Slivka","b":"Norbert Dvorský","status":"called","bestOf":3},{"id":"m35","table":1,"division":"Muži 18–35","stage":{"type":"group","name":"D"},"a":"Norbert Dvorský","b":"Patrik Zelenay-Hronský","status":"queued","bestOf":3}]},{"number":2,"outOfService":false,"matches":[{"id":"m48","table":2,"division":"Deti do 18","stage":{"type":"semifinal"},"a":"Leo Jesenský","b":"Nina Vlčková","status":"playing","bestOf":3,"referee":"Milan","sets":[[11,9]],"now":[7,8],"lastTapSecondsAgo":8}]},{"number":3,"outOfService":false,"matches":[{"id":"m17","table":3,"division":"Muži 18–35","stage":{"type":"group","name":"A"},"a":"Boris Horváth","b":"Dušan Šimko","status":"playing","bestOf":3,"referee":"Oskar","sets":[[8,11],[11,6]],"now":[9,10],"lastTapSecondsAgo":8},{"id":"m18","table":3,"division":"Muži 18–35","stage":{"type":"group","name":"A"},"a":"Cyril Baláž","b":"Adam Kováč","status":"queued","bestOf":3}]},{"number":4,"outOfService":false,"matches":[{"id":"m23","table":4,"division":"Muži 18–35","stage":{"type":"group","name":"B"},"a":"Filip Žilka","b":"Hugo Čierny","status":"playing","bestOf":3,"referee":"Beáta","sets":[],"now":[5,3],"lastTapSecondsAgo":8},{"id":"m24","table":4,"division":"Muži 18–35","stage":{"type":"group","name":"B"},"a":"Gabriel Ťažký","b":"Erik Ďurica","status":"queued","bestOf":3}]},{"number":5,"outOfService":false,"matches":[]},{"number":6,"outOfService":true,"matches":[]}],"toScore":{"match":"m34","referee":"Jana","calledSecondsAgo":225,"left":"b","firstServer":"a","leftNote":"How the players really stand, seen from the referee. The app starts with a on the left, so the referee has to change it.","taps":["abaabbaababaabbaaba","babbaabbabaabbabaababb","aabbaabaabaabbaaa"],"sets":[[11,8],[10,12],[11,6]],"also":[{"afterTap":15,"do":"timeout","player":"b"},{"afterTap":27,"do":"yellow card","player":"a"}],"moments":{"note":"How many taps of the match have been made (a confirmed set is confirmed).","firstSetWon":19,"secondSetAt10All":39,"secondSetWon":41,"lastSetChangeOfEnds":49,"matchWon":58}},"after":{"note":"What the list looks like at table 1 when the result is stored: the next match is called by itself.","called":"m35"},"elsewhere":[{"at":6,"type":"finished","match":"m17"},{"at":70,"type":"called","match":"m18"},{"at":174,"type":"finished","match":"m48"}],"situations":{"connectionLost":{"afterTap":24,"tapsWhileOffline":5,"note":"Five more taps are made without a connection, then it comes back."},"noAnswer":{"afterTap":30,"seconds":35},"takenOver":{"afterTap":12,"by":"Roman","tapsWaiting":2},"changedByOrganiser":{"afterTap":14,"tapsWaiting":1,"now":[7,6],"note":"The organiser's score at that moment, in the first set."},"deadPhone":{"match":"m17","lastTapSecondsAgo":190,"note":"Oskar's phone has gone quiet; the lock has run out."},"alreadyStarted":{"match":"m34","by":"Roman"},"notCome":{"match":"m34","calledSecondsAgo":600,"missing":"b"},"longNames":{"a":{"name":"Patrik Zelenay-Hronský"},"b":{"name":"Jakub Vrábeľ","nickname":"Kubo"},"note":"Referees are signed in, so they see the real name and the nickname."}}};
// Every text of the page. Slovak, "ty", no gendered verbs about players.
const many = (n, one, few, more) => (n === 1 ? one : n > 1 && n < 5 ? few : more);
const T = {
  tournament: "Zimný turnaj 2026",
  // list
  choose: "Vyber zápas", mine: "Tvoj zápas", table: "stôl", noTable: "Zatiaľ bez stola",
  called: "vyhlásený", queued: "v poradí", playing: "práve sa hrá", done: "odohrané",
  start: "Začať zápas", take: "Prevziať zápas", goOn: "Pokračovať v zápase",
  by: (n) => `rozhodca: ${n}`, left: (t) => `na príchod zostáva ${t}`, late: "čas na príchod uplynul",
  next: (n) => `Stôl ${n}: nasleduje`, others: "Ostatné zápasy",
  stored: "Výsledok je uložený.", tableBusy: "stôl je ešte obsadený", tableFree: "stôl je voľný", win: (n) => `Výhra: ${n}`,
  empty: "Nie je čo počítať", emptyMore: "Žiadny zápas nie je vyhlásený ani v poradí. Keď pribudne, objaví sa tu.",
  failed: "Zápasy sa nepodarilo načítať", failedMore: "Skontroluj pripojenie telefónu.", again: "Skúsiť znova", loading: "Načítavame zápasy",
  faster: (m, n) => `Tento zápas už počíta ${n}: ${m}.`,
  busyTable: (n, mine) => (mine ? `Stôl ${n} je obsadený tvojím zápasom.` : `Stôl ${n} je obsadený, ešte sa na ňom hrá.`),
  busyPlayer: (p, n) => `${p} práve hrá na stole ${n}.`,
  over: (m) => `Tento zápas je už odohraný: ${m}.`,
  // start
  back: "Zápasy", who: "Kto má prvé podanie?", whoMore: "Ťukni na jeho stranu stola.", whoChosen: (n) => `Podáva ${n}`,
  first: "prvé podanie", swap: "Vymeniť strany", swapMore: "Postav ich tak, ako ich vidíš.",
  name: "Meno rozhodcu", nameMore: "Meno bude pri zápase verejné.", noName: "! Zadaj meno", noServe: "! Ťukni na toho, kto podáva",
  absent: "Hráč sa nedostavil", lateTitle: "Čas na príchod uplynul", lateMore: "Ak hráč chýba, zapíš kontumáciu.", walkover: "Zapísať kontumáciu",
  takeTitle: "Prevezmi zápas", takeMore: "Skóre pokračuje tam, kde je.",
  // scoring
  serves: (n) => `Podáva ${n.length < 18 ? n.replaceAll(" ", "\u00a0") : n}`, set: (n, t) => `${n}.\u00a0set ${t}\u00a0min`, match: (t) => `zápas ${t}\u00a0min`, saved: "uložené", sending: "posiela sa",
  undo: "Vrátiť bod", backTo: (n) => `Späť do ${n}. setu`, undoSet: (n) => `do ${n}. setu`, timeout: "Oddychový čas", card: "Karta", more: "Viac",
  nothing: "Nie je čo vrátiť, je 0:0", sets: "sety",
  askSet: (s) => `Koniec setu? ${s}`, yesSet: "Áno, koniec setu", no: "Nie",
  askMatch: (s) => `Koniec zápasu? ${s}`, yesMatch: (n) => `Áno, výhra:\n${n}`,
  openSet: (s) => `Set nie je ukončený, ${s}`, openMatch: (s) => `Zápas nie je ukončený, ${s}`, endSet: "Ukončiť set", endMatch: "Ukončiť zápas", noMore: "Bod sa už nepridá",
  ends: "Výmena strán", endsDone: "Strany sú vymenené",
  lost: "Bez spojenia, skúšame znova", mute: "Bez odpovede, skúšame znova", unsent: "neodoslané", 
  lostTap: "Ťukaj ďalej, body počkajú v telefóne. Vrátiť ich sa dá, až keď sa odošlú.",
  lostNone: "Ťukaj ďalej, body počkajú v telefóne. Ostatné pôjde, až keď bude spojenie.",
  lostEnd: (m) => `${m ? "Zápas" : "Set"} sa dá ukončiť, až keď sa body odošlú. Čakáme na spojenie.`,
  desk: "Zavolaj organizátora", deskWhy: "Body počkajú v telefóne. Vrátiť ich sa dá, až keď sa odošlú.", deskMore: (s) => `Bez odpovede už ${s} s. ${T.deskWhy}`,
  check: "Skontroluj skóre", wasOut: "Prihlásenie sa medzitým skončilo.", changed: "Organizátor zmenil skóre.", ok: "Skóre sedí",
  gone: (n) => (n ? `${n}\u00a0${many(n, "neodoslaný bod sa nepočíta", "neodoslané body sa nepočítajú", "neodoslaných bodov sa nepočíta")}.` : ""),
  taken: (n) => `Zápas teraz počíta ${n}`, takenMore: "Tu sa už body nepridajú.", list: "Zoznam zápasov", retake: "Prevziať znova",
  // timeout
  toWho: "Kto si berie oddychový čas?", toAsk: (n) => `Oddychový čas: ${n}?`, toMore: "Jedna minúta. V tomto zápase už ďalší mať nebude.", toGo: "Spustiť minútu",
  toUsed: "už využitý", toEnd: "Ukončiť skôr", toCounts: "Aj keď ho ukončíš skôr, počíta sa ako využitý.", toWrong: "Zadaný omylom",
  toBack: (n) => `Zrušiť oddychový čas: ${n}?`, toBackMore: "Hráč ho bude mať znova k dispozícii.", cancelIt: "Áno, zrušiť", seconds: "s",
  // cards
  wins: "výhra", cardWho: "Komu a akú kartu?", yellow: "Žltá karta", red: "Červená karta", given: "žltá už daná",
  yAsk: (n) => `Žltá karta: ${n}?`, yMore: "Napomenutie. Skóre sa nemení.", yGo: "Dať žltú kartu", yBack: (n) => `Zrušiť žltú kartu: ${n}?`, yBackMore: "Skóre sa nemení.",
  rAsk: (n) => `Červená karta: ${n}?`, rMore: (n) => `Zápas sa hneď skončí. Výhra: ${n}. Odohrané body sa nepočítajú. Zrušiť to môže len organizátor.`, rGo: "Dať červenú a skončiť",
  // more
  moreTitle: "Čo sa deje?", giveUp: "Vzdanie zápasu", giveMore: "Zápas sa tým skončí.", giveBtn: "Hráč sa vzdáva", guWho: "Kto sa vzdáva?", guAsk: (n) => `Vzdáva sa ${n}?`, guMore: (n) => `Zápas sa skončí. Výhra: ${n}. Odohrané sety a body zostanú.`, guGo: "Zapísať vzdanie",
  problem: "Zavolať organizátora", problemMore: "Hlásenie odíde s tvojím menom. Zápas pokračuje.",
  problems: ["zranenie", "spor", "problém so stolom"], reported: (w) => `Odoslané: ${w}`,
  woWho: "Kto sa nedostavil?", woAsk: (n) => `Kontumácia pre neúčasť: ${n}?`, woMore: (n) => `Zápas sa nezačne. Výhra: ${n}.`, woGo: "Zapísať kontumáciu",
  stay: "Späť", 
  leave: "Odísť od zápasu?", leaveMore: (n) => `${n}\u00a0${many(n, "bod ešte nie je odoslaný. Zostane v tomto telefóne a odošle", "body ešte nie sú odoslané. Zostanú v tomto telefóne a odošlú", "bodov ešte nie je odoslaných. Zostanú v tomto telefóne a odošlú")} sa, keď tu zápas znova otvoríš.`, leaveGo: "Odísť", leaveStay: "Zostať pri zápase",
  tkAsk: (n) => (n ? `Prevziať zápas na stole ${n}?` : "Prevziať tento zápas?"), tkMore: (n) => `${n} možno ešte počíta. Po prevzatí sa tam body už nepridajú.`, tkGo: "Áno, prevziať",
  offlineNo: "Bez spojenia to nejde",
  out: "Prihlásenie sa skončilo", outMore: "Prihlás sa znova. Keď sa vrátiš k zápasu, skontroluj skóre.", signIn: "Prihlásiť sa",
  how: { walkover: "kontumácia", red: "červená karta", gaveup: "vzdanie" },
  semifinal: "semifinále", group: (n) => `skupina ${n}`,
};

// The rules, the simulated server and what waits on this phone.
const R = DATA.rules, O = (p) => (p === "a" ? "b" : "a"), sec = 1000, LAG = 140;
const mins = (ms) => Math.max(0, Math.floor(ms / 60000));
const clone = (x) => JSON.parse(JSON.stringify(x)), now = () => Date.now();
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// The score is always counted again from what happened, so taking back can never leave something behind.
function replay(m, extra = []) {
  const s = { sets: [], now: { a: 0, b: 0 }, left: m.left, ends: false, last: null, since: m.started };
  for (const e of [...m.log, ...extra]) {
    if (e.k === "p") { s.now[e.w]++; s.last = { w: e.w, set: s.sets.length, was: s.now[e.w] }; }
    else if (e.k === "set") { s.sets.push(s.now); s.now = { a: 0, b: 0 }; s.left = O(s.left); s.ends = false; s.since = e.t; }
    else if (e.k === "ends") { s.left = O(s.left); s.ends = true; }
  }
  const { a, b } = s.now, lead = a > b ? "a" : "b", n = a + b;
  s.won = { a: s.sets.filter((x) => x.a > x.b).length, b: s.sets.filter((x) => x.b > x.a).length };
  s.over = Math.max(a, b) >= R.setTo && Math.abs(a - b) >= R.ahead;
  s.lead = lead;
  s.match = s.over && s.won[lead] + 1 === (m.bestOf + 1) / 2;
  s.change = s.sets.length === m.bestOf - 1 && !s.ends && !s.over && Math.max(a, b) === R.changeEndsInLastSetAt;
  const from = R.serveChangesEveryPointFrom * 2, turns = n < from ? Math.floor(n / R.serveChangesEvery) : from / R.serveChangesEvery + n - from;
  const first = s.sets.length % 2 ? O(m.first) : m.first;
  s.server = turns % 2 ? O(first) : first;
  return s;
}

let W; // everything: the server's side and this phone's
const KEY = "rozhodca-ukazka", NAME = "rozhodca-meno";
const keep = { get: (s, k) => { try { return s().getItem(k); } catch { return null; } }, set: (s, k, v) => { try { s().setItem(k, v); } catch { /* private window */ } } };
const save = () => keep.set(() => sessionStorage, KEY, JSON.stringify(W));
const myName = () => keep.get(() => localStorage, NAME) ?? "";

function world() {
  const t = now(), matches = [];
  for (const tb of DATA.tables) for (const x of tb.matches) {
    const m = { ...clone(x), log: [], left: "a", first: "a", t: { a: null, b: null }, y: {}, started: null, calledAt: x.status === "called" ? t - DATA.toScore.calledSecondsAgo * sec : null };
    if (x.status === "playing") {
      const n = [...x.sets, x.now].reduce((s, [p, q]) => s + p + q, 0);
      m.started = t - n * 17 * sec;
      // The sample gives only the scores. The order of the points is filled in, so that it can be taken over and taken back.
      const set = ([p, q], at, decider) => {
        let out = at;
        for (let i = 0, ends = !decider; i < Math.max(p, q); i++) for (const [w, n] of [["a", p], ["b", q]]) if (i < n) {
          m.log.push({ k: "p", w, t: (out += 17 * sec) });
          if (!ends && i + 1 === R.changeEndsInLastSetAt) { ends = true; m.log.push({ k: "ends", t: out }); }
        }
        return out;
      };
      let at = m.started;
      for (const s of x.sets) { at = set(s, at); m.log.push({ k: "set", t: at }); }
      set(x.now, at, x.sets.length === x.bestOf - 1);
      m.lastTap = t - x.lastTapSecondsAgo * sec;
    }
    delete m.sets; delete m.now; delete m.lastTapSecondsAgo;
    matches.push(m);
  }
  return { t0: t, matches, queue: {}, offline: false, muteSince: null, list: "ok", happened: 0, screen: { name: "list" }, notice: null, result: null, out: false, checks: {} };
}
const get = (id) => W.matches.find((m) => m.id === id);
const queue = (id) => (W.queue[id] ??= []);
const waiting = (id) => queue(id).filter((e) => e.k === "p").length;
const score = (m) => replay(m, m.mine ? queue(m.id) : []);
const reach = () => !W.offline && !W.muteSince;
const label = (m) => `${m.a} – ${m.b}`;
const where = (m) => `${m.division}, ${m.stage.type === "group" ? T.group(m.stage.name) : T.semifinal}`;
const open = (m) => ["called", "playing", "queued"].includes(m.status);

let sending = false, later = null;
// Points go one after the other. Each has its own id, so a point that is sent twice is counted once.
function flush(id) {
  const m = get(id);
  if (sending || !m?.mine || !queue(id).length || !reach()) return;
  sending = true;
  setTimeout(() => {
    sending = false;
    const e = queue(id)[0];
    if (!e || !reach() || !get(id).mine) return changed();
    if (!m.log.some((x) => x.id === e.id)) m.log.push(e);
    m.lastTap = now(); queue(id).shift(); save(); changed("sent");
    if (queue(id).length) flush(id); else if (later) { const f = later; later = null; f(); }
  }, queue(id).length > 1 && waitingLong ? 260 : LAG);
}
let waitingLong = false;
const add = (m, e) => { queue(m.id).push({ ...e, t: now(), id: `${m.id}-${now()}-${Math.random().toString(36).slice(2, 7)}` }); save(); flush(m.id); };
// What needs the server's word first.
function ask(f) { setTimeout(() => { f(); save(); changed(); }, LAG); }

function takeBack(m) {
  const i = m.log.findLastIndex((e) => e.k === "p");
  if (i >= 0) m.log.splice(i);
}
function finish(m, how, winner) {
  const s = replay(m);
  m.status = "finished"; m.how = how; m.mine = false;
  W.result = { id: m.id, a: m.a, b: m.b, left: s.left, winner, how, table: m.table, sets: how === "red" || how === "walkover" ? [] : s.sets.map(({ a, b }) => [a, b]), rest: how === "gaveup" && s.now.a + s.now.b ? [s.now.a, s.now.b] : null, where: where(m) };
  delete W.queue[m.id];
  const next = m.table && W.matches.find((x) => x.table === m.table && x.status === "queued");
  if (next) { next.status = "called"; next.calledAt = now(); }
}
// Why a match can't start, or nothing.
function refused(m) {
  if (m.status === "playing") return T.faster(label(m), m.referee);
  if (!open(m)) return T.over(label(m));
  const busy = W.matches.filter((x) => x.status === "playing" && x !== m);
  const t = m.table && busy.find((x) => x.table === m.table);
  if (t) return T.busyTable(m.table, t.mine);
  for (const p of [m.a, m.b]) { const x = busy.find((y) => y.a === p || y.b === p); if (x) return T.busyPlayer(p, x.table); }
  return null;
}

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

})();
