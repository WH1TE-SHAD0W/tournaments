// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { BracketPreviewScreen } from '../BracketPreviewScreen';
import type { BracketPreviewView, QualifiersView } from '../playoffs-api';
import { groupTiedView, player, previewFor, settledView, tiedView } from './fixtures';

interface Call {
  method: string;
  url: string;
  body?: unknown;
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Answer = () => Response | Promise<Response>;

/** A fake of the admin divisions and playoffs routes; answers can be replaced per test. */
function fakeServer(options: {
  divisions?: Answer;
  view?: QualifiersView;
  preview?: BracketPreviewView;
  qualifiers?: Answer[];
  confirm?: Answer;
  decider?: Answer;
} = {}) {
  const calls: Call[] = [];
  const state = { view: options.view ?? settledView(), preview: options.preview };
  const qualifierAnswers = [...(options.qualifiers ?? [])];
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return options.divisions ? options.divisions() : json(200, [{ id: 'div-a', name: 'Muži' }]);
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/qualifiers')) {
      const next = qualifierAnswers.shift();
      return next ? next() : json(200, state.view);
    }
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/bracket-preview')) return json(200, state.preview ?? previewFor(state.view));
    if (method === 'POST' && url.endsWith('/api/admin/playoffs/div-a/bracket')) {
      return options.confirm ? options.confirm() : json(201, { divisionId: 'div-a', mode: body.mode, stage: 'playoffs', matchIds: ['m-1'], readyMatchIds: [], dealtMatchIds: [] });
    }
    if (method === 'POST' && url.endsWith('/api/admin/playoffs/div-a/tie-decider')) {
      return options.decider ? options.decider() : json(200, { divisionId: 'div-a', decider: body.decider, matchIds: [], seed: 7, chosen: ['p-6'] });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls, state };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BracketPreviewScreen />
    </QueryClientProvider>,
  );
}

