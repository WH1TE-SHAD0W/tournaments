// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { liveKeys } from '@/lib/live';
import { PlayoffsTab } from '../PlayoffsTab';
import { fixture, okJson, renderTab } from '../../__tests__/tab-helpers';
import '@/lib/i18n';

const bracketGet = vi.fn();
const tablesGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        bracket: { $get: (...args: unknown[]) => bracketGet(...args) },
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
      },
    },
  },
}));

const P = {
  p1: { id: 'p1', name: 'Mária Kováčová' },
  p2: { id: 'p2', name: 'Peter Novák' },
  p3: { id: 'p3', name: 'Lucia Szabová' },
  p4: { id: 'p4', name: 'Zuzana Balážová' },
  p5: { id: 'p5', name: 'Martin Tóth' },
};

function bm(id: string, round: number, over: Record<string, unknown> = {}) {
  return {
    ...fixture({ id, stage: 'playoff', round, playerA: null, playerB: null }),
    nextMatchId: null,
    nextSlot: null,
    loserNextMatchId: null,
    loserNextSlot: null,
    ...over,
  };
}

/** Five qualifiers in byes mode (RUL-011): one round 1 match, two semi-finals (seeds 1, 2, 3 on byes), the final and the third-place match. */
function fullBracket(over: { r1?: Record<string, unknown>; s1?: Record<string, unknown>; extra?: Record<string, unknown> } = {}) {
  return okJson({
    divisions: [
      {
        id: 'd1',
        name: 'Ženy',
        stage: 'playoffs',
        rounds: [
          {
            round: 1,
            matches: [
              bm('r1', 1, {
                playerA: { ...P.p4, ...over.extra },
                playerB: P.p5,
                status: 'completed',
                sets: [{ pointsA: 11, pointsB: 7 }, { pointsA: 11, pointsB: 9 }],
                setsWonA: 2,
                setsWonB: 0,
                winnerId: 'p4',
                nextMatchId: 's1',
                nextSlot: 'B',
                ...over.r1,
              }),
            ],
          },
          {
            round: 2,
            matches: [
              bm('s1', 2, { playerA: P.p1, playerB: P.p4, status: 'in_play', tableLabel: '3', nextMatchId: 'f', nextSlot: 'A', loserNextMatchId: 't', loserNextSlot: 'A', ...over.s1 }),
              bm('s2', 2, { playerA: P.p2, playerB: P.p3, nextMatchId: 'f', nextSlot: 'B', loserNextMatchId: 't', loserNextSlot: 'B' }),
            ],
          },
          { round: 3, matches: [bm('f', 3)] },
        ],
        thirdPlace: bm('t', 3),
      },
      { id: 'd2', name: 'Muži 18–35', stage: 'group_stage', rounds: [], thirdPlace: null },
    ],
  });
}

beforeEach(() => {
  bracketGet.mockReset().mockResolvedValue(fullBracket());
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [{ id: 't1' }] }));
});

afterEach(() => {
  cleanup();
});

