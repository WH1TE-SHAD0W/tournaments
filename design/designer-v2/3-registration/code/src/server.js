// The pretended server and the switches of the demo. The product would have a real one in this place.
import reg from "../registration.json";
export { reg };
const F = reg.fillIn;
export const fills = { dospely: F.adult, dieta: F.child, prezyvka: { ...F.nickname, nickname: "Kométa" }, obsadena: F.nicknameTaken, druhykrat: F.secondTime, "dlhe-meno": F.longName };
const PLACES = ["plno", "listina", "zatvorena", "zatvori-sa", "naplni-sa", "neznamy"], FAULTS = ["vypadok", "bez-overenia", "overenie-zlyha", "vela-pokusov"];
export const switches = ["kontakty", "schvalovanie", ...PLACES, ...FAULTS];

const on = new Set();
export const has = (k) => on.has(k);
// A fault happens once, then it is over, also when the page is loaded again in between.
const KEY = "ukazka";
const used = { has: (k) => kept().includes(k), add: (k) => { try { sessionStorage.setItem(KEY, [...kept(), k].join()); } catch { /* private window */ } return true; }, clear: () => { try { sessionStorage.removeItem(KEY); } catch { /* private window */ } } };
function kept() { try { return (sessionStorage.getItem(KEY) ?? "").split(","); } catch { return []; } }
export const fresh = () => used.clear();
export function toggle(k, to = !on.has(k), again = true) {
  for (const group of [PLACES, FAULTS]) if (group.includes(k)) group.forEach((g) => on.delete(g));
  if (to) on.add(k); else on.delete(k);
  if (again) used.clear();
}
export const clear = () => { on.clear(); used.clear(); };
export const list = () => [...on];

const plain = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, "");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const once = (k) => has(k) && !used.has(k) && used.add(k);

/** The check against robots: true when it has passed, false when it couldn't be loaded. */
export async function robotCheck() {
  if (once("bez-overenia")) { await wait(3000); return false; }
  await wait(1000);
  return true;
}

let until = 0;
export async function send(p) {
  await wait(1100);
  const A = reg.answers, K = reg.serverKnows;
  if (once("vypadok")) return A.noAnswer;
  if (once("vela-pokusov")) until = Date.now() + A.tooMany.waitSeconds * 1000;
  if (has("vela-pokusov") && Date.now() < until) return { ...A.tooMany, waitSeconds: Math.ceil((until - Date.now()) / 1000) };
  if (once("overenie-zlyha")) return A.robotCheckFailed;
  if (has("zatvorena") || has("zatvori-sa")) return A.closed;
  if (has("plno") || has("naplni-sa")) return A.full;
  if (has("neznamy")) return A.unknownTournament;
  if (p.nickname) {
    const n = plain(p.nickname);
    if (K.offensive.some((w) => n.includes(plain(w)))) return A.nicknameOffensive;
    if ([...K.nicknames.map((x) => x.nickname), ...K.players.map((x) => x.name), p.name].some((x) => plain(x) === n)) return A.nicknameTaken;
  }
  return has("listina") ? A.waiting : has("schvalovanie") ? A.approval : A.confirmed;
}
