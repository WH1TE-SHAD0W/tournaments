// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { routeTree } from '../../../routeTree.gen';
import { SponsorsCard } from '../SponsorsCard';
import { publicSponsorsKey, type PublicSponsor } from '../public-sponsors';

// Synthetic sponsors only. The answers have the shape of GET /api/public/t/<id>/sponsors (SPN-004); the real server is
// behind the end-to-end spec (e2e/public-sponsors.spec.ts).
const PATH = '/api/public/t/t1/sponsors';
const sponsor = (id: string, name: string, changes: Partial<PublicSponsor> = {}): PublicSponsor => ({
  id, name, category: 'other', publicText: null, websiteUrl: null, logoUrl: null, cateringItem: null, thankYouText: null, ...changes,
});
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const answer = vi.fn<() => Promise<Response>>();
let asked: string[] = [];

beforeEach(() => {
  asked = [];
  answer.mockReset();
  window.history.replaceState(null, '', '/t/t1/tables');
  vi.stubGlobal('scrollTo', () => undefined);
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(raw, 'http://localhost').pathname;
    asked.push(path);
    if (path === PATH) return answer();
    if (path === '/api/public/tournaments/t1') return json(200, { id: 't1', name: 'Zimný turnaj', date: '2026-12-29', venue: 'Bratislava', status: 'running', archived: false });
    return json(404, { code: 'NOT_FOUND' });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
function renderCard() {
  const client = newClient();
  return { client, ...render(<QueryClientProvider client={client}><SponsorsCard /></QueryClientProvider>) };
}
const card = () => screen.findByRole('region', { name: 'Partneri turnaja' });

describe('SPN-007: the public sponsors card', () => {
  it('SPN-007 AC3, AC5: groups in the category order, a plural heading for several, with logo, name and text', async () => {
    answer.mockResolvedValue(json(200, { sponsors: [
      sponsor('m1', 'Kováčska dielňa', { category: 'main', logoUrl: '/api/public/t/t1/sponsors/m1/logo?v=abc', publicText: 'Kujeme od roku 1990' }),
      sponsor('c1', 'Pekáreň Kováč', { category: 'catering', cateringItem: 'Hot dog' }),
      sponsor('c2', 'Mäsiarstvo Horný', { category: 'catering', cateringItem: 'Klobása' }),
      sponsor('o1', 'Záhrada Balážová'),
      sponsor('o2', 'Sklo Tóth'),
    ] }));
    renderCard();
    const region = within(await card());
    expect(region.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Hlavný partner', 'Partneri občerstvenia', 'Partneri']);
    const main = within(region.getByRole('list', { name: 'Hlavný partner' }));
    expect(main.getByText('Kováčska dielňa')).toBeVisible();
    expect(main.getByText('Kujeme od roku 1990')).toBeVisible();
    expect(main.getByRole('presentation')).toHaveAttribute('src', '/api/public/t/t1/sponsors/m1/logo?v=abc');
    const catering = within(region.getByRole('list', { name: 'Partneri občerstvenia' }));
    expect(catering.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Pekáreň Kováč', 'Mäsiarstvo Horný']);
    expect(catering.queryByRole('presentation')).toBeNull();
  });

  it('SPN-007 AC5: every category has a singular and a plural heading', async () => {
    const four = ['main', 'catering', 'media', 'other'] as const;
    answer.mockResolvedValue(json(200, { sponsors: four.map((category) => sponsor(category, `Partner ${category}`, { category })) }));
    const { client } = renderCard();
    const headings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    await card();
    expect(headings()).toEqual(['Hlavný partner', 'Partner občerstvenia', 'Mediálny partner', 'Partner']);
    act(() => client.setQueryData(publicSponsorsKey('t1'), four.flatMap((category) => ['1', '2'].map((n) => sponsor(category + n, category + n, { category })))));
    await waitFor(() => expect(headings()).toEqual(['Hlavní partneri', 'Partneri občerstvenia', 'Mediálni partneri', 'Partneri']));
  });

  it('SPN-007 AC4, AC5: a website opens in a new tab with rel="noopener noreferrer"; without one nothing is clickable', async () => {
    answer.mockResolvedValue(json(200, { sponsors: [
      sponsor('o1', 'Pekáreň Kováč', { websiteUrl: 'https://pekaren-kovac.example/' }),
      sponsor('o2', 'Mäsiarstvo Horný'),
    ] }));
    renderCard();
    const region = within(await card());
    const link = region.getByRole('link');
    expect(link).toHaveAccessibleName('Pekáreň Kováč (otvorí sa v novej karte)');
    expect(link).toHaveAttribute('href', 'https://pekaren-kovac.example/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(region.queryByRole('button')).toBeNull();
  });

  it('SPN-007 AC5: a logo that does not load leaves the name', async () => {
    answer.mockResolvedValue(json(200, { sponsors: [sponsor('o1', 'Pekáreň Kováč', { logoUrl: '/api/public/t/t1/sponsors/o1/logo?v=abc' })] }));
    renderCard();
    const region = within(await card());
    fireEvent.error(region.getByRole('presentation'));
    expect(region.queryByRole('presentation')).toBeNull();
    expect(region.getByText('Pekáreň Kováč')).toBeVisible();
  });

  it('SPN-004 AC3, SPN-007 AC5: an open page asks again after a minute, and a failed answer keeps the last list', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      answer.mockImplementationOnce(async () => json(200, { sponsors: [sponsor('o1', 'Pekáreň Kováč')] }));
      answer.mockImplementationOnce(async () => json(200, { sponsors: [sponsor('o1', 'Pekáreň Nová')] }));
      answer.mockImplementation(async () => json(500, { code: 'INTERNAL_ERROR' }));
      renderCard();
      expect(await screen.findByText('Pekáreň Kováč')).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(await screen.findByText('Pekáreň Nová')).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(answer.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(screen.getByText('Pekáreň Nová')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['no sponsors (AC2)', () => json(200, { sponsors: [] })],
    ['a refusal (AC5)', () => json(500, { code: 'INTERNAL_ERROR' })],
    ['a broken answer (AC5)', () => json(200, {})],
  ])('SPN-007 AC2, AC5: nothing is shown while loading, nor after %s', async (_what, reply) => {
    let send = (_res: Response) => {};
    answer.mockReturnValue(new Promise((resolve) => { send = resolve; }));
    const { client, container } = renderCard();
    await waitFor(() => expect(asked).toContain(PATH));
    expect(container).toBeEmptyDOMElement();
    send(reply());
    await waitFor(() => expect(client.getQueryState(publicSponsorsKey('t1'))?.status).not.toBe('pending'));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('SPN-007: the pages with the card (the real route tree)', () => {
  const open = (path: string) => {
    window.history.replaceState(null, '', path);
    answer.mockImplementation(async () => json(200, { sponsors: [sponsor('o1', 'Pekáreň Kováč')] }));
    const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
    render(<QueryClientProvider client={newClient()}><RouterProvider router={router as never} /></QueryClientProvider>);
    return router;
  };

  it.each(['tables', 'matches', 'groups', 'playoffs', 'winners', 'register', 'register/confirmation'])('SPN-007 AC1, AC5: /t/<id>/%s ends with the card', async (page) => {
    open(`/t/t1/${page}`);
    const region = await card();
    // Last on the page: after everything else in the page's main part.
    const main = document.querySelector('main')!;
    const last = main.contains(region) ? main.lastElementChild!.lastElementChild : region;
    expect(last).toBe(region);
    expect(main.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_PRECEDING).toBe(0);
  });

  it.each(['player-view', 'player'])('SPN-007 AC5: /t/<id>/%s has no card and does not ask for the sponsors', async (page) => {
    open(`/t/t1/${page}`);
    await waitFor(() => expect(document.querySelector('main')).not.toBeNull());
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByRole('region', { name: 'Partneri turnaja' })).toBeNull();
    expect(asked).not.toContain(PATH);
  });

  it('SPN-007 AC5: leaving the Hráč tab for a page without the card never asks for the sponsors', async () => {
    const router = open('/t/t1/player-view');
    await screen.findByRole('navigation', { name: 'Pohľady prehľadu' });
    window.history.replaceState(null, '', '/');
    await act(async () => { await router.navigate({ to: '/' }); });
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Pohľady prehľadu' })).toBeNull());
    expect(asked.filter((path) => path.includes('sponsors'))).toEqual([]);
  });
});