describe('DSH-005 AC1: one bracket per division, drawn as a diagram', () => {
  it('DSH-005 AC1: one diagram per division with a bracket; a division without one is not drawn', async () => {
    renderTab(<PlayoffsTab />);
    const sections = await screen.findAllByRole('region');
    expect(sections).toHaveLength(1);
    expect(within(sections[0]!).getByText('Ženy')).toBeTruthy();
    expect(within(sections[0]!).getByRole('heading', { name: 'Pavúk play-off' })).toBeTruthy();
    expect(screen.queryByText('Muži 18–35')).toBeNull();
  });

  it('DSH-005 AC1: rounds are columns in order, named back from the final, never a list of cards', async () => {
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    const columns = screen.getAllByRole('group');
    expect(columns.map((c) => c.getAttribute('aria-label'))).toEqual(['Štvrťfinále', 'Semifinále', 'Finále']);
    const left = (id: string) => parseFloat((container.querySelector(`[data-match-id="${id}"]`) as HTMLElement).style.left);
    expect(left('r1')).toBeLessThan(left('s1'));
    expect(left('s1')).toBe(left('s2'));
    expect(left('s1')).toBeLessThan(left('f'));
    expect(container.querySelector('.bracket-grid')).toBeNull();
  });

  it('DSH-005 AC1: a connector line runs from each match to the match its winner goes to', async () => {
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    const lines = [...container.querySelectorAll('.bracket-lines path[data-from]')].map(
      (p) => `${p.getAttribute('data-from')}>${p.getAttribute('data-to')}:${p.getAttribute('data-slot')}`,
    );
    expect(lines.sort()).toEqual(['r1>s1:B', 's1>f:A', 's2>f:B']);
    for (const path of container.querySelectorAll('.bracket-lines path[data-from]')) {
      expect(path.getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+H[\d.]+V[\d.]+H[\d.]+$/);
    }
    // #1053 AC1: each feeding pair gets its bracket, an elbow from both boxes (one per connector, never for the final).
    const pairs = [...container.querySelectorAll('.bracket-lines path.bracket-pair:not(.bracket-pair-path)')];
    expect(pairs).toHaveLength(3);
    for (const pair of pairs) expect(pair.getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+H[\d.]+V[\d.]+H[\d.]+$/);
  });

  it('DSH-005 AC1: names, set scores and the winner; a bye is marked; an open slot says so', async () => {
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    const r1 = container.querySelector('[data-match-id="r1"]') as HTMLElement;
    expect([...r1.querySelectorAll('.bracket-player')].map((p) => p.textContent)).toEqual(['Zuzana Balážová2', 'Martin Tóth0']);
    expect(r1.querySelector('.bracket-winner')?.textContent).toContain('Zuzana Balážová');
    expect(within(r1).getByText('KONEČNÝ VÝSLEDOK')).toBeTruthy();
    const s1 = container.querySelector('[data-match-id="s1"]') as HTMLElement;
    expect(within(s1).getByText('STÔL 3')).toBeTruthy();
    expect(s1.querySelector('[data-slot="A"] .bracket-bye')?.textContent).toBe('VOĽNÝ ŽREB');
    expect(s1.querySelector('[data-slot="B"] .bracket-bye')).toBeNull();
    const s2 = container.querySelector('[data-match-id="s2"]') as HTMLElement;
    expect(s2.querySelectorAll('.bracket-bye')).toHaveLength(2);
    const f = container.querySelector('[data-match-id="f"]') as HTMLElement;
    expect([...f.querySelectorAll('.bracket-player')].map((p) => p.textContent)).toEqual(['Neurčený hráč—', 'Neurčený hráč—']);
    expect(screen.getByText('Postupujúci hráči sa zaradia do ďalšieho kola')).toBeTruthy();
  });

  it('DSH-005 AC1: no bracket yet shows the empty state', async () => {
    bracketGet.mockResolvedValue(okJson({ divisions: [{ id: 'd1', name: 'Ženy', stage: 'group_stage', rounds: [], thirdPlace: null }] }));
    renderTab(<PlayoffsTab />);
    expect(await screen.findByText('Pavúk zatiaľ nie je')).toBeTruthy();
    expect(screen.getByText('Pavúk sa zobrazí, keď organizátori potvrdia play-off.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('DSH-005 AC1: while the bracket loads it says so', () => {
    bracketGet.mockReturnValue(new Promise(() => undefined));
    renderTab(<PlayoffsTab />);
    expect(screen.getByRole('status').textContent).toBe('Načítavame pavúka…');
  });

  it('DSH-005 AC1: a failed load is an error with a retry, never "no bracket yet"', async () => {
    bracketGet.mockRejectedValueOnce(new Error('down'));
    renderTab(<PlayoffsTab />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Pavúka sa nepodarilo načítať.');
    expect(screen.queryByText('Pavúk zatiaľ nie je')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('heading', { name: 'Pavúk play-off' })).toBeTruthy();
  });

  it('DSH-005 AC1: a server error status is an error too', async () => {
    bracketGet.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'internal' }) } as unknown as Response);
    renderTab(<PlayoffsTab />);
    expect((await screen.findByRole('alert')).textContent).toContain('Pavúka sa nepodarilo načítať.');
  });
});

