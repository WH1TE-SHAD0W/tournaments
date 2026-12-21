import { isDuplicateName, OPEN_END_AGE, type AdminDivision, type RuleChange } from './divisions-model';
import { coverage, type AgeSegment } from './timeline-model';

/**
 * Editing divisions on the age timeline (#1112; DIV-001 items 2 and 4, DIV-003 item 1), as pure functions: what a
 * dragged edge, a quick split, a seam merge, a gap and "Opraviť medzery" change, and the requests that save it.
 * Ported from the turnajový manažér design (`applyLinkedEdgeChange`, `handleSplitCategory`, `handleSplitGender`,
 * `handleMergePair`, `handleMergeGender`, `handleCreateDivisionInGap`); "close gaps" follows DIV-001 item 5.
 */

export type EdgeSide = 'left' | 'right';

/** A division's new age range; only the ends that move are set. */
export interface RangeChange {
  id: string;
  minAge?: number;
  maxAge?: number;
}

type Range = Pick<AdminDivision, 'id' | 'minAge' | 'maxAge' | 'sexRule' | 'stage'>;

/** Two sex rules share ages when either is for any sex or both are the same (the design's `gendersCompatible`). */
export function sexesMeet(a: AdminDivision['sexRule'], b: AdminDivision['sexRule']): boolean {
  return a === 'any' || b === 'any' || a === b;
}

/** DIV-003: only a division still in the pool may change its range, be split or be merged. */
export function isEditable(division: Pick<AdminDivision, 'stage'>): boolean {
  return division.stage === 'pool';
}

export interface EdgeMove {
  /** The divisions whose range changes (the moved one and, in linked mode, its edge-to-edge neighbours). */
  changes: RangeChange[];
  /** The edge's new age: the lower age for a left edge, the upper age for a right edge. */
  age: number;
  /** A division on the shared edge has started, so nothing moves (DIV-003). */
  locked: boolean;
}

/**
 * Linked mode (DIV-001 item 4): the dragged edge is a seam, and every division of a meeting sex that touches the same seam
 * moves with it, so neighbours stay edge to edge. No division shrinks below one year; the seam stays on the visible axis.
 */
export function linkedEdgeMove(divisions: readonly Range[], id: string, side: EdgeSide, target: number, axisMax: number): EdgeMove | null {
  const moved = divisions.find((division) => division.id === id);
  if (!moved) return null;
  const old = side === 'left' ? moved.minAge : moved.maxAge;
  const wanted = clamp(Math.round(target), 0, axisMax);
  // A range that goes on past the visible axis (an open "66+" ends at 120) keeps its end while its edge stays at the axis
  // end: only a move inside the axis changes it.
  if (side === 'right' && old > axisMax && wanted >= axisMax) return { changes: [], age: old, locked: false };
  // The seam lies between `leftSeam` (the upper age of the divisions on its left) and `leftSeam + 1`.
  const leftSeam = side === 'left' ? old - 1 : old;
  const leftIds = new Set<string>();
  const rightIds = new Set<string>();
  (side === 'left' ? rightIds : leftIds).add(moved.id);
  const queue: Array<{ division: Range; group: 'left' | 'right' }> = [{ division: moved, group: side === 'left' ? 'right' : 'left' }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const candidate of divisions) {
      if (!sexesMeet(current.division.sexRule, candidate.sexRule)) continue;
      if (current.group === 'left' && candidate.minAge === leftSeam + 1 && !rightIds.has(candidate.id)) {
        rightIds.add(candidate.id);
        queue.push({ division: candidate, group: 'right' });
      } else if (current.group === 'right' && candidate.maxAge === leftSeam && !leftIds.has(candidate.id)) {
        leftIds.add(candidate.id);
        queue.push({ division: candidate, group: 'left' });
      }
    }
  }
  const linked = divisions.filter((division) => leftIds.has(division.id) || rightIds.has(division.id));
  if (linked.some((division) => !isEditable(division))) return { changes: [], age: old, locked: true };
  let minSeam = leftIds.size === 0 ? -1 : 0;
  let maxSeam = axisMax;
  for (const division of linked) {
    if (leftIds.has(division.id)) minSeam = Math.max(minSeam, division.minAge);
    if (rightIds.has(division.id)) maxSeam = Math.min(maxSeam, division.maxAge - 1);
  }
  if (minSeam > maxSeam) return { changes: [], age: old, locked: false };
  const seam = clamp(side === 'left' ? wanted - 1 : wanted, minSeam, maxSeam);
  const changes: RangeChange[] = [];
  for (const division of linked) {
    if (leftIds.has(division.id) && division.maxAge !== seam) changes.push({ id: division.id, maxAge: seam });
    if (rightIds.has(division.id) && division.minAge !== seam + 1) changes.push({ id: division.id, minAge: seam + 1 });
  }
  return { changes, age: side === 'left' ? seam + 1 : seam, locked: false };
}

