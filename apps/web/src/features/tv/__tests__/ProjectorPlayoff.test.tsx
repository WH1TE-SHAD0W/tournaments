// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import type { LiveScore } from '@/lib/live';
import type { PublicBracketDivision, PublicBracketMatch } from '../../dashboard/playoffs/bracket-api';
import { ProjectorPlayoff } from '../ProjectorPlayoff';
import { playoffParts, playoffSize } from '../playoff-parts';
import '@/lib/i18n';

// DSH-007 AC18 (#1703): the bracket's page in the projector mode, in parts, with the map and the podium.
// Synthetic names (docs/05-slovak.md).

afterEach(cleanup);

const FIRST = ['Jozef', 'Peter', 'Martin', 'Ján', 'Tomáš', 'Dušan', 'Lukáš', 'Mária'];
const LAST = ['Hruška', 'Novák', 'Tóth', 'Varga'];
const player = (i: number) => ({ id: `p${i}`, name: `${FIRST[i % 8]} ${LAST[Math.floor(i / 8) % 4]}` });
const match = (id: string, round: number, over: Partial<PublicBracketMatch> = {}): PublicBracketMatch => ({
  id, stage: 'playoff', round, status: 'scheduled', called: false, playerA: null, playerB: null, sets: [], setsWonA: null, setsWonB: null, winnerId: null, tableLabel: null,
  nextMatchId: null, nextSlot: null, loserNextMatchId: null, loserNextSlot: null, ...over,
});

/** A bracket of `players`, its first `played` rounds finished, the upper player winning every match 3:1. */
function bracket(players: number, played = 0, third = true): PublicBracketDivision {
  const rounds: PublicBracketDivision['rounds'] = [];
  let alive: Array<ReturnType<typeof player> | null> = Array.from({ length: players }, (_, i) => player(i));
  for (let round = 1, count = players / 2; count >= 1; round += 1, count /= 2) {
    const matches = Array.from({ length: count }, (_, i) => {
      const [a, b] = [alive[2 * i] ?? null, alive[2 * i + 1] ?? null];
      const result = round <= played && a ? { status: 'completed' as const, setsWonA: 3, setsWonB: 1, winnerId: a.id, sets: [{ pointsA: 11, pointsB: 7 }, { pointsA: 9, pointsB: 11 }] } : {};
      return match(`r${round}m${i}`, round, { playerA: a, playerB: b, nextMatchId: count > 1 ? `r${round + 1}m${Math.floor(i / 2)}` : null, nextSlot: count > 1 ? (i % 2 ? 'B' : 'A') : null, ...result });
    });
    rounds.push({ round, matches });
    alive = matches.map((m) => (m.winnerId ? m.playerA : null));
  }
  return { id: 'd1', name: 'Muži 18–35', stage: 'playoffs', rounds, thirdPlace: third ? match('third', rounds.length) : null };
}
const ids = (division: PublicBracketDivision) =>
  playoffParts(division).parts.map((p) => ({ left: p.left.map((m) => m.match.id), right: p.right.map((m) => m.match.id), finals: p.finals, ...(p.ahead && { ahead: true }) }));