describe('DSH-005 AC3: the third-place match is shown with the bracket', () => {
  it('DSH-005 AC3: the third-place match is drawn in the division, labelled, under the final column', async () => {
    const { container } = renderTab(<PlayoffsTab />);
    const section = (await screen.findAllByRole('region'))[0]!;
    const third = section.querySelector('[data-match-id="t"]') as HTMLElement;
    expect(third).toBeTruthy();
    expect(third.getAttribute('aria-label')).toBe('Zápas o 3. miesto');
    expect(within(section).getAllByText('Zápas o 3. miesto').length).toBeGreaterThan(0);
    const final = container.querySelector('[data-match-id="f"]') as HTMLElement;
    expect(parseFloat((third.parentElement as HTMLElement).style.marginLeft)).toBe(parseFloat(final.style.left));
    // it is not a round of its own and gets no winner line
    expect(screen.getAllByRole('group')).toHaveLength(3);
    expect(container.querySelector('.bracket-lines path[data-from="t"]')).toBeNull();
  });

  it('DSH-005 AC3: with no third-place match (3 qualifiers) none is drawn', async () => {
    bracketGet.mockResolvedValue(
      okJson({
        divisions: [
          {
            id: 'd1',
            name: 'Ženy',
            stage: 'playoffs',
            rounds: [
              { round: 1, matches: [bm('r1', 1, { playerA: P.p2, playerB: P.p3, nextMatchId: 'f', nextSlot: 'B' })] },
              { round: 2, matches: [bm('f', 2, { playerA: P.p1 })] },
            ],
            thirdPlace: null,
          },
        ],
      }),
    );
    renderTab(<PlayoffsTab />);
    await screen.findByRole('heading', { name: 'Pavúk play-off' });
    expect(screen.queryByText('Zápas o 3. miesto')).toBeNull();
  });
});

describe('DSH-001 AC2: the Playoffs tab updates live', () => {
  it('DSH-001 AC2: a bracket refresh (the live key) reads the bracket again and shows the winner moved on', async () => {
    const { queryClient, container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    bracketGet.mockResolvedValue(
      fullBracket({ s1: { status: 'completed', setsWonA: 3, setsWonB: 1, winnerId: 'p1', tableLabel: null } }),
    );
    // what refreshTargets does for a `bracket` event (lib/live/keys.ts)
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.bracket() });
    });
    await waitFor(() =>
      expect((container.querySelector('[data-match-id="s1"]') as HTMLElement).getAttribute('data-status')).toBe('completed'),
    );
    const s1 = container.querySelector('[data-match-id="s1"]') as HTMLElement;
    expect(s1.querySelector('.bracket-winner')?.textContent).toBe('Mária KováčováVOĽNÝ ŽREB3');
  });

  it('DSH-001 AC2: a score tap moves the sets of a match in play', async () => {
    const { queryClient, live, container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t1']));
    act(() =>
      queryClient.setQueryData(liveKeys.table('t1'), {
        seq: 3,
        score: { match: 's1', sets: [1, 0], points: [4, 2], server: 'A', setIndex: 1, timeoutEndsAt: null },
      }),
    );
    await waitFor(() =>
      expect(
        [...(container.querySelector('[data-match-id="s1"]') as HTMLElement).querySelectorAll('.bracket-player strong')].map(
          (s) => s.textContent,
        ),
      ).toEqual(['1', '0']),
    );
  });
});

describe('DSH-001 AC3 / PRV-001: the Playoffs tab shows names and never age or sex', () => {
  it('DSH-001 AC3: fields the public bracket must not carry never reach the screen', async () => {
    bracketGet.mockResolvedValue(fullBracket({ extra: { age: 15, sex: 'F', birthYear: 2011, email: 'x@example.test' } }));
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByText('Zuzana Balážová');
    const text = container.textContent ?? '';
    expect(text).not.toContain('15');
    expect(text).not.toContain('2011');
    expect(text).not.toContain('example.test');
    expect(text).not.toMatch(/\bF\b|Žena|Muž\b/);
  });
});