/** How a dragged or typed edge behaves (#1114): linked keeps neighbours edge to edge; free moves only that division. */
export type BoundaryMode = 'linked' | 'free';

/**
 * Free mode (DIV-001 item 4): only the moved division's edge changes, so two divisions of the same sex may overlap (the
 * timeline then shows the overlap hatched with a warning). The range keeps at least one year and stays on the visible
 * axis; an open range keeps its end while its edge stays at the axis end, as in linked mode.
 */
export function freeEdgeMove(divisions: readonly Range[], id: string, side: EdgeSide, target: number, axisMax: number): EdgeMove | null {
  const moved = divisions.find((division) => division.id === id);
  if (!moved) return null;
  const old = side === 'left' ? moved.minAge : moved.maxAge;
  if (!isEditable(moved)) return { changes: [], age: old, locked: true };
  const wanted = clamp(Math.round(target), 0, axisMax);
  if (side === 'right' && old > axisMax && wanted >= axisMax) return { changes: [], age: old, locked: false };
  const age = side === 'left' ? clamp(wanted, 0, moved.maxAge) : clamp(wanted, moved.minAge, axisMax);
  if (age === old) return { changes: [], age, locked: false };
  return { changes: [side === 'left' ? { id, minAge: age } : { id, maxAge: age }], age, locked: false };
}

/** The edge move of the chosen mode. */
export function edgeMove(mode: BoundaryMode, divisions: readonly Range[], id: string, side: EdgeSide, target: number, axisMax: number): EdgeMove | null {
  return mode === 'free' ? freeEdgeMove(divisions, id, side, target, axisMax) : linkedEdgeMove(divisions, id, side, target, axisMax);
}

/** The divisions with their new ranges applied (the drag preview). */
export function applyRanges<T extends Range>(divisions: readonly T[], changes: readonly RangeChange[]): T[] {
  const byId = new Map(changes.map((change) => [change.id, change]));
  return divisions.map((division) => {
    const change = byId.get(division.id);
    return change ? { ...division, minAge: change.minAge ?? division.minAge, maxAge: change.maxAge ?? division.maxAge } : division;
  });
}

/** The same-sex division that starts right after this one ends (the age seam's merge partner), when both are editable. */
export function rightAgeNeighbour<T extends Range>(divisions: readonly T[], division: T): T | null {
  if (!isEditable(division)) return null;
  return divisions.find((other) => other.id !== division.id && other.sexRule === division.sexRule && other.minAge === division.maxAge + 1 && isEditable(other)) ?? null;
}

/**
 * The division of the other sex with exactly the same age range (the M/Ž seam's merge partner, "M/Ž in the same range"
 * in #1112). A partner over a different range is not offered: the merged division for any sex would overlap the other
 * divisions of that sex, and overlaps belong to free mode (#1114). Only for an editable men's or women's division.
 */
export function sexPartner<T extends Range>(divisions: readonly T[], division: T): T | null {
  if (division.sexRule === 'any' || !isEditable(division)) return null;
  const other = division.sexRule === 'male' ? 'female' : 'male';
  return (
    divisions.find(
      (candidate) => candidate.sexRule === other && isEditable(candidate) && candidate.minAge === division.minAge && candidate.maxAge === division.maxAge,
    ) ?? null
  );
}

/**
 * DIV-001 item 5: "close gaps" gives each uncovered age run of a sex to the division just below it (its upper age is
 * raised); a run below the lowest division goes to the division just above it (its lower age is lowered). Only a
 * division for that sex (or, with one row, any division) still in the pool takes a gap; a gap whose neighbour has started
 * goes to the other neighbour, or stays. Checked over every age (0–120), not only the visible axis.
 */
