// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { BracketPreviewScreen } from '../BracketPreviewScreen';
import { FinalPlacingsPanel } from '../FinalPlacingsPanel';
import type { FinalPlacingsView, QualifiersView } from '../playoffs-api';
import { settledView } from './fixtures';

// Synthetic names from docs/05-slovak.md; no real player data.
const PLACED = [
  { place: 1, playerId: 'p-3', name: 'Peter Novák' },
  { place: 2, playerId: 'p-1', name: 'Jozef Horváth' },
  { place: 3, playerId: 'p-2', name: 'Mária Kováčová' },
  { place: 4, playerId: 'p-4', name: 'Lucia Szabová' },
];

const base: FinalPlacingsView = {
  divisionId: 'div-a', stage: 'playoffs', status: 'waiting', reason: 'final_not_decided', canComplete: false, version: null, placings: [],
};
const waiting = (reason: string): FinalPlacingsView => ({ ...base, reason });
const fixed = (n = 4): FinalPlacingsView => ({
  ...base, status: 'fixed', reason: null, canComplete: true, version: 'v-1', placings: PLACED.slice(0, n),
});
const completed = (): FinalPlacingsView => ({ ...base, stage: 'completed', status: 'completed', reason: null, placings: PLACED });

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Answer = () => Response | Promise<Response>;
interface Call {
  method: string;
  url: string;
  body?: unknown;
  requestId: string | null;
}

/** A fake of the admin placings and complete routes (and the bracket screen's reads for the mount test). */
function fakeServer(options: { placings?: Answer[]; complete?: Answer[]; qualifiers?: QualifiersView } = {}) {
  const calls: Call[] = [];
  const placingsAnswers = [...(options.placings ?? [])];
  const completeAnswers = [...(options.complete ?? [])];
  let last: Answer = () => json(200, fixed());
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/placings')) {
      const next = placingsAnswers.shift();
      if (next) last = next;
      return last();
    }
    if (method === 'POST' && url.endsWith('/api/admin/playoffs/div-a/complete')) {
      const next = completeAnswers.shift();
      if (!next) throw new Error('no complete answer');
      return next();
    }
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/qualifiers')) return json(200, options.qualifiers ?? settledView());
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/bracket-preview')) {
      return json(200, {
        divisionId: 'div-a', status: 'confirmed', canConfirm: false, blocker: 'confirmed', defaultMode: 'byes', version: null,
        qualifiers: [], countsSameInBothModes: null, players: [], brackets: null,
      });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls };
}

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FinalPlacingsPanel divisionId="div-a" divisionName="Muži" />
    </QueryClientProvider>,
  );
}

const completeButton = () => screen.getByRole('button', { name: 'Dokončiť kategóriu' });
const placingsGets = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.url.endsWith('/placings')).length;
const completePosts = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/complete'));

