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