const confirmButton = () => screen.getByRole('button', { name: 'Potvrdiť pavúk' });
const tieNotice = () => screen.queryByRole('button', { name: /Zhoda o posledné miesto čaká na rozhodnutie/ });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BRK-002 item 2: the qualifiers and the cut line in the admin preview', () => {
  it('BRK-002 AC2: lists the qualifiers in seed order, each marked green with a text label, then the cut line', async () => {
    fakeServer();
    renderScreen();
    const list = await screen.findByRole('list', { name: 'Postupujúci a hranica postupu' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.querySelector('strong')?.textContent)).toEqual([
      'Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová',
    ]);
    for (const row of rows) {
      expect(row).toHaveAttribute('data-mark', 'through');
      expect(row).toHaveClass('bracket-through');
      // Colour is never the only signal: the row says it in text too.
      expect(within(row).getByText('Postupuje')).toBeInTheDocument();
    }
    const cut = screen.getByRole('separator', { name: 'Hranica postupu · postupujúci: 6' });
    expect(cut).toHaveClass('bracket-cut-line');
    // The cut line comes after the last qualifier.
    expect(list.compareDocumentPosition(cut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('BRK-002 AC2: players tied for the last spot are marked orange with a label, below the cut line', async () => {
    fakeServer({ view: tiedView() });
    renderScreen();
    const tied = await screen.findByRole('list', { name: 'Zhoda o posledné miesto' });
    const rows = within(tied).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toHaveAttribute('data-mark', 'tie');
      expect(row).toHaveClass('bracket-tied');
      expect(within(row).getByText('Zhoda o posledné miesto')).toBeInTheDocument();
    }
    expect(within(tied).getByText('Ján Varga')).toBeInTheDocument();
    expect(screen.getByText('Nerozhodnutá zhoda · voľné miesta: 1')).toBeInTheDocument();
    const cut = screen.getByRole('separator', { name: 'Hranica postupu · postupujúci: 5' });
    expect(cut.compareDocumentPosition(tied) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('BRK-002 AC2: the green and orange marks use the theme variables --success and --primary', () => {
    const css = readFileSync(resolve(__dirname, '../bracket-preview.css'), 'utf8');
    expect(css).toMatch(/\.bracket-through \{[^}]*var\(--success\)/);
    expect(css).toMatch(/\.bracket-cut-line::before, \.bracket-cut-line::after \{[^}]*var\(--success\)/);
    expect(css).toMatch(/\.bracket-tied \{[^}]*var\(--primary\)/);
  });
});

describe('BRK-003 item 1: the flashing notice opens the tie resolution', () => {
  it('BRK-003 AC1: shows the flashing notice while a tie for the last spot is open, and none without a tie', async () => {
    fakeServer({ view: tiedView() });
    renderScreen();
    const notice = await screen.findByRole('button', { name: /Zhoda o posledné miesto čaká na rozhodnutie/ });
    expect(notice).toHaveClass('bracket-tie-notice');
    cleanup();
    vi.unstubAllGlobals();
    fakeServer();
    renderScreen();
    await screen.findByRole('list', { name: 'Postupujúci a hranica postupu' });
    expect(tieNotice()).toBeNull();
  });

  it('BRK-003 AC1: the notice pulses and stops under prefers-reduced-motion', () => {
    const css = readFileSync(resolve(__dirname, '../bracket-preview.css'), 'utf8');
    expect(css).toMatch(/\.bracket-tie-notice \{[^}]*animation: bracket-tie-pulse/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.bracket-tie-notice \{ animation: none; \}/);
  });

  it('BRK-003 AC1: clicking the notice opens the resolution, focuses it and sends the chosen decider', async () => {
    const server = fakeServer({ view: tiedView() });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Zhoda o posledné miesto čaká na rozhodnutie/ }));
    const heading = await screen.findByRole('heading', { name: 'Rozhodnutie zhody' });
    await waitFor(() => expect(heading).toHaveFocus());
    const panel = heading.closest('section')!;
    expect(within(panel).getByText('Kritérium kategórie ich nerozdelilo. Vyberte, ako sa rozhodne o postupe.')).toBeInTheDocument();
    // RUL-010 item 1: the three deciders.
    expect(within(panel).getByRole('radio', { name: /Zápas o postup/ })).toBeInTheDocument();
    expect(within(panel).getByRole('radio', { name: /Minikolo každý s každým/ })).toBeInTheDocument();
    const draw = within(panel).getByRole('radio', { name: /Žreb/ });
    const submit = within(panel).getByRole('button', { name: 'Potvrdiť rozhodnutie' });
    expect(submit).toBeDisabled();
    fireEvent.click(draw);
    fireEvent.click(submit);
    await waitFor(() => expect(server.calls.some((c) => c.method === 'POST' && c.url.endsWith('/tie-decider'))).toBe(true));
    expect(server.calls.find((c) => c.url.endsWith('/tie-decider'))?.body).toEqual({ decider: 'draw' });
    expect(await screen.findByText('Rozhodnutie je uložené.')).toBeInTheDocument();
  });

  it('BRK-003 AC2: while a decider waits for its matches the panel says so and offers no choice', async () => {
    const view = tiedView();
    view.lastSpotTie!.decider = { kind: 'play_in', status: 'waiting', matchIds: ['m-9'], seed: null, chosen: null };
    fakeServer({ view });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Zhoda o posledné miesto čaká na rozhodnutie/ }));
    expect(await screen.findByText('Rozhodujúce zápasy sa hrajú (Zápas o postup). Postup sa určí po ich dohratí.')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByText('Čaká sa na výsledok rozhodujúcich zápasov o posledné miesto.')).toBeInTheDocument();
  });

  it('BRK-003 AC3: a settled draw is shown with its result', async () => {
    const view = tiedView();
    view.status = 'settled';
    view.lastSpotTie!.decider = { kind: 'draw', status: 'settled', matchIds: [], seed: 7, chosen: ['p-6'] };
    view.qualifiers = [...view.qualifiers, { ...view.lastSpotTie!.players[0]!, seed: 6, seedTo: 6, seedFinal: true, position: 3 }];
    view.cutLine.total = 6;
    fakeServer({ view });
    renderScreen();
    expect(await screen.findByText('Žreb o posledné miesto rozhodol: postupuje Zuzana Balážová.')).toBeInTheDocument();
    expect(tieNotice()).toBeNull();
  });

  it('BRK-003 AC2: Confirm is refused while the tie is open, and says why', async () => {
    fakeServer({ view: tiedView() });
    renderScreen();
    await screen.findByRole('list', { name: 'Zhoda o posledné miesto' });
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).toHaveAccessibleDescription('Najprv rozhodnite zhodu o posledné miesto.');
  });
});