describe('DSH-007 AC18: the parts of a bracket', () => {
  it('DSH-007 AC18: 16 players are two parts of 4 matches with the 2 matches they lead to', () => {
    expect(ids(bracket(16))).toEqual([
      { left: ['r1m0', 'r1m1', 'r1m2', 'r1m3'], right: ['r2m0', 'r2m1'], finals: false },
      { left: ['r1m4', 'r1m5', 'r1m6', 'r1m7'], right: ['r2m2', 'r2m3'], finals: false },
    ]);
    expect(playoffSize(playoffParts(bracket(16)).layout)).toBe(16);
  });

  it('DSH-007 AC18: 32 players are four parts; the page follows the round being played', () => {
    expect(ids(bracket(32))).toHaveLength(4);
    expect(ids(bracket(32, 1))).toHaveLength(2);
    expect(ids(bracket(32, 2))).toEqual([{ left: ['r3m0', 'r3m1', 'r3m2', 'r3m3'], right: ['r4m0', 'r4m1'], finals: false }]);
  });

  it('DSH-007 AC18: a round stays until its last match is finished', () => {
    const division = bracket(16, 1);
    Object.assign(division.rounds[0]!.matches[7]!, { status: 'in_play', winnerId: null });
    expect(ids(division)[0]!.left[0]).toBe('r1m0');
  });

  it('DSH-007 AC18: from the semifinals on, also once all is played, one page has the end of the bracket', () => {
    const last = [{ left: ['r2m0', 'r2m1'], right: ['r3m0'], finals: true }];
    for (const played of [1, 2, 3]) expect(ids(bracket(8, played))).toEqual(last);
    expect(ids(bracket(4))).toEqual([{ left: ['r1m0', 'r1m1'], right: ['r2m0'], finals: true }]);
    expect(ids(bracket(2))).toEqual([{ left: [], right: ['r1m0'], finals: true }]);
  });

  it('DSH-007 AC18: a play-in round and byes keep every match, each once, beside the one it leads to', () => {
    // 11 players: three play-in matches lead to three different matches of the round of 8.
    const division = bracket(8);
    const playIn = [0, 2, 3].map((target, i) => {
      const next = division.rounds[0]!.matches[target]!;
      const from = match(`p${i}`, 0, { playerA: next.playerB, playerB: player(20 + i), nextMatchId: next.id, nextSlot: 'B' });
      next.playerB = null;
      return from;
    });
    division.rounds.unshift({ round: 0, matches: playIn });
    // The fourth match of the round of 8 has two byes: it can be played at once, so it has a page of its own.
    expect(ids(division)).toEqual([
      { left: ['p0', 'p1', 'p2'], right: ['r1m0', 'r1m2', 'r1m3'], finals: false },
      { left: ['r1m1'], right: ['r2m0'], finals: false, ahead: true },
    ]);
    expect(playoffSize(playoffParts(division).layout)).toBe(11);
  });

  /** A draw of `size` for fewer players: the last players' first matches are byes, as the server draws them. */
  const withByes = (size: number, players: number) => {
    const division = bracket(size);
    const [first, second] = division.rounds;
    const byes = Array.from({ length: size - players }, (_, i) => (i * 3) % (size / 2)).filter((v, i, all) => all.indexOf(v) === i);
    for (const i of byes) {
      const gone = first!.matches[i]!;
      second!.matches[Math.floor(i / 2)]![gone.nextSlot === 'A' ? 'playerA' : 'playerB'] = gone.playerA;
    }
    first!.matches = first!.matches.filter((_, i) => !byes.includes(i));
    return division;
  };

  it.each([[8, 5], [8, 6], [16, 9], [16, 11], [16, 12], [32, 22]])('DSH-007 AC18: in a draw of %i for %i players every match that can be played is on a page, once', (size, players) => {
    const division = withByes(size, players);
    const shown = playoffParts(division).parts.flatMap((p) => [...p.left, ...p.right]).map((p) => p.match.id);
    const ready = division.rounds.flatMap((r) => r.matches).filter((m) => m.playerA && m.playerB).map((m) => m.id);
    for (const id of ready) expect(shown.filter((x) => x === id), id).toHaveLength(1);
    expect(playoffParts(division).parts.every((p) => p.left.length + p.right.length > 0 && p.left.length <= 4)).toBe(true);
  });

  it('DSH-007 AC18: a match of a round after the next shows too once both its players are known', () => {
    const division = bracket(16, 1);
    Object.assign(division.rounds[0]!.matches[7]!, { status: 'in_play', winnerId: null });
    division.rounds[1]!.matches[3]!.playerB = null;
    for (const m of division.rounds[1]!.matches.slice(0, 2)) Object.assign(m, { status: 'completed', winnerId: m.playerA!.id });
    Object.assign(division.rounds[2]!.matches[0]!, { status: 'in_play', playerA: player(0), playerB: player(4) });
    expect(ids(division).at(-1)).toEqual({ left: ['r3m0'], right: ['r4m0'], finals: false, ahead: true });
  });

  it('DSH-007 AC18: matches that lead to the same match are never on two pages', () => {
    const division = bracket(16);
    // One first-round match is a bye: seven matches are left, and the pairs must stay together.
    division.rounds[0]!.matches.splice(1, 1);
    const parts = ids(division);
    expect(parts.flatMap((p) => p.left)).toHaveLength(7);
    expect(parts.map((p) => p.left.length)).toEqual([3, 4]);
    expect(new Set(parts.flatMap((p) => p.right)).size).toBe(parts.flatMap((p) => p.right).length);
  });
});

const show = (division: PublicBracketDivision, index = 0, live = new Map<string, LiveScore>()) => {
  const { container } = render(<ProjectorPlayoff division={division} parts={playoffParts(division)} index={index} live={live} />);
  return container.querySelector<HTMLElement>('.tv-playoff')!;
};
const card = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`article[data-match-id="${id}"]`)!;
const texts = (el: ParentNode, selector: string) => [...el.querySelectorAll(selector)].map((n) => n.textContent);