export function closeGaps(divisions: readonly Range[]): RangeChange[] {
  const { gaps } = coverage(divisions, OPEN_END_AGE);
  const next = new Map(divisions.map((division) => [division.id, { minAge: division.minAge, maxAge: division.maxAge }]));
  // Is this age of this sex covered, with the ranges as changed so far?
  const covered = (sex: 'male' | 'female', age: number) =>
    divisions.some((division) => {
      const range = next.get(division.id)!;
      return sexesMeet(division.sexRule, sex) && age >= range.minAge && age <= range.maxAge;
    });
  // A division for any sex takes a one-sex gap only when the other sex is uncovered over the same ages too, so closing a
  // gap never makes an overlap.
  const fits = (division: Range, gap: AgeSegment) => {
    if (!isEditable(division)) return false;
    if (gap.lane === 'all') return true;
    const sex = gap.lane === 'M' ? 'male' : 'female';
    if (division.sexRule === sex) return true;
    if (division.sexRule !== 'any') return false;
    const other = sex === 'male' ? 'female' : 'male';
    for (let age = gap.start; age <= gap.end; age += 1) if (covered(other, age)) return false;
    return true;
  };
  for (const gap of gaps) {
    // An earlier gap of the other sex may already have closed this one (a division for any sex took both).
    if (gap.lane !== 'all' && covered(gap.lane === 'M' ? 'male' : 'female', gap.start)) continue;
    const below = divisions.find((division) => fits(division, gap) && next.get(division.id)!.maxAge === gap.start - 1);
    const above = divisions.find((division) => fits(division, gap) && next.get(division.id)!.minAge === gap.end + 1);
    const taker = gap.start > 0 ? (below ?? above) : above;
    if (!taker) continue;
    const range = next.get(taker.id)!;
    if (taker === below) range.maxAge = gap.end;
    else range.minAge = gap.start;
  }
  const changes: RangeChange[] = [];
  for (const division of divisions) {
    const range = next.get(division.id)!;
    const change: RangeChange = { id: division.id };
    if (range.minAge !== division.minAge) change.minAge = range.minAge;
    if (range.maxAge !== division.maxAge) change.maxAge = range.maxAge;
    if (change.minAge !== undefined || change.maxAge !== undefined) changes.push(change);
  }
  return changes;
}

/** The words a made-up name uses, from the locale (`timeline.names`). */
export interface NameWords {
  men: string;
  women: string;
  division: string;
  mixed: string;
}

/** "18–35", or "66+" for a range with no upper limit. */
export function rangeName(min: number, max: number): string {
  return max >= OPEN_END_AGE ? `${min}+` : `${min}–${max}`;
}

const TRAILING_RANGE = /\s*(\d+\s*[–-]\s*\d+|\d+\+)$/;
const SEX_SUFFIX = (words: NameWords) => new RegExp(`\\s*·\\s*(${escape(words.men)}|${escape(words.women)})$`, 'i');
const SEX_PREFIX = (words: NameWords) => new RegExp(`^(${escape(words.men)}|${escape(words.women)})\\s+`, 'i');

/** The name without a range at its end ("Muži 36–65" → "Muži"). */
export function stripRange(name: string): string {
  return name.replace(TRAILING_RANGE, '').trim();
}

/** A name no other division has: the wanted one, else with " 2", " 3", … added (names are unique, case-insensitive). */
export function uniqueName(wanted: string, taken: readonly string[]): string {
  if (!isDuplicateName(wanted, taken)) return wanted;
  for (let n = 2; ; n += 1) {
    const candidate = `${wanted} ${n}`;
    if (!isDuplicateName(candidate, taken)) return candidate;
  }
}

/** A request that saves part of a timeline edit; the screen sends them in order. */
export type EditStep =
  | { kind: 'patch'; id: string; change: RuleChange & { name?: string } }
  | { kind: 'create'; id: string; input: { name: string; minAge: number; maxAge: number; sexRule: AdminDivision['sexRule']; phase?: number } }
  | {
      kind: 'split';
      id: string;
      body: { sourceDivisionId: string; newName: string; minAge: number; maxAge: number; sexRule: AdminDivision['sexRule']; playerIds: string[]; byAge: true };
    }
  | { kind: 'merge'; source: string; target: string };