describe('DSH-005 AC1, AC3 (#1053): the bracket is drawn as a tournament sheet', () => {
  it('DSH-005 AC1: one square box per player slot with the full name and the sets won at the right', async () => {
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    const r1 = container.querySelector('[data-match-id="r1"]') as HTMLElement;
    const boxes = [...r1.querySelectorAll('.sheet-box')] as HTMLElement[];
    expect(boxes.map((b) => b.getAttribute('data-slot'))).toEqual(['A', 'B']);
    expect(boxes.map((b) => [b.querySelector('span')?.textContent, b.querySelector('strong')?.textContent])).toEqual([
      ['Zuzana Balážová', '2'],
      ['Martin Tóth', '0'],
    ]);
    // the two boxes of a later pair are apart, each level with the pair that feeds it
    const s1 = container.querySelector('[data-match-id="s1"]') as HTMLElement;
    const [a, b] = [...s1.querySelectorAll('.sheet-box')] as HTMLElement[];
    expect(parseFloat(b!.style.top) - parseFloat(a!.style.top)).toBeGreaterThan(26);
  });

  it('DSH-005 AC1: the draw numbers 1 to N run down the left of the entry slots', async () => {
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    const numbers = [...container.querySelectorAll('.sheet-draw')].map((n) => n.textContent);
    // five players: one round 1 match and three seeds on byes in the semi-finals
    expect(numbers).toEqual(['1', '2', '3', '4', '5']);
    const tops = [...container.querySelectorAll<HTMLElement>('.sheet-draw')].map((n) => parseFloat(n.style.top));
    expect([...tops].sort((x, y) => x - y)).toEqual(tops);
  });

  it('DSH-005 AC3: a podium under the final shows 1st to 3rd place, open until the final and the third-place match are final', async () => {
    const { container } = renderTab(<PlayoffsTab />);
    const section = (await screen.findAllByRole('region'))[0]!;
    const places = [...section.querySelectorAll('.bracket-podium-place')].map((p) => p.textContent);
    expect(places).toEqual(['1. miestoNeurčené', '2. miestoNeurčené', '3. miestoNeurčené']);
    expect(within(section).getByText('Konečné poradie')).toBeTruthy();
    const podium = section.querySelector('.bracket-podium') as HTMLElement;
    const final = container.querySelector('[data-match-id="f"]') as HTMLElement;
    expect(parseFloat(podium.style.marginLeft)).toBe(parseFloat(final.style.left));
    // the third-place match comes after the podium, at the bottom of the board
    const third = section.querySelector('.bracket-third') as HTMLElement;
    expect(podium.compareDocumentPosition(third) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('DSH-005 AC3: once the final and the third-place match are final the podium names the players', async () => {
    bracketGet.mockResolvedValue(
      okJson({
        divisions: [
          {
            id: 'd1',
            name: 'Ženy',
            stage: 'playoffs',
            rounds: [
              {
                round: 1,
                matches: [
                  bm('s1', 1, { playerA: P.p1, playerB: P.p2, status: 'completed', setsWonA: 3, setsWonB: 1, winnerId: 'p1', nextMatchId: 'f', nextSlot: 'A' }),
                  bm('s2', 1, { playerA: P.p3, playerB: P.p4, status: 'completed', setsWonA: 3, setsWonB: 0, winnerId: 'p3', nextMatchId: 'f', nextSlot: 'B' }),
                ],
              },
              { round: 2, matches: [bm('f', 2, { playerA: P.p1, playerB: P.p3, status: 'walkover', setsWonA: 0, setsWonB: 3, winnerId: 'p3' })] },
            ],
            thirdPlace: bm('t', 2, { playerA: P.p2, playerB: P.p4, status: 'retired', setsWonA: 1, setsWonB: 2, winnerId: 'p4' }),
          },
        ],
      }),
    );
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    expect([...container.querySelectorAll('.bracket-podium-place')].map((p) => p.textContent)).toEqual([
      '1. miestoLucia Szabová',
      '2. miestoMária Kováčová',
      '3. miestoZuzana Balážová',
    ]);
    expect(container.querySelectorAll('.bracket-podium-filled')).toHaveLength(3);
  });
});

describe('DSH-005 AC1 (#1053 AC7): the sheet uses the theme variables only, in dark and light', () => {
  it('DSH-005 AC1: no colour of its own in the bracket styles; lines, boxes and the path come from the theme', () => {
    for (const file of ['../playoffs.css', '../bracket-sheet.css']) {
      const css = readFileSync(resolve(__dirname, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|(?<![-\w])(white|black)(?![-\w])/i);
    }
    const sheet = readFileSync(resolve(__dirname, '../bracket-sheet.css'), 'utf8');
    expect(sheet).toMatch(/\.sheet-box \{[^}]*border: 1px solid var\(--border\)[^}]*border-radius: 0/);
    expect(sheet).toMatch(/path\.bracket-path,\s*\.sheet-board \.bracket-lines path\.bracket-pair-path \{[^}]*var\(--primary\)/);
  });
});
