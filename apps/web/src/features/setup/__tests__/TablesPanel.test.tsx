// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { TablesPanel } from '../TablesPanel';
import { tablesKey } from '../tables-api';

// Synthetic table labels and ids only. The fake answers the way the server's /api/admin/tables routes do, and a test
// can replace any answer with a refusal (`override`) or a lost answer ('network').
interface Row { id: string; tournamentId: string; label: string; status: 'free' | 'in_play' | 'out_of_service'; eventSeq: number }
interface Seen { method: string; path: string; requestId: string | null; body: unknown }
type Override = (seen: Seen, rows: Row[]) => Response | 'network' | null;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refusal = (status: number, code: string, field?: string) => json(status, field ? { code, field } : { code });
const row = (id: string, label: string, status: Row['status'] = 'free'): Row => ({ id, tournamentId: 'current', label, status, eventSeq: 0 });

function fakeTables(initial: Row[], override?: Override) {
  const rows = [...initial];
  const seen: Seen[] = [];
  let made = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, 'http://localhost');
      if (!url.pathname.startsWith('/api/admin/tables')) return json(404, { code: 'NOT_FOUND' });
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
      const entry: Seen = { method, path: url.pathname, requestId: new Headers(init?.headers).get('X-Request-ID'), body };
      seen.push(entry);
      const forced = override?.(entry, rows);
      if (forced === 'network') throw new TypeError('network down');
      if (forced) return forced;
      if (method === 'GET') return json(200, rows);
      if (method === 'POST') {
        if (rows.length >= 10) return refusal(400, 'VALIDATION_ERROR', 'tableCount');
        const created = row(`new-${++made}`, (body as { label: string }).label);
        rows.push(created);
        return json(201, created);
      }
      const id = url.pathname.split('/').pop() ?? '';
      const index = rows.findIndex((r) => r.id === id);
      if (index < 0) return refusal(404, 'NOT_FOUND');
      if (method === 'PATCH') {
        rows[index] = { ...rows[index], label: (body as { label: string }).label };
        return json(200, rows[index]);
      }
      if (rows.length <= 4) return refusal(400, 'VALIDATION_ERROR', 'tableCount');
      rows.splice(index, 1);
      return json(200, { success: true });
    }),
  );
  return { seen, rows };
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TablesPanel />
    </QueryClientProvider>,
  );
  return client;
}

const labelInputs = () => screen.queryAllByLabelText(/NÁZOV STOLA/).map((el) => (el as HTMLInputElement).value);
const fourTables = () => [row('t1', 'Stôl 1'), row('t2', 'Stôl 2'), row('t3', 'Stôl 3'), row('t4', 'Stôl 4')];
const tenTables = () => Array.from({ length: 10 }, (_, i) => row(`t${i + 1}`, `Stôl ${i + 1}`));