describe('DSH-007 AC18: the page', () => {
  it('DSH-007 AC18: the part, its round, the map with the part framed, and no podium yet', () => {
    const el = show(bracket(16), 1);
    expect(texts(el, '.tv-playoff-heading')).toEqual(['Osemfinále5–8 / 8', 'Štvrťfinále']);
    expect(el.querySelectorAll('article')).toHaveLength(6);
    const map = within(el).getByRole('img', { name: 'Prehľad pavúka pre 16 hráčov: Osemfinále, strana 2 / 2' });
    expect(map.querySelectorAll('rect[data-match-id]')).toHaveLength(15);
    const frame = map.querySelector('.tv-playoff-frame')!;
    const box = (id: string) => Number(map.querySelector(`rect[data-match-id="${id}"]`)!.getAttribute('y'));
    expect(Number(frame.getAttribute('y'))).toBeLessThan(box('r1m4'));
    expect(Number(frame.getAttribute('y'))).toBeGreaterThan(box('r1m3'));
    expect(texts(el, '.tv-playoff-map')[0]).toContain('Pavúk 16');
    expect(el.querySelector('.tv-playoff-podium')).toBeNull();
  });

  it('DSH-007 AC18: nothing on it can be pressed or typed into', () => {
    for (const division of [bracket(16), bracket(8, 1), bracket(2)]) {
      expect(show(division).querySelectorAll('button, a, input, select, [tabindex], [role="button"]')).toHaveLength(0);
      cleanup();
    }
  });

  it('DSH-007 AC18: a match in play has its table, the sets won, the live points, the set and the serve', () => {
    const division = bracket(16);
    Object.assign(division.rounds[0]!.matches[0]!, { status: 'in_play', tableLabel: '3' });
    const el = card(show(division, 0, new Map([['r1m0', { match: 'r1m0', sets: [1, 0], points: [7, 10], setIndex: 1, server: 'B', timeoutEndsAt: null }]])), 'r1m0');
    expect(texts(el, '.tv-playoff-table-number')).toEqual(['3']);
    expect(el.textContent).toContain('SET 2');
    expect(el.textContent).toContain('SET PREBIEHA');
    expect(el.getAttribute('aria-label')).toBe('Osemfinále: Jozef Hruška proti Peter Hruška');
    expect(texts(el, '.tv-playoff-won')).toEqual(['1', '0']);
    expect(texts(el, '.tv-playoff-points')).toEqual(['7', '10']);
    expect(el.querySelector('[data-slot="B"] .tv-playoff-serve')!.textContent).toBe('podáva');
    expect(el.querySelector('[data-slot="A"] .tv-playoff-serve')!.textContent).toBe('');
  });

  it('DSH-007 AC18: a finished match has the sets won, its set scores and no table; a walkover says so', () => {
    const division = bracket(16);
    const [first, second] = division.rounds[0]!.matches;
    Object.assign(first!, { status: 'completed', setsWonA: 3, setsWonB: 1, winnerId: 'p0', tableLabel: '3', sets: [{ pointsA: 11, pointsB: 7 }] });
    Object.assign(second!, { status: 'walkover', setsWonA: 3, setsWonB: 0, winnerId: 'p2' });
    const el = show(division);
    expect(texts(card(el, 'r1m0'), '.tv-playoff-points')).toEqual(['3', '1']);
    expect(texts(card(el, 'r1m0'), '.tv-playoff-sets')).toEqual(['11:7']);
    expect(card(el, 'r1m0').querySelector('.tv-playoff-table')).toBeNull();
    expect(card(el, 'r1m1').textContent).toContain('KONTUMÁCIA');
  });

  it('DSH-007 AC18: the last page has the final, the third-place match and the podium', () => {
    const division = bracket(8, 3);
    Object.assign(division.thirdPlace!, { status: 'completed', playerA: player(2), playerB: player(6), setsWonA: 3, setsWonB: 2, winnerId: 'p2' });
    const el = show(division);
    expect(texts(el, '.tv-playoff-heading')).toEqual(['Semifinále', 'Finále a o 3. miesto', 'Konečné poradie']);
    expect([...el.querySelectorAll('article')].map((a) => a.dataset.matchId)).toEqual(['r2m0', 'r2m1', 'r3m0', 'third']);
    expect(texts(el, '.tv-playoff-podium .tv-playoff-name')).toEqual(['Jozef Hruška', 'Tomáš Hruška', 'Martin Hruška']);
  });

  it('DSH-007 AC18, PRV-001: only the public names; a place not known yet says so', () => {
    const division = bracket(16);
    Object.assign(division.rounds[0]!.matches[0]!.playerA!, { age: 15, sex: 'M' });
    const el = show(division);
    expect(el.innerHTML).not.toMatch(/\bage\b|\bsex\b/);
    expect(texts(card(el, 'r2m0'), '.tv-playoff-name')).toEqual(['Neurčený hráč', 'Neurčený hráč']);
    expect(card(el, 'r2m0').textContent).toContain('ČAKÁ SA');
  });
});
