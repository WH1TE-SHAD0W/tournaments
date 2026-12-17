// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { TablesPanel } from '../TablesPanel';
import { tablesKey } from '../tables-api';

// Synthetic table labels and ids only. The fake answers the way the server's /api/admin/tables routes do; a test can
// replace any answer with a refusal or a lost answer ('network') through `override`. Every X-Request-ID is recorded.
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
const addInput = () => screen.getByLabelText('NÁZOV NOVÉHO STOLA') as HTMLInputElement;
const renameButtons = () => screen.getAllByRole('button', { name: 'Premenovať' });
const fourTables = () => [row('t1', 'Stôl 1'), row('t2', 'Stôl 2'), row('t3', 'Stôl 3'), row('t4', 'Stôl 4')];
const tenTables = () => Array.from({ length: 10 }, (_, i) => row(`t${i + 1}`, `Stôl ${i + 1}`));
const LOST = 'Odpoveď nedorazila, takže nevieme, či sa zmena uložila. Stlačte tlačidlo znova; odošle sa rovnaká žiadosť a zmena sa nepoužije dvakrát.';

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
    expect(addInput()).toBeDisabled();
  });

  it('TAB-001 AC1: at 4 tables removing is disabled and the reason is visible as text', async () => {
    fakeTables(fourTables());
    renderPanel();
    expect(await screen.findByText('Podujatie musí mať aspoň 4 stoly, preto sa stôl nedá odstrániť.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Odstrániť stôl s názvom Stôl 1' })).toBeDisabled();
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
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Uložený názov: Stôl 1.')).toBeInTheDocument();
    expect(seen.some((s) => s.method === 'PATCH')).toBe(true);
  });

  it('TAB-001 AC1: removing asks first and names the table; cancel sends nothing', async () => {
    const { seen } = fakeTables([...fourTables(), row('t5', 'Stôl 5')]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Odstrániť stôl s názvom Stôl 5?')).toBeInTheDocument();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(seen.some((s) => s.method === 'DELETE')).toBe(false);
  });

  it('TAB-001 AC1: confirming removal sends one delete with a request id and drops the row', async () => {
    const { seen } = fakeTables([...fourTables(), row('t5', 'Stôl 5')]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Odstránený stôl: Stôl 5.')).toBeInTheDocument();
    const deletes = seen.filter((s) => s.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0].requestId).toBeTruthy();
    await waitFor(() => expect(labelInputs()).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 3', 'Stôl 4']));
  });

  it('TAB-001 AC1: after a removal the focus goes to the add field, not to a disabled button', async () => {
    fakeTables([...fourTables(), row('t5', 'Stôl 5')]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Odstránený stôl: Stôl 5.')).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(addInput()));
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
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Podujatie musí mať aspoň 4 stoly, stôl sa neodstránil. Zoznam sa obnovil.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('TAB-001 AC1: a table with a waiting or playing match is not removed, and the text says why', async () => {
    fakeTables([...fourTables(), row('t5', 'Stôl 5')], (seen) => (seen.method === 'DELETE' ? refusal(409, 'MATCH_LOCKED', 'tableId') : null));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Stôl sa nedá odstrániť, kým má zápasy v rade alebo v hre. Stôl sa neodstránil.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByDisplayValue('Stôl 5')).toBeInTheDocument();
  });

  it('TAB-001 AC1: a table already removed (404) on rename: the message stays after the row leaves the list, and the typed text is dropped', async () => {
    fakeTables(fourTables(), (seen, rows) => {
      if (seen.method !== 'PATCH') return null;
      rows.splice(rows.findIndex((r) => r.id === 't3'), 1); // another admin removed it
      return refusal(404, 'NOT_FOUND');
    });
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 3')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Stôl 33' } });
    fireEvent.click(renameButtons()[2]);
    expect(await screen.findByText('Tento stôl už neexistuje. Iný správca ho medzitým odstránil. Zoznam sa obnovil.')).toBeInTheDocument();
    await waitFor(() => expect(labelInputs()).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 4']));
    expect(screen.getByText('Tento stôl už neexistuje. Iný správca ho medzitým odstránil. Zoznam sa obnovil.')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Stôl 33')).toBeNull();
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

  it('TAB-001 AC1: a lost answer keeps the typed rename; the same untouched text is sent with the same request id', async () => {
    let lose = true;
    const { seen } = fakeTables(fourTables(), (entry) => (entry.method === 'PATCH' && lose ? 'network' : null));
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    expect(input).toHaveValue('Kurt 2');

    fireEvent.click(renameButtons()[1]);
    await waitFor(() => expect(seen.filter((s) => s.method === 'PATCH')).toHaveLength(2));
    const [first, second] = seen.filter((s) => s.method === 'PATCH');
    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBe(first.requestId);

    lose = false;
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Uložený názov: Kurt 2.')).toBeInTheDocument();
  });

  it('TAB-001 AC1: a rename lost as "Kurt 2", saved as "Kurt 3", then "Kurt 2" again sends a new request id', async () => {
    let lose = true;
    const { seen } = fakeTables(fourTables(), (entry) =>
      entry.method === 'PATCH' && lose && (entry.body as { label: string }).label === 'Kurt 2' ? 'network' : null,
    );
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    const lost = seen.filter((s) => s.method === 'PATCH')[0].requestId;

    lose = false;
    fireEvent.change(input, { target: { value: 'Kurt 3' } });
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Uložený názov: Kurt 3.')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(within(input.closest('li') as HTMLElement).getByRole('button', { name: 'Premenovať' }));
    await waitFor(() => expect(seen.filter((s) => s.method === 'PATCH')).toHaveLength(3));
    const again = seen.filter((s) => s.method === 'PATCH')[2].requestId;
    expect(again).toBeTruthy();
    expect(again).not.toBe(lost);
  });

  it('TAB-001 AC1: a lost add, the field cleared and the table removed by another admin, then the same label again sends a new request id', async () => {
    let lose = true;
    const { seen, rows } = fakeTables(fourTables(), (entry, list) => {
      if (entry.method !== 'POST' || !lose) return null;
      lose = false;
      list.push(row('lost-1', 'Stôl 5')); // the server saved it; the answer was lost
      return 'network';
    });
    renderPanel();
    fireEvent.change(await screen.findByLabelText('NÁZOV NOVÉHO STOLA'), { target: { value: 'Stôl 5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    const lostId = seen.filter((s) => s.method === 'POST')[0].requestId;

    rows.splice(rows.findIndex((r) => r.id === 'lost-1'), 1); // another admin removed it
    fireEvent.change(addInput(), { target: { value: '' } });
    fireEvent.change(addInput(), { target: { value: 'Stôl 5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Pridaný stôl: Stôl 5.')).toBeInTheDocument();
    const posts = seen.filter((s) => s.method === 'POST');
    expect(posts[1].requestId).toBeTruthy();
    expect(posts[1].requestId).not.toBe(lostId);
  });

  it('TAB-001 AC1: a lost add at 10 tables keeps the add usable, and the same request replays the stored table once', async () => {
    const replays = new Map<string, Row>();
    let lose = true;
    const { seen } = fakeTables(Array.from({ length: 9 }, (_, i) => row(`t${i + 1}`, `Stôl ${i + 1}`)), (entry, list) => {
      if (entry.method !== 'POST') return null;
      if (entry.requestId && replays.has(entry.requestId)) return json(201, replays.get(entry.requestId));
      if (list.length >= 10) return refusal(400, 'VALIDATION_ERROR', 'tableCount');
      const created = row(`new-${entry.requestId}`, (entry.body as { label: string }).label);
      list.push(created);
      if (entry.requestId) replays.set(entry.requestId, created);
      if (lose) {
        lose = false;
        return 'network'; // stored, answer lost
      }
      return json(201, created);
    });
    renderPanel();
    fireEvent.change(await screen.findByLabelText('NÁZOV NOVÉHO STOLA'), { target: { value: 'Stôl 10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    await waitFor(() => expect(labelInputs()).toHaveLength(10));
    expect(addInput()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Pridať stôl' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Pridaný stôl: Stôl 10.')).toBeInTheDocument();
    const posts = seen.filter((s) => s.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[1].requestId).toBe(posts[0].requestId);
    expect(labelInputs()).toHaveLength(10);
  });

  it('TAB-001 AC1: a request still running (REQUEST_IN_PROGRESS) keeps its request id for the retry', async () => {
    let first = true;
    const { seen } = fakeTables(fourTables(), (entry) => {
      if (entry.method !== 'PATCH' || !first) return null;
      first = false;
      return refusal(409, 'REQUEST_IN_PROGRESS');
    });
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Táto zmena sa ešte spracúva. Počkajte chvíľu a stlačte tlačidlo znova; odošle sa rovnaká žiadosť.')).toBeInTheDocument();
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Uložený názov: Kurt 2.')).toBeInTheDocument();
    const patches = seen.filter((s) => s.method === 'PATCH');
    expect(patches[1].requestId).toBe(patches[0].requestId);
  });

  it('TAB-001 AC1: a gateway failure (522) keeps its request id for the retry and says the save may have happened', async () => {
    let first = true;
    const { seen } = fakeTables(fourTables(), (entry) => {
      if (entry.method !== 'PATCH' || !first) return null;
      first = false;
      return refusal(522, 'INTERNAL_ERROR');
    });
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Uložený názov: Kurt 2.')).toBeInTheDocument();
    const patches = seen.filter((s) => s.method === 'PATCH');
    expect(patches[1].requestId).toBe(patches[0].requestId);
  });

  it('TAB-001 AC1: a conflict gets its own text, the list is read again, and the retry sends a new request id', async () => {
    let first = true;
    const { seen } = fakeTables(fourTables(), (entry) => {
      if (entry.method !== 'PATCH' || !first) return null;
      first = false;
      return refusal(409, 'CONFLICT');
    });
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Zmenu sa nepodarilo uložiť, lebo medzitým prišla iná zmena. Zoznam sa obnovil; skontrolujte ho a skúste znova.')).toBeInTheDocument();
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Uložený názov: Kurt 2.')).toBeInTheDocument();
    const patches = seen.filter((s) => s.method === 'PATCH');
    expect(patches[1].requestId).not.toBe(patches[0].requestId);
  });

  it('TAB-001 AC1: a rate limit is a refusal with its own wait text, and the retry sends a new request id', async () => {
    let first = true;
    const { seen } = fakeTables(fourTables(), (entry) => {
      if (entry.method !== 'PATCH' || !first) return null;
      first = false;
      return json(429, { code: 'RATE_LIMITED', retryAfter: 2 });
    });
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Kurt 2' } });
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Príliš veľa pokusov. Skúste to znova o 2 sekundy.')).toBeInTheDocument();
    expect(screen.queryByText(LOST)).toBeNull();
    fireEvent.click(renameButtons()[1]);
    expect(await screen.findByText('Uložený názov: Kurt 2.')).toBeInTheDocument();
    const patches = seen.filter((s) => s.method === 'PATCH');
    expect(patches[1].requestId).not.toBe(patches[0].requestId);
  });

  it('TAB-001 AC1: a background refetch does not lose a typed rename', async () => {
    const { rows } = fakeTables(fourTables());
    const client = renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 1')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Hala A' } });
    rows[3] = row('t4', 'Stôl 4 nový');
    await act(async () => {
      await client.invalidateQueries({ queryKey: tablesKey });
    });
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
    fireEvent.click(renameButtons()[2]);
    expect(await screen.findByText('Tento stôl už neexistuje. Iný správca ho medzitým odstránil. Zoznam sa obnovil.')).toBeInTheDocument();

    fireEvent.change(addInput(), { target: { value: 'Stôl 5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Pridaný stôl: Stôl 5.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Hala A')).toBeInTheDocument();
  });

  it('TAB-001 AC1: a vanished table with an unsaved draft does not freeze the order: a new table sorts into place', async () => {
    const { rows } = fakeTables(fourTables());
    const client = renderPanel();
    const draft = (await screen.findByDisplayValue('Stôl 3')) as HTMLInputElement;
    fireEvent.change(draft, { target: { value: 'Hala B' } });
    rows.splice(2, 1); // another admin removed Stôl 3 while the draft was typed
    rows.push(row('t0', 'Stôl 0'));
    await act(async () => {
      await client.invalidateQueries({ queryKey: tablesKey });
    });
    await waitFor(() => expect(labelInputs()[0]).toBe('Stôl 0'));
    expect(labelInputs()).toEqual(['Stôl 0', 'Stôl 1', 'Stôl 2', 'Stôl 4']);
  });

  it('TAB-001 AC1: a 404 on removal drops the draft of that table, so the order is not frozen by it', async () => {
    const { rows } = fakeTables([...fourTables(), row('t5', 'Stôl 5')], (entry, list) => {
      if (entry.method !== 'DELETE') return null;
      list.splice(list.findIndex((r) => r.id === 't2'), 1);
      return refusal(404, 'NOT_FOUND');
    });
    const client = renderPanel();
    const draft = (await screen.findByDisplayValue('Stôl 2')) as HTMLInputElement;
    fireEvent.change(draft, { target: { value: 'Hala B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odstrániť stôl s názvom Stôl 2' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Tento stôl už neexistuje. Iný správca ho medzitým odstránil. Zoznam sa obnovil.')).toBeInTheDocument();
    rows.push(row('t0', 'Stôl 0'));
    await act(async () => {
      await client.invalidateQueries({ queryKey: tablesKey });
    });
    await waitFor(() => expect(labelInputs()[0]).toBe('Stôl 0'));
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