describe('TAB-001 AC1: the tables panel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-001 AC1: from 0 tables says the event is not ready and how many are missing, and still offers adding', async () => {
    fakeTables([]);
    renderPanel();
    expect(await screen.findByText('Podujatie nie je pripravené. Chýbajú ešte 4 stoly.')).toBeInTheDocument();
    expect(screen.getByText('0 stolov')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pridať stôl' })).toBeEnabled();
  });

  it('TAB-001 AC1: with 2 tables it says 2 are missing, and 1 table uses the singular form', async () => {
    fakeTables([row('a', 'Stôl 1'), row('b', 'Stôl 2')]);
    renderPanel();
    expect(await screen.findByText('Podujatie nie je pripravené. Chýbajú ešte 2 stoly.')).toBeInTheDocument();
    expect(screen.getByText('2 stoly')).toBeInTheDocument();
  });

  it('TAB-001 AC1: one table is "1 stôl" with 3 missing', async () => {
    fakeTables([row('a', 'Stôl 1')]);
    renderPanel();
    expect(await screen.findByText('Podujatie nie je pripravené. Chýbajú ešte 3 stoly.')).toBeInTheDocument();
    expect(screen.getByText('1 stôl')).toBeInTheDocument();
  });

  it('TAB-001 AC1: 4 tables are ready and nothing is missing; the count reads "stoly" for 4', async () => {
    fakeTables(fourTables());
    renderPanel();
    expect(await screen.findByText('4 stoly')).toBeInTheDocument();
    expect(screen.queryByText(/Podujatie nie je pripravené/)).toBeNull();
  });

  it('TAB-001 AC1: labels are listed in natural order: "Stôl 2" before "Stôl 10"', async () => {
    fakeTables([row('a', 'Stôl 10'), row('b', 'Stôl 2'), row('c', 'Stôl 1'), row('d', 'Stôl 3')]);
    renderPanel();
    await screen.findByDisplayValue('Stôl 1');
    expect(labelInputs()).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 3', 'Stôl 10']);
  });

  it('TAB-001 AC1: at 10 tables adding is disabled and the reason is visible as text', async () => {
    fakeTables(tenTables());
    renderPanel();
    expect(await screen.findByText('Podujatie má najviac 10 stolov. Ak chcete pridať ďalší, najprv odstráňte jeden.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pridať stôl' })).toBeDisabled();
    expect(screen.getByLabelText('NÁZOV NOVÉHO STOLA')).toBeDisabled();
  });

  it('TAB-001 AC1: at 4 tables removing is disabled and the reason is visible as text', async () => {
    fakeTables(fourTables());
    renderPanel();
    expect(await screen.findByText('Podujatie musí mať aspoň 4 stoly, preto sa stôl nedá odstrániť.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Odstrániť stôl Stôl 1' })).toBeDisabled();
  });

  it('TAB-001 AC1: a table with a status other than free shows it as text and has no control for it', async () => {
    fakeTables([row('a', 'Stôl 1', 'in_play'), row('b', 'Stôl 2', 'out_of_service'), row('c', 'Stôl 3'), row('d', 'Stôl 4')]);
    renderPanel();
    expect(await screen.findByText('Hrá sa')).toBeInTheDocument();
    expect(screen.getByText('Mimo prevádzky')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mimo prevádzky|Hrá sa/ })).toBeNull();
  });

  it('TAB-001 AC1: a label equal to another table is warned about, and the save is still sent', async () => {
    const { seen } = fakeTables(fourTables());
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Stôl 1' } });
    expect(screen.getByText('Iný stôl má rovnaký názov. Uložiť sa dá, ale stoly sa potom nedajú rozlíšiť.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[1]);
    await waitFor(() => expect(seen.some((s) => s.method === 'PATCH')).toBe(true));
    expect(await screen.findByText('Názov stola Stôl 1 je uložený.')).toBeInTheDocument();
  });

  it('TAB-001 AC1: removing asks first and names the table; cancel sends nothing', async () => {
    const { seen } = fakeTables([...fourTables(), row('t5', 'Stôl 5')]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl Stôl 5' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Odstrániť stôl Stôl 5?')).toBeInTheDocument();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('TAB-001 AC1: confirming removal sends one delete with a request id and drops the row', async () => {
    const { seen } = fakeTables([...fourTables(), row('t5', 'Stôl 5')]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Stôl 5 je odstránený.')).toBeInTheDocument();
    const deletes = seen.filter((s) => s.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0].requestId).toBeTruthy();
    await waitFor(() => expect(labelInputs()).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 3', 'Stôl 4']));
  });

  it('TAB-001 AC1: a refused add at the limit (another admin added the tenth) says so, and the typed name stays', async () => {
    fakeTables(Array.from({ length: 9 }, (_, i) => row(`t${i + 1}`, `Stôl ${i + 1}`)), (seen) =>
      seen.method === 'POST' ? refusal(400, 'VALIDATION_ERROR', 'tableCount') : null,
    );
    renderPanel();
    const input = await screen.findByLabelText('NÁZOV NOVÉHO STOLA');
    fireEvent.change(input, { target: { value: 'Stôl 10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Podujatie už má 10 stolov, nový stôl sa nepridal. Zoznam sa obnovil. Ak chcete pridať ďalší, najprv odstráňte jeden stôl.')).toBeInTheDocument();
    expect(input).toHaveValue('Stôl 10');
  });

  it('TAB-001 AC1: a refused remove at 4 tables (another admin removed one) says so and closes the dialog', async () => {
    fakeTables([...fourTables(), row('t5', 'Stôl 5')], (seen) => (seen.method === 'DELETE' ? refusal(400, 'VALIDATION_ERROR', 'tableCount') : null));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Podujatie musí mať aspoň 4 stoly, stôl sa neodstránil. Zoznam sa obnovil.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('TAB-001 AC1: a table with a waiting or playing match is not removed; the text says what to do next', async () => {
    fakeTables([...fourTables(), row('t5', 'Stôl 5')], (seen) => (seen.method === 'DELETE' ? refusal(409, 'MATCH_LOCKED', 'tableId') : null));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(
      await screen.findByText('Stôl má zápasy v rade alebo v hre, preto sa neodstránil. Presuňte ich na iný stôl alebo počkajte, kým sa zápas skončí, a skúste to znova.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByDisplayValue('Stôl 5')).toBeInTheDocument();
  });

  it('TAB-001 AC1: a table already removed (404) on rename says so, and its typed text is dropped', async () => {
    fakeTables(fourTables(), (seen) => (seen.method === 'PATCH' ? refusal(404, 'NOT_FOUND') : null));
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 3')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Stôl 33' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[2]);
    expect(await screen.findByText('Tento stôl už neexistuje. Iný správca ho medzitým odstránil. Zoznam sa obnovil.')).toBeInTheDocument();
  });

  it('TAB-001 AC1: a session that ended is said so, and the add keeps the typed name', async () => {
    fakeTables(fourTables(), (seen) => (seen.method === 'POST' ? refusal(401, 'UNAUTHORIZED') : null));
    renderPanel();
    const input = await screen.findByLabelText('NÁZOV NOVÉHO STOLA');
    fireEvent.change(input, { target: { value: 'Stôl 5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Relácia skončila. Prihláste sa znova a zmenu skúste ešte raz.')).toBeInTheDocument();
    expect(input).toHaveValue('Stôl 5');
  });

  it('TAB-001 AC1: a lost answer keeps the typed rename; the same text is sent with the same request id, a changed text with a new one', async () => {
    let lose = true;
    const { seen } = fakeTables(fourTables(), (entry) => (entry.method === 'PATCH' && lose ? 'network' : null));
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[1]);
    expect(await screen.findByText('Odpoveď nedorazila, takže nevieme, či sa zmena uložila. Stlačte tlačidlo znova; odošle sa rovnaká žiadosť a zmena sa nepoužije dvakrát.')).toBeInTheDocument();
    expect(input).toHaveValue('Kurt 2');

    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[1]);
    await waitFor(() => expect(seen.filter((s) => s.method === 'PATCH')).toHaveLength(2));
    const [first, second] = seen.filter((s) => s.method === 'PATCH');
    expect(second.requestId).toBe(first.requestId);

    lose = false;
    fireEvent.change(input, { target: { value: 'Kurt 3' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[1]);
    await waitFor(() => expect(seen.filter((s) => s.method === 'PATCH')).toHaveLength(3));
    const third = seen.filter((s) => s.method === 'PATCH')[2];
    expect(third.requestId).not.toBe(first.requestId);
    expect(await screen.findByText('Názov stola Kurt 3 je uložený.')).toBeInTheDocument();
  });

  it('TAB-001 AC1: a background refetch does not lose a typed rename', async () => {
    const { rows } = fakeTables(fourTables());
    const client = renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 1')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Hala A' } });
    rows[3] = row('t4', 'Stôl 4 nový');
    await client.invalidateQueries({ queryKey: tablesKey });
    await waitFor(() => expect(screen.getByDisplayValue('Stôl 4 nový')).toBeInTheDocument());
    expect(input).toHaveValue('Hala A');
  });

  it('TAB-001 AC1: an unsaved rename survives another table being added and a refused save on a different table', async () => {
    fakeTables(fourTables(), (entry) => (entry.method === 'PATCH' && entry.path.endsWith('/t3') ? refusal(404, 'NOT_FOUND') : null));
    renderPanel();
    const kept = (await screen.findByDisplayValue('Stôl 1')) as HTMLInputElement;
    fireEvent.change(kept, { target: { value: 'Hala A' } });

    const other = screen.getByDisplayValue('Stôl 3') as HTMLInputElement;
    fireEvent.change(other, { target: { value: 'Hala B' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[2]);
    expect(await screen.findByText('Tento stôl už neexistuje. Iný správca ho medzitým odstránil. Zoznam sa obnovil.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('NÁZOV NOVÉHO STOLA'), { target: { value: 'Stôl 5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Stôl 5 je pridaný.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Hala A')).toBeInTheDocument();
  });

  it('TAB-001 AC1: an empty or too long label is refused on the screen before any request', async () => {
    const { seen } = fakeTables(fourTables());
    renderPanel();
    fireEvent.change(await screen.findByLabelText('NÁZOV NOVÉHO STOLA'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Zadajte názov stola.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('NÁZOV NOVÉHO STOLA'), { target: { value: 'a'.repeat(41) } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Názov stola môže mať najviac 40 znakov.')).toBeInTheDocument();
    expect(seen.some((s) => s.method === 'POST')).toBe(false);
  });
});