async function openAndSubmit() {
  await waitFor(() => expect(completeButton()).toBeEnabled());
  fireEvent.click(completeButton());
  const dialog = await screen.findByRole('dialog', { name: 'Dokončiť kategóriu Muži?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Dokončiť' }));
  return dialog;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BRK-006 item 1: the final placings', () => {
  it('BRK-006 AC1: while the final is undecided the placings are not shown and the division cannot be completed', async () => {
    fakeServer({ placings: [() => json(200, waiting('final_not_decided'))] });
    renderPanel();
    expect(await screen.findByText('Finále ešte nie je dohraté. Umiestnenia sa určia po jeho skončení.')).toBeInTheDocument();
    expect(screen.getByText('ČAKÁ NA VÝSLEDKY')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Umiestnenia kategórie' })).not.toBeInTheDocument();
    expect(completeButton()).toBeDisabled();
    expect(completeButton()).toHaveAccessibleDescription('Kategóriu možno dokončiť až po dohratí finále a zápasu o 3. miesto.');
  });

  it('BRK-006 AC1: while the third-place match is undecided it says so', async () => {
    fakeServer({ placings: [() => json(200, waiting('third_place_not_decided'))] });
    renderPanel();
    expect(await screen.findByText('Zápas o 3. miesto ešte nie je dohratý. Umiestnenia sa určia po jeho skončení.')).toBeInTheDocument();
    expect(completeButton()).toBeDisabled();
  });

  it('BRK-006 AC1: with the final and the third-place match decided, places 1 to 4 are shown in order with full names', async () => {
    fakeServer({ placings: [() => json(200, fixed(4))] });
    renderPanel();
    const list = await screen.findByRole('list', { name: 'Umiestnenia kategórie' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-place'))).toEqual(['1', '2', '3', '4']);
    expect(rows[0]).toHaveTextContent('Peter Novák');
    expect(rows[0]).toHaveTextContent('1. miesto');
    expect(rows[3]).toHaveTextContent('Lucia Szabová');
    expect(rows[3]).toHaveTextContent('4. miesto');
    expect(screen.getByText('UMIESTNENIA SÚ URČENÉ')).toBeInTheDocument();
    expect(screen.queryByText(/4\. miesto sa neudeľuje/)).not.toBeInTheDocument();
    expect(completeButton()).toBeEnabled();
  });

  it('BRK-006 AC1 Default: without a third-place match there are places 1 to 3 and the note says nobody is 4th', async () => {
    fakeServer({ placings: [() => json(200, fixed(3))] });
    renderPanel();
    const list = await screen.findByRole('list', { name: 'Umiestnenia kategórie' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Bez zápasu o 3. miesto: 3. miesto má porazený zápasu pred finále, 4. miesto sa neudeľuje.')).toBeInTheDocument();
    expect(completeButton()).toBeEnabled();
  });

  it('BRK-006 AC1 Default: with only a final there are places 1 and 2', async () => {
    fakeServer({ placings: [() => json(200, fixed(2))] });
    renderPanel();
    const list = await screen.findByRole('list', { name: 'Umiestnenia kategórie' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Hralo sa len finále: udeľuje sa 1. a 2. miesto.')).toBeInTheDocument();
  });

  it('BRK-006 AC1: a completed division shows its places and offers no completion', async () => {
    fakeServer({ placings: [() => json(200, completed())] });
    renderPanel();
    expect(await screen.findByRole('list', { name: 'Umiestnenia kategórie' })).toBeInTheDocument();
    expect(screen.getByText('Kategória je dokončená')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dokončiť kategóriu' })).not.toBeInTheDocument();
  });

  it('BRK-006 AC1: a failed load says so with a retry and never looks like "not decided"', async () => {
    fakeServer({ placings: [() => json(500, { code: 'INTERNAL_ERROR' }), () => json(200, fixed())] });
    renderPanel();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Umiestnenia sa nepodarilo načítať');
    expect(screen.queryByText(/ešte nie je dohraté|ešte nie sú určené\.$/)).not.toBeInTheDocument();
    expect(screen.queryByText('ČAKÁ NA VÝSLEDKY')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dokončiť kategóriu' })).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('list', { name: 'Umiestnenia kategórie' })).toBeInTheDocument();
  });

  it('BRK-006 AC1: a broken answer is an error, not an empty list', async () => {
    fakeServer({ placings: [() => json(200, { divisionId: 'div-a' })] });
    renderPanel();
    expect(await screen.findByRole('alert')).toHaveTextContent('Umiestnenia sa nepodarilo načítať');
  });
});

describe('BRK-006 item 1: completing the division', () => {
  it('BRK-006 AC1: the in-app dialog starts on Cancel, and Cancel sends nothing', async () => {
    const { calls } = fakeServer();
    renderPanel();
    await waitFor(() => expect(completeButton()).toBeEnabled());
    fireEvent.click(completeButton());
    const dialog = await screen.findByRole('dialog', { name: 'Dokončiť kategóriu Muži?' });
    expect(dialog).toHaveTextContent('Umiestnenia 1 až 4 sa uzavrú');
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(completePosts(calls)).toHaveLength(0);
  });

  it('BRK-006 AC1: completing sends the version with a request id, then refreshes and shows the division completed', async () => {
    const { calls } = fakeServer({
      placings: [() => json(200, fixed()), () => json(200, completed())],
      complete: [() => json(200, completed())],
    });
    renderPanel();
    await openAndSubmit();
    expect(await screen.findByText('Kategória Muži je dokončená.')).toBeInTheDocument();
    const [post] = completePosts(calls);
    expect(post?.body).toEqual({ version: 'v-1' });
    expect(post?.requestId).toBeTruthy();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Kategória je dokončená')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dokončiť kategóriu' })).not.toBeInTheDocument();
    await waitFor(() => expect(placingsGets(calls)).toBeGreaterThanOrEqual(2));
  });

  it('BRK-006 AC1: a stale version says a result changed and loads the placings again', async () => {
    const { calls } = fakeServer({ complete: [() => json(409, { code: 'STALE_VERSION', field: 'version' })] });
    renderPanel();
    await openAndSubmit();
    expect(await screen.findByText('Výsledok pavúka sa medzitým zmenil. Skontrolujte umiestnenia a dokončite znova.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(placingsGets(calls)).toBe(2));
  });

  it.each([
    [{ code: 'INVALID_STATE', field: 'third_place_not_decided' }, 409, 'Zápas o 3. miesto ešte nie je dohratý. Umiestnenia sa určia po jeho skončení.'],
    [{ code: 'INVALID_STATE', field: 'stage' }, 409, 'Kategória nie je v play-off alebo je už dokončená. Obnovte stránku.'],
    [{ code: 'NOT_FOUND' }, 404, 'Kategória sa nenašla. Obnovte stránku.'],
    [{ code: 'INTERNAL_ERROR' }, 500, 'Nastala neočakávaná chyba'],
  ])('BRK-006 AC1: a refusal %j is shown in Slovak by its code', async (body, status, text) => {
    fakeServer({ complete: [() => json(status, body)] });
    renderPanel();
    await openAndSubmit();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('BRK-006 AC1: a lost answer keeps the dialog open and the retry reuses the request id', async () => {
    const { calls } = fakeServer({
      complete: [() => Promise.reject(new TypeError('Failed to fetch')), () => json(200, completed())],
    });
    renderPanel();
    const dialog = await openAndSubmit();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Server neodpovedal. Skúste to znova.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dokončiť' }));
    expect(await screen.findByText('Kategória Muži je dokončená.')).toBeInTheDocument();
    const posts = completePosts(calls);
    expect(posts).toHaveLength(2);
    expect(posts[1]?.requestId).toBe(posts[0]?.requestId);
  });
});

describe('BRK-006 item 1: on the bracket screen', () => {
  it('BRK-006 AC1: the placings follow a confirmed bracket and are not loaded before it', async () => {
    const confirmedView: QualifiersView = { ...settledView(), status: 'confirmed', qualifiers: [], cutLine: { total: 0, groups: [] } };
    fakeServer({ qualifiers: confirmedView, placings: [() => json(200, fixed())] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <BracketPreviewScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('list', { name: 'Umiestnenia kategórie' })).toBeInTheDocument();
    const region = screen.getByRole('region', { name: 'Konečné umiestnenia' });
    expect(within(region).getByText('MUŽI · KONEČNÉ PORADIE')).toBeInTheDocument();
    cleanup();

    const { calls } = fakeServer();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <BracketPreviewScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('list', { name: 'Postupujúci a hranica postupu' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Konečné umiestnenia' })).not.toBeInTheDocument();
    expect(placingsGets(calls)).toBe(0);
  });
});