/** A player as a split reads it: the ones who are not withdrawn move (the existing split's rule, DivisionsScreen). */
export interface SplitPlayer {
  id: string;
  divisionId: string | null;
  status: string;
  age: number | null;
  sex: string | null;
}

type Named = Range & Pick<AdminDivision, 'name'>;

function namesBut(divisions: readonly Named[], ...ids: string[]): string[] {
  return divisions.filter((division) => !ids.includes(division.id)).map((division) => division.name);
}

/**
 * The new division takes the players who go with it: a split when someone moves (the server wants at least one id), a
 * plain create when nobody does. Then the source's own change is saved.
 */
function splitSteps(source: Named, newId: string, newDivision: { name: string; minAge: number; maxAge: number; sexRule: AdminDivision['sexRule'] }, playerIds: string[], sourceChange: EditStep & { kind: 'patch' }): EditStep[] {
  const first: EditStep =
    playerIds.length > 0
      ? { kind: 'split', id: newId, body: { sourceDivisionId: source.id, newName: newDivision.name, minAge: newDivision.minAge, maxAge: newDivision.maxAge, sexRule: newDivision.sexRule, playerIds, byAge: true } }
      : { kind: 'create', id: newId, input: newDivision };
  return [first, sourceChange];
}

/**
 * "Rozdeliť vek": the range is cut in half (an open range is cut over the visible axis); the older half becomes a new
 * division with the source's sex and takes the source's players older than the cut. A source named after its range is
 * renamed to its new range; otherwise it keeps its name. Null for a one-year range.
 */
export function planAgeSplit(divisions: readonly Named[], source: Named, players: readonly SplitPlayer[], axisMax: number, newId: string): EditStep[] | null {
  const top = Math.min(source.maxAge, Math.max(axisMax, source.minAge + 1));
  if (!isEditable(source) || source.minAge >= source.maxAge || source.minAge >= top) return null;
  const cut = Math.floor((source.minAge + top) / 2);
  const base = stripRange(source.name);
  const named = base !== source.name && base.length > 0;
  const taken = namesBut(divisions, source.id);
  const sourceName = named ? uniqueName(`${base} ${rangeName(source.minAge, cut)}`, taken) : source.name;
  const newName = uniqueName(`${base || source.name} ${rangeName(cut + 1, source.maxAge)}`, [...taken, sourceName]);
  const moving = players.filter((player) => player.divisionId === source.id && player.status !== 'withdrawn' && player.age !== null && player.age > cut).map((player) => player.id);
  const change: RuleChange & { name?: string } = { maxAge: cut };
  if (sourceName !== source.name) change.name = sourceName;
  return splitSteps(source, newId, { name: newName, minAge: cut + 1, maxAge: source.maxAge, sexRule: source.sexRule }, moving, { kind: 'patch', id: source.id, change });
}

/**
 * "Rozdeliť M/Ž": a division for any sex becomes a men's division ("<name> · Muži") and a new women's division
 * ("<name> · Ženy") with the same range, which takes the source's women. Everyone else stays.
 */
export function planSexSplit(divisions: readonly Named[], source: Named, players: readonly SplitPlayer[], words: NameWords, newId: string): EditStep[] | null {
  if (!isEditable(source) || source.sexRule !== 'any') return null;
  const base = source.name.replace(SEX_SUFFIX(words), '').trim() || source.name;
  const taken = namesBut(divisions, source.id);
  const menName = uniqueName(`${base} · ${words.men}`, taken);
  const womenName = uniqueName(`${base} · ${words.women}`, [...taken, menName]);
  const moving = players.filter((player) => player.divisionId === source.id && player.status !== 'withdrawn' && player.sex === 'F').map((player) => player.id);
  return splitSteps(source, newId, { name: womenName, minAge: source.minAge, maxAge: source.maxAge, sexRule: 'female' }, moving, {
    kind: 'patch',
    id: source.id,
    change: { sexRule: 'male', name: menName },
  });
}

/**
 * The age seam's merge: the older division's players move into the younger one, which then covers both ranges. Two
 * divisions named after their ranges with the same base keep that base with the joined range; otherwise a men's or
 * women's division is named "Muži …" / "Ženy …", and one for any sex keeps the younger one's name.
 */