describe('RUL-010 item 5: ties inside a group in the admin preview', () => {
  const groupNotice = () => screen.findByRole('button', { name: /Zhoda v skupine čaká na rozhodnutie: Skupina A, Skupina B/ });

  it('RUL-010 AC5, BRK-003 AC1: the notice names the groups, and each tie has its own choice, sent with its group', async () => {
    const server = fakeServer({ view: groupTiedView() });
    renderScreen();
    fireEvent.click(await groupNotice());
    const a = await screen.findByRole('group', { name: 'Skupina A' });
    const b = screen.getByRole('group', { name: 'Skupina B' });
    expect(within(a).getByText('Hráči v zhode · voľné miesta: 2')).toBeInTheDocument();
    expect(within(a).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(within(a).getByRole('radio', { name: /Minikolo/ }));
    // The choice of one tie does not touch the other.
    expect(within(b).getByRole('radio', { name: /Minikolo/ })).not.toBeChecked();
    expect(within(b).getByRole('button', { name: 'Potvrdiť rozhodnutie' })).toBeDisabled();
    fireEvent.click(within(a).getByRole('button', { name: 'Potvrdiť rozhodnutie' }));
    await screen.findByText('Rozhodnutie je uložené.');
    expect(server.calls.find((c) => c.url.endsWith('/tie-decider'))?.body).toEqual({ decider: 'mini_round_robin', groupId: 'g-a' });
  });

  it('RUL-010 AC5: a refusal is shown at the tie it was for', async () => {
    fakeServer({ view: groupTiedView(), decider: () => json(409, { code: 'INVALID_STATE' }) });
    renderScreen();
    fireEvent.click(await groupNotice());
    const b = await screen.findByRole('group', { name: 'Skupina B' });
    fireEvent.click(within(b).getByRole('radio', { name: /Žreb/ }));
    fireEvent.click(within(b).getByRole('button', { name: 'Potvrdiť rozhodnutie' }));
    expect(await within(b).findByRole('alert')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Skupina A' })).queryByRole('alert')).toBeNull();
  });

  it('RUL-010 AC5: a decider that waits for its matches does not hold up the other tie', async () => {
    const view = groupTiedView();
    view.groupTies[0]!.decider = { kind: 'play_in', status: 'waiting', matchIds: ['m-9'], seed: null, chosen: null };
    fakeServer({ view });
    renderScreen();
    fireEvent.click(await groupNotice());
    const b = await screen.findByRole('group', { name: 'Skupina B' });
    expect(within(b).queryByRole('radio')).toBeNull();
    expect(within(b).getByText('Rozhodujúce zápasy sa hrajú (Zápas o postup). Postup sa určí po ich dohratí.')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Skupina A' })).getAllByRole('radio')).toHaveLength(3);
    expect(confirmButton()).toHaveAccessibleDescription('Najprv treba rozhodnúť zhodu v skupine.');
  });

  it('BRK-002 AC2, BRK-003 AC1: the tied players carry the orange mark with a label until their tie is settled', async () => {
    fakeServer({ view: groupTiedView() });
    renderScreen();
    const rows = within(await screen.findByRole('list', { name: 'Zhoda o postup: Skupina A' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toHaveClass('bracket-tied');
      expect(within(row).getByText('Zhoda o postup')).toBeInTheDocument();
    }
  });

  it('BRK-003 AC3, RUL-010 AC5: a settled tie shows how it was decided and who goes through', async () => {
    const view = settledView();
    view.settledGroupTies = [{ groupId: 'g-a', groupName: 'Skupina A', players: [player(4), player(0), player(2)], decider: { kind: 'draw', status: 'settled', matchIds: [], seed: 7, chosen: ['p-5', 'p-1'] } }];
    fakeServer({ view });
    renderScreen();
    expect(await screen.findByText('Skupina A: o zhode rozhodol žreb. Postup: Martin Tóth, Jozef Horváth.')).toBeInTheDocument();
  });

  it('RUL-010 AC5: the draw is offered also while a tie waits for its decider', async () => {
    fakeServer({ view: { ...groupTiedView(), drawPending: true } });
    renderScreen();
    await groupNotice();
    expect(screen.getByRole('button', { name: 'Vylosovať nasadenie' })).toBeEnabled();
  });
});

describe('BRK-004: the bracket in both modes, the match counts and the confirmation', () => {
  it('BRK-004 AC1: opens in mode byes and switches to mode play-in', async () => {
    fakeServer();
    renderScreen();
    const byes = await screen.findByRole('button', { name: /Voľné žreby/ });
    expect(byes).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Voľný žreb: nasadenie 1, 2')).toBeInTheDocument();
    expect(screen.queryByText('PREDKOLO')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Predkolo/ }));
    expect(screen.getByRole('button', { name: /^Predkolo/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('PREDKOLO')).toBeInTheDocument();
    expect(screen.getByText('FINÁLE')).toBeInTheDocument();
    expect(screen.getByText('O 3. MIESTO')).toBeInTheDocument();
  });

  it('BRK-004 AC1 (#1054): the preview draws the same tournament sheet as the public bracket, with numbered draw positions, connectors and the third place under the final', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /^Predkolo/ }));
    const board = document.querySelector('.admin-bracket-board .sheet-board') as HTMLElement;
    expect(board).not.toBeNull();
    const matches = [...board.querySelectorAll<HTMLElement>('[data-testid^="bracket-match-"]')];
    const keys = matches.map((m) => m.dataset.testid!.replace('bracket-match-', ''));
    const third = keys.filter((k) => k.startsWith('T'));
    expect(third).toHaveLength(1);
    // Every match but the final and the third place feeds one connector into the next round's box.
    const connectors = board.querySelectorAll('svg path[data-from]');
    expect(connectors).toHaveLength(keys.length - 2);
    for (const c of connectors) expect(keys).toContain(c.getAttribute('data-to'));
    // Each match is a pair of square sheet boxes under its tag line.
    for (const m of matches) {
      expect(m).toHaveClass('sheet-pair');
      expect(m.querySelectorAll('.sheet-box')).toHaveLength(2);
      expect(m.querySelector('.admin-match-number')?.textContent).toMatch(/^(ZÁPAS \d+|O TITUL)$/);
    }
    // The draw positions run 1..N down the left, one per slot no match feeds.
    const draws = [...board.querySelectorAll<HTMLElement>('.sheet-draw')].map((d) => Number(d.textContent));
    expect(draws.length).toBeGreaterThan(0);
    expect(draws).toEqual(draws.map((_, i) => i + 1));
    // The third-place match sits in the footer under the final's column, not in a column of its own.
    const footer = board.querySelector<HTMLElement>('.admin-bracket-third')!;
    expect(within(footer).getByText('O 3. MIESTO')).toBeInTheDocument();
    expect(footer.querySelector(`[data-testid="bracket-match-${third[0]}"]`)).not.toBeNull();
    const columns = [...board.querySelectorAll<HTMLElement>('[role="group"]')].map((c) => c.getAttribute('aria-label'));
    expect(columns[0]).toBe('PREDKOLO');
    expect(columns.at(-1)).toBe('FINÁLE');
    expect(columns).not.toContain('O 3. MIESTO');
    expect(footer.style.marginLeft).toBe(board.querySelector<HTMLElement>('[role="group"]:last-of-type')!.style.left);
  });

  it('BRK-004 AC1 (#1054): in byes mode a seed with a bye stands in its round-2 box and the byes are still named under the board', async () => {
    fakeServer();
    renderScreen();
    await screen.findByRole('button', { name: /Voľné žreby/ });
    const board = document.querySelector('.admin-bracket-board .sheet-board') as HTMLElement;
    expect(board).not.toBeNull();
    expect(screen.getByText('Voľný žreb: nasadenie 1, 2')).toBeInTheDocument();
    const seeded = [...board.querySelectorAll<HTMLElement>('.admin-bracket-competitor b')].map((b) => b.textContent);
    expect(seeded).toContain('01');
    expect(seeded).toContain('02');
  });

  it('BRK-004 AC1: the match counts per player are hidden at first, then shown once with the note that both modes agree', async () => {
    fakeServer();
    renderScreen();
    const toggle = await screen.findByRole('button', { name: 'Zobraziť počet zápasov' });
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(toggle);
    const table = screen.getByRole('table', { name: 'Počet zápasov hráča' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['NAS.', 'HRÁČ', 'ZÁPASY']);
    const first = within(table).getAllByRole('row')[1]!;
    expect(within(first).getByText('Jozef Horváth')).toBeInTheDocument();
    // Seed 1 of six has a bye and then plays the semi-final and the final or the third-place match: always two.
    expect(first.lastElementChild).toHaveTextContent(/^2$/);
    expect(screen.getByText(/Počet zápasov je v oboch režimoch rovnaký\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skryť počet zápasov' }));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('BRK-004 AC1: shows a column per mode when the counts differ', async () => {
    const view = settledView();
    const preview = previewFor(view);
    preview.countsSameInBothModes = false;
    fakeServer({ view, preview });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Zobraziť počet zápasov' }));
    const table = screen.getByRole('table', { name: 'Počet zápasov hráča' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['NAS.', 'HRÁČ', 'VOĽNÉ ŽREBY', 'PREDKOLO']);
  });

  it('BRK-004 AC3: the admin chooses the mode and confirms in an in-app dialog; the mode and version are sent', async () => {
    const server = fakeServer();
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /^Predkolo/ }));
    fireEvent.click(confirmButton());
    const dialog = screen.getByRole('dialog', { name: 'Potvrdiť pavúk v režime Predkolo?' });
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.calls.find((c) => c.method === 'POST' && c.url.endsWith('/bracket'))?.body).toEqual({
      mode: 'play_in',
      version: '0123456789abcdef0123456789abcdef',
    });
    expect(await screen.findByText('Pavúk je potvrdený.')).toBeInTheDocument();
  });

  it('BRK-004 AC3: Cancel sends nothing', async () => {
    const server = fakeServer();
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Potvrdiť pavúk' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('BRK-004 AC3: a stale preview is refused with a text that asks to check it again', async () => {
    fakeServer({ confirm: () => json(409, { code: 'STALE_VERSION', field: 'version' }) });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Potvrdiť pavúk' }));
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť' }));
    expect(await screen.findByText('Postupujúci alebo nasadenie sa medzitým zmenili. Skontrolujte náhľad a potvrďte znova.')).toBeInTheDocument();
  });

  it('RUL-010 AC4: the notice of the seed draw fits level players of one group too: it names no groups', async () => {
    fakeServer({ view: { ...settledView(), status: 'seed_draw_pending' } });
    renderScreen();
    const notice = (await screen.findByRole('button', { name: 'Vylosovať nasadenie' })).closest('.bracket-seed-draw');
    expect(notice).toHaveTextContent('Hráči majú rovnaké poradie');
    expect(notice).not.toHaveTextContent('skupín');
  });

  it('BRK-004 AC3: Confirm is refused while the seeds wait for their draw, and offers the draw', async () => {
    const view = settledView();
    view.status = 'seed_draw_pending';
    fakeServer({ view });
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Vylosovať nasadenie' })).toBeEnabled();
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).toHaveAccessibleDescription('Najprv vylosujte nasadenie hráčov s rovnakým poradím.');
  });
});

