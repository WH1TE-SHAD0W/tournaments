// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import skErrors from '@/locales/sk/errors.json';
import { SESSION_KEY } from '../../admin/session';
import { ExportsScreen } from '../ExportsScreen';
import { captureSaves, fakeServer, json } from './fake-server';

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <ExportsScreen />
    </QueryClientProvider>,
  );
  return client;
}

/** A division's card, found by its name, once its placings state has arrived. */
async function card(name: string) {
  const article = await screen.findByRole('article', { name });
  await waitFor(() => expect(within(article).queryByText('Zisťujem stav konečného poradia…')).not.toBeInTheDocument());
  return article;
}

describe('ADM-007: the exports screen', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('ADM-007 AC1: the matches CSV downloads from GET /api/admin/export/matches.csv under the server\'s file name', async () => {
    const { paths } = fakeServer();
    const { saved } = captureSaves();
    renderScreen();
    expect(screen.getByRole('heading', { name: 'Rozpis zápasov' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stiahnuť CSV' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(paths).toContain('/api/admin/export/matches.csv');
    expect(saved[0].filename).toBe('zapasy.csv');
    expect(await saved[0].blob.text()).toContain('Kategória;Fáza');
  });

  it('ADM-007 AC1: each division has its placings CSV, from GET /api/admin/export/divisions/:id/placings.csv', async () => {
    const { paths } = fakeServer();
    const { saved } = captureSaves();
    renderScreen();
    const zeny = await card('Ženy');
    expect(within(zeny).getByText('CSV · PDF')).toBeInTheDocument();
    fireEvent.click(within(zeny).getByRole('button', { name: 'Stiahnuť umiestnenia CSV: Ženy' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(paths).toContain('/api/admin/export/divisions/d-zeny/placings.csv');
    expect(saved[0].filename).toBe('umiestnenia-zeny.csv');
    expect(await saved[0].blob.text()).toContain('Kategória;Umiestnenie;Meno');
  });

  it('ADM-007 AC2: each division has its results PDF, from GET /api/admin/export/divisions/:id/results.pdf', async () => {
    const { paths } = fakeServer();
    const { saved } = captureSaves();
    renderScreen();
    const zeny = await card('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Stiahnuť výsledky PDF: Ženy' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(paths).toContain('/api/admin/export/divisions/d-zeny/results.pdf');
    expect(saved[0].filename).toBe('vysledky-zeny.pdf');
    expect(saved[0].blob.type).toBe('application/pdf');
  });

  it('ADM-007 AC1, AC2: a division without final placings says so and offers no file', async () => {
    const { paths } = fakeServer();
    captureSaves();
    renderScreen();
    const muzi = await card('Muži 18–35');
    expect(
      within(muzi).getByText('Konečné poradie zatiaľ nie je určené. Súbory budú k dispozícii po finále a zápase o 3. miesto.'),
    ).toBeInTheDocument();
    expect(within(muzi).getByRole('button', { name: 'Stiahnuť umiestnenia CSV: Muži 18–35' })).toBeDisabled();
    expect(within(muzi).getByRole('button', { name: 'Stiahnuť výsledky PDF: Muži 18–35' })).toBeDisabled();
    expect(paths.some((p) => p.startsWith('/api/admin/export/divisions/d-muzi'))).toBe(false);
    // The ready division's card says its placings are fixed.
    const zeny = await card('Ženy');
    expect(within(zeny).getByText(/Konečné poradie je určené/)).toBeInTheDocument();
    expect(within(zeny).getByRole('button', { name: 'Stiahnuť umiestnenia CSV: Ženy' })).toBeEnabled();
  });

  it('ADM-007 AC1: a 409 INVALID_STATE shows the screen\'s Slovak text for that code', async () => {
    fakeServer({ '/api/admin/export/divisions/d-zeny/placings.csv': () => json(409, { code: 'INVALID_STATE', field: 'placings' }) });
    const { saved } = captureSaves();
    renderScreen();
    const zeny = await card('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Stiahnuť umiestnenia CSV: Ženy' }));
    expect(await within(zeny).findByRole('alert')).toHaveTextContent('Konečné poradie tejto kategórie ešte nie je určené.');
    expect(saved).toHaveLength(0);
  });

  it('ADM-007 AC2: a 404 and a server error show their Slovak texts, never the server\'s words', async () => {
    fakeServer({
      '/api/admin/export/divisions/d-zeny/results.pdf': () => json(404, { code: 'NOT_FOUND' }),
      '/api/admin/export/matches.csv': () => json(500, { code: 'INTERNAL_ERROR', message: 'stack trace' }),
    });
    captureSaves();
    renderScreen();
    const zeny = await card('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Stiahnuť výsledky PDF: Ženy' }));
    expect(await within(zeny).findByRole('alert')).toHaveTextContent('Kategória sa nenašla. Obnovte stránku.');

    const matches = screen.getByRole('heading', { name: 'Rozpis zápasov' }).closest('article')!;
    fireEvent.click(within(matches as HTMLElement).getByRole('button', { name: 'Stiahnuť CSV' }));
    const alert = await within(matches as HTMLElement).findByRole('alert');
    expect(alert).toHaveTextContent(skErrors.INTERNAL_ERROR);
    expect(alert).not.toHaveTextContent('stack trace');
  });

  it('ADM-007 AC1: a lost connection shows the network text', async () => {
    fakeServer({
      '/api/admin/export/matches.csv': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    captureSaves();
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Stiahnuť CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Spojenie so serverom zlyhalo. Skúste to znova.');
  });

  it('ADM-007 AC3: the screen offers no players, issues or audit file (names and results only)', async () => {
    fakeServer();
    captureSaves();
    renderScreen();
    await card('Ženy');
    expect(screen.queryByText('Zoznam hráčov')).not.toBeInTheDocument();
    expect(screen.queryByText('Hlásenia')).not.toBeInTheDocument();
    expect(screen.queryByText('Záznam zmien')).not.toBeInTheDocument();
    expect(screen.getByText('Súbory vytvára server z údajov v databáze. Obsahujú iba mená a výsledky.')).toBeInTheDocument();
  });

  it('ADM-007 AC1: no divisions yet shows the empty state; a failed list shows an error with a retry', async () => {
    fakeServer({ '/api/admin/divisions': () => json(200, []) });
    captureSaves();
    renderScreen();
    expect(await screen.findByText('Zatiaľ nie sú žiadne kategórie')).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();

    let fail = true;
    fakeServer({ '/api/admin/divisions': () => (fail ? json(500, { code: 'INTERNAL_ERROR' }) : json(200, [])) });
    renderScreen();
    expect(await screen.findByText('Kategórie sa nepodarilo načítať')).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByText('Zatiaľ nie sú žiadne kategórie')).toBeInTheDocument();
  });

  it('ADM-007 AC1: a placings state that fails to load is shown on its card with a retry, and the files stay off', async () => {
    let fail = true;
    fakeServer({
      '/api/admin/playoffs/d-zeny/placings': () =>
        fail ? json(500, { code: 'INTERNAL_ERROR' }) : json(200, { status: 'completed', placings: [] }),
    });
    captureSaves();
    renderScreen();
    const zeny = await card('Ženy');
    expect(within(zeny).getByRole('alert')).toHaveTextContent('Stav konečného poradia sa nepodarilo načítať.');
    expect(within(zeny).getByRole('button', { name: 'Stiahnuť umiestnenia CSV: Ženy' })).toBeDisabled();
    fail = false;
    fireEvent.click(within(zeny).getByRole('button', { name: 'Skúsiť znova' }));
    await waitFor(() => expect(within(zeny).getByRole('button', { name: 'Stiahnuť umiestnenia CSV: Ženy' })).toBeEnabled());
  });

  it('ADM-001 item 2: a 401 on a download sends the admin back to sign-in (the session guard is told)', async () => {
    fakeServer({ '/api/admin/export/matches.csv': () => json(401, { code: 'UNAUTHORIZED' }) });
    captureSaves();
    const client = renderScreen();
    // A mounted guard has its session query in the cache (session.ts reports only then).
    client.setQueryData(SESSION_KEY, 'signed-in');
    fireEvent.click(screen.getByRole('button', { name: 'Stiahnuť CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(skErrors.UNAUTHORIZED);
    expect(client.getQueryData(SESSION_KEY)).toBe('signed-out');
  });
});
