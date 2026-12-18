// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { ExportsScreen } from '../ExportsScreen';
import { fakeServer, json } from './fake-server';

const CARD = 'Údaje hráčov po turnaji';
const STATUS = '/api/admin/players/event-data';
const REMOVE = '/api/admin/players/event-data/remove';

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <ExportsScreen />
    </QueryClientProvider>,
  );
}

async function card() {
  const article = await screen.findByRole('article', { name: CARD });
  await waitFor(() => expect(within(article).queryByText('Zisťujem stav údajov hráčov…')).not.toBeInTheDocument());
  return article;
}

/** The fake server with the removal offered, recording the body of every removal request. */
function offered(removal: () => Response = () => json(200, { players: 3, auditEntries: 5, storedReplies: 1 })) {
  let left = 3;
  const bodies: unknown[] = [];
  const server = fakeServer({
    [STATUS]: () => json(200, { available: true, reason: null, playersWithData: left }),
    [REMOVE]: () => {
      const res = removal();
      if (res.ok) left = 0;
      return res;
    },
  });
  const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
  const wrapped = fetchMock.getMockImplementation()! as (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  fetchMock.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (new URL(raw, 'http://localhost').pathname === REMOVE) {
      const text = input instanceof Request ? await input.clone().text() : String(init?.body ?? '');
      bodies.push(JSON.parse(text));
    }
    return wrapped(input, init);
  });
  return { ...server, bodies };
}

describe('PRV-003 (#443): removing age, sex, phone and email after the event', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('PRV-003 AC1: while the tournament runs the card says why and its button is off', async () => {
    const { paths } = fakeServer();
    renderScreen();
    const article = await card();
    expect(within(article).getByText('Odstrániť ich bude možné až po ukončení turnaja.')).toBeInTheDocument();
    expect(within(article).getByRole('button', { name: 'Odstrániť údaje' })).toBeDisabled();
    expect(paths).toContain(STATUS);
    expect(paths).not.toContain(REMOVE);
  });

  it('PRV-003 AC1: a division still in play keeps the button off', async () => {
    fakeServer({ [STATUS]: () => json(200, { available: false, reason: 'divisions_not_completed', playersWithData: 4 }) });
    renderScreen();
    const article = await card();
    expect(within(article).getByText('Odstrániť ich bude možné, keď budú ukončené všetky kategórie.')).toBeInTheDocument();
    expect(within(article).getByRole('button', { name: 'Odstrániť údaje' })).toBeDisabled();
  });

  it('PRV-003 AC1: once offered, the button only opens the confirmation; Cancel sends nothing', async () => {
    const { paths } = offered();
    renderScreen();
    const article = await card();
    expect(within(article).getByText('Tieto údaje majú uložené 3 hráči.')).toBeInTheDocument();
    fireEvent.click(within(article).getByRole('button', { name: 'Odstrániť údaje' }));
    const dialog = screen.getByRole('dialog', { name: 'Odstrániť vek, pohlavie, telefón a e-mail všetkých hráčov?' });
    expect(within(dialog).getByText('Odstránenie sa nedá vrátiť späť.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Mená, zápasy, tabuľky, pavúk a umiestnenia zostanú/)).toBeInTheDocument();
    // The safe default has the focus.
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(within(article).getByRole('button', { name: 'Odstrániť údaje' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(paths).not.toContain(REMOVE);
  });

  it('PRV-003 AC1: confirmed, it sends { confirm: true } and shows the count; the card then has nothing left to remove', async () => {
    const { bodies } = offered();
    renderScreen();
    const article = await card();
    fireEvent.click(within(article).getByRole('button', { name: 'Odstrániť údaje' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť údaje' }));
    expect(await within(article).findByText('Údaje sú odstránené: 3 hráči.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(bodies).toEqual([{ confirm: true }]);
    expect(await within(article).findByText('Žiadny hráč už nemá uložený vek, pohlavie, telefón ani e-mail.')).toBeInTheDocument();
    expect(within(article).getByRole('button', { name: 'Odstrániť údaje' })).toBeDisabled();
  });

  it('PRV-003 AC1: a refusal (409) keeps the dialog open with the reason and says nothing changed', async () => {
    offered(() => json(409, { code: 'INVALID_STATE', field: 'divisions' }));
    renderScreen();
    const article = await card();
    fireEvent.click(within(article).getByRole('button', { name: 'Odstrániť údaje' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Odstrániť údaje' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Údaje neboli odstránené. Turnaj alebo niektorá kategória ešte nie je ukončená. Nič sa nezmenilo.',
    );
  });

  it('PRV-003 AC1: with no answer the dialog does not claim nothing changed, and the request can be sent again', async () => {
    offered(() => json(502, { code: 'INTERNAL_ERROR' }));
    renderScreen();
    const article = await card();
    fireEvent.click(within(article).getByRole('button', { name: 'Odstrániť údaje' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Odstrániť údaje' }));
    const alert = await within(dialog).findByRole('alert', {}, { timeout: 15_000 });
    expect(alert).toHaveTextContent('Nie je isté, či sa údaje odstránili');
    expect(alert).not.toHaveTextContent('Nič sa nezmenilo');
    expect(within(dialog).getByRole('button', { name: 'Odstrániť údaje' })).toBeEnabled();
  }, 20_000);

  it('PRV-003 AC2: the card says names and results stay, and shows no player data', async () => {
    offered();
    renderScreen();
    const article = await card();
    expect(within(article).getByText('Po turnaji sa odstráni vek, pohlavie, telefón a e-mail všetkých hráčov. Mená a výsledky zostanú.')).toBeInTheDocument();
    expect(article.textContent).not.toMatch(/@|\+421/);
  });
});