export function planAgeMerge(divisions: readonly Named[], left: Named, right: Named, words: NameWords): EditStep[] | null {
  if (!isEditable(left) || !isEditable(right)) return null;
  const min = Math.min(left.minAge, right.minAge);
  const max = Math.max(left.maxAge, right.maxAge);
  const baseLeft = stripRange(left.name);
  const baseRight = stripRange(right.name);
  let wanted: string;
  if (baseLeft.length > 0 && baseLeft.toLocaleLowerCase('sk') === baseRight.toLocaleLowerCase('sk')) wanted = baseLeft === left.name ? left.name : `${baseLeft} ${rangeName(min, max)}`;
  else if (left.sexRule === 'male') wanted = `${words.men} ${rangeName(min, max)}`;
  else if (left.sexRule === 'female') wanted = `${words.women} ${rangeName(min, max)}`;
  else wanted = left.name;
  const name = wanted === left.name ? wanted : uniqueName(wanted, namesBut(divisions, left.id, right.id));
  const change: RuleChange & { name?: string } = { minAge: min, maxAge: max };
  if (name !== left.name) change.name = name;
  return [{ kind: 'merge', source: right.id, target: left.id }, { kind: 'patch', id: left.id, change }];
}

/**
 * The M/Ž seam's merge (also the card's "Zlúčiť M+Ž", #1115): the partner's players move in and the division becomes one
 * for any sex over both ranges, named by the shared base or "Spoločná <range>".
 */
export function planSexMerge(divisions: readonly Named[], division: Named, partner: Named, words: NameWords): EditStep[] | null {
  if (!isEditable(division) || !isEditable(partner)) return null;
  const min = Math.min(division.minAge, partner.minAge);
  const max = Math.max(division.maxAge, partner.maxAge);
  const strip = (name: string) => name.replace(SEX_SUFFIX(words), '').replace(SEX_PREFIX(words), '').trim();
  const baseA = strip(division.name);
  const baseB = strip(partner.name);
  const wanted =
    baseA.length > 0 && baseA.toLocaleLowerCase('sk') === baseB.toLocaleLowerCase('sk')
      ? /^\d/.test(baseA)
        ? `${words.mixed} ${baseA}`
        : baseA
      : `${words.mixed} ${rangeName(min, max)}`;
  const name = uniqueName(wanted, namesBut(divisions, division.id, partner.id));
  const change: RuleChange & { name?: string } = { minAge: min, maxAge: max, sexRule: 'any' };
  if (name !== division.name) change.name = name;
  return [{ kind: 'merge', source: partner.id, target: division.id }, { kind: 'patch', id: division.id, change }];
}

/** A click on a gap creates a division over exactly that run, for the gap's sex ("Muži 36–39", "Kategória 18–20"). */
export function planGapDivision(divisions: readonly Named[], gap: AgeSegment, words: NameWords, newId: string): EditStep {
  const sexRule: AdminDivision['sexRule'] = gap.lane === 'M' ? 'male' : gap.lane === 'F' ? 'female' : 'any';
  const word = gap.lane === 'M' ? words.men : gap.lane === 'F' ? words.women : words.division;
  const name = uniqueName(`${word} ${rangeName(gap.start, gap.end)}`, divisions.map((division) => division.name));
  return { kind: 'create', id: newId, input: { name, minAge: gap.start, maxAge: gap.end, sexRule } };
}

/** Range changes as PATCH steps, the shrinking ones first so a neighbour never waits on a range it is about to take. */
export function rangeSteps(divisions: readonly Range[], changes: readonly RangeChange[]): EditStep[] {
  const size = (division: Range | undefined, change: RangeChange) =>
    division ? (change.maxAge ?? division.maxAge) - (change.minAge ?? division.minAge) - (division.maxAge - division.minAge) : 0;
  return [...changes]
    .sort((a, b) => size(divisions.find((d) => d.id === a.id), a) - size(divisions.find((d) => d.id === b.id), b))
    .map((change) => {
      const patch: RuleChange = {};
      if (change.minAge !== undefined) patch.minAge = change.minAge;
      if (change.maxAge !== undefined) patch.maxAge = change.maxAge;
      return { kind: 'patch', id: change.id, change: patch };
    });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