describe('BRK-002, BRK-004: the states of the preview', () => {
  it('BRK-004 AC1: shows a loading state while the answers are on their way', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderScreen();
    expect(screen.getByRole('status')).toHaveTextContent('Načítavam náhľad pavúka…');
  });

  it('BRK-004 AC1: no division is an empty state', async () => {
    fakeServer({ divisions: () => json(200, []) });
    renderScreen();
    expect(await screen.findByText('Zatiaľ nie sú žiadne kategórie')).toBeInTheDocument();
  });

  it('BRK-002 AC2: a division without locked groups is an empty state', async () => {
    fakeServer({ view: { ...settledView(), status: 'no_groups', complete: false, qualifiers: [], cutLine: { total: 0, groups: [] } } });
    renderScreen();
    expect(await screen.findByText('Kategória nemá zamknuté skupiny')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potvrdiť pavúk' })).toBeNull();
  });

  it('BRK-002 AC2: an error never looks empty; Retry reads again', async () => {
    fakeServer({ qualifiers: [() => json(500, { code: 'INTERNAL_ERROR' })] });
    renderScreen();
    expect(await screen.findByText('Náhľad pavúka sa nepodarilo načítať')).toBeInTheDocument();
    expect(screen.queryByText('Kategória nemá zamknuté skupiny')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('list', { name: 'Postupujúci a hranica postupu' })).toBeInTheDocument();
  });

  it('BRK-002 AC2: while group matches are unfinished the result is provisional and cannot be confirmed', async () => {
    const view = { ...settledView(), status: 'provisional' as const, complete: false, unfinishedMatches: 4 };
    fakeServer({ view });
    renderScreen();
    expect(await screen.findByText('Predbežné poradie')).toBeInTheDocument();
    expect(screen.getByText('Nedohraté zápasy skupín: 4. Postupujúci a nasadenie sa ešte môžu zmeniť.')).toBeInTheDocument();
    expect(screen.getByText('PREDBEŽNÉ PORADIE')).toBeInTheDocument();
    expect(screen.getByText('Pavúk sa ukáže, keď budú postupujúci a ich nasadenie konečné.')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).toHaveAccessibleDescription('Pavúk sa dá potvrdiť až po dohratí všetkých zápasov skupín.');
  });

  it('BRK-004 AC3: a confirmed bracket says so and offers no confirmation', async () => {
    const view: QualifiersView = { ...settledView(), status: 'confirmed', qualifiers: [], cutLine: { total: 0, groups: [] } };
    fakeServer({ view });
    renderScreen();
    expect(await screen.findByText('Pavúk je potvrdený')).toBeInTheDocument();
    expect(screen.getByText('PAVÚK POTVRDENÝ')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potvrdiť pavúk' })).toBeNull();
  });
});
