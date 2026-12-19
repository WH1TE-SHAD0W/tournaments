// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { TablesPanel } from '../TablesPanel';

// Synthetic table labels and ids only. The fake answers the way the server's /api/admin/tables routes do; a test can
// replace any answer with a refusal or a lost answer ('network') through `override`. Every X-Request-ID is recorded.
interface Row { id: string; tournamentId: string; label: string; status: 'free' | 'in_play' | 'out_of_service'; eventSeq: number }
interface Seen { method: string; path: string; requestId: string | null; body: unknown }
type Override = (seen: Seen, rows: Row[]) => Response | 'network' | null;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refusal = (status: number, code: string, field?: string) => json(status, field ? { code, field } : { code });
const row = (id: string, label: string, status: Row['status'] = 'free'): Row => ({ id, tournamentId: 'current', label, status, eventSeq: 0 });

function fakeTables(initial: Row[], override?: Override, busy: Set<string> = new Set()) {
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
      // The control room board (TAB-006): each table with its live match and queue; `busy` tables have a waiting match.
      if (method === 'GET' && url.pathname.endsWith('/board')) {
        return json(200, {
          tables: rows.map((r) => ({
            id: r.id,
            label: r.label,
            status: r.status,
            seq: 0,
            current: null,
            queue: busy.has(r.id) ? [{ matchId: `m-${r.id}`, position: 0, called: false, playerA: null, playerB: null, version: 1 }] : [],
            groups: [],
          })),
        });
      }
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
      if (rows.length <= 2) return refusal(400, 'VALIDATION_ERROR', 'tableCount');
      rows.splice(index, 1);
      return json(200, { success: true });
    }),
  );
  return { seen, rows, busy };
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

const pick = (label: string) => screen.getByRole('button', { name: `Stôl ${label}` });
const pressed = (label: string) => pick(label).getAttribute('aria-pressed');
const numbered = (n: number) => Array.from({ length: n }, (_, i) => row(`t${i + 1}`, String(i + 1)));
const writes = (seen: Seen[]) => seen.filter((s) => s.method !== 'GET');
const LOST = 'Odpoveď nedorazila, takže nevieme, či sa zmena uložila. Ťuknite na stôl znova; odošle sa rovnaká žiadosť a zmena sa nepoužije dvakrát.';
const MIN_REASON = 'Podujatie musí mať aspoň 2 stoly, preto sa stôl nedá odstrániť.';

describe('TAB-001 AC1: the tables picker', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-001 AC1: shows square number buttons 1 to 10 in order, each with its number as text; the existing tables are selected', async () => {
    fakeTables([row('a', '3'), row('b', '1')]);
    renderPanel();
    await screen.findByText('2 stoly');
    const list = screen.getByRole('list', { name: 'Čísla stolov' });
    const buttons = Array.from(list.querySelectorAll('button'));
    expect(buttons.map((b) => b.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(buttons.every((b) => b.classList.contains('admin-table-pick'))).toBe(true);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'true', 'false', 'false', 'false', 'false', 'false', 'false', 'false']);
    // Selected: the orange primary button; unselected: the outline button.
    expect(pick('1')).toHaveClass('admin-primary-button');
    expect(pick('2')).toHaveClass('admin-secondary-button');
    expect(screen.queryByText('Premenovať')).toBeNull();
    expect(screen.queryByLabelText('NÁZOV NOVÉHO STOLA')).toBeNull();
  });

  it('TAB-001 AC1: the count line counts the selected tables in the Slovak plural forms; under 2 it says how many are missing', async () => {
    fakeTables([]);
    renderPanel();
    expect(await screen.findByText('0 stolov')).toBeInTheDocument();
    expect(screen.getByText('Podujatie nie je pripravené. Chýbajú ešte 2 stoly.')).toBeInTheDocument();
    cleanup();
    fakeTables([row('a', '1')]);
    renderPanel();
    expect(await screen.findByText('1 stôl')).toBeInTheDocument();
    expect(screen.getByText('Podujatie nie je pripravené. Chýba ešte 1 stôl.')).toBeInTheDocument();
    cleanup();
    fakeTables(numbered(5));
    renderPanel();
    expect(await screen.findByText('5 stolov')).toBeInTheDocument();
    expect(screen.queryByText(/Podujatie nie je pripravené/)).toBeNull();
  });

  it('TAB-001 AC1: selecting number k adds the table labelled "k" with a request id; the button turns selected and the count goes up', async () => {
    const { seen } = fakeTables(numbered(2));
    renderPanel();
    await screen.findByText('2 stoly');
    fireEvent.click(pick('4'));
    expect(await screen.findByText('Pridaný stôl: 4.')).toBeInTheDocument();
    expect(writes(seen)).toEqual([expect.objectContaining({ method: 'POST', body: { label: '4' } })]);
    expect(writes(seen)[0].requestId).toBeTruthy();
    await waitFor(() => expect(pressed('4')).toBe('true'));
    expect(screen.getByText('3 stoly')).toBeInTheDocument();
  });

  it('TAB-001 AC1: deselecting a table removes it at once (no dialog); the button turns unselected and the count goes down', async () => {
    const { seen, rows } = fakeTables(numbered(3));
    renderPanel();
    await screen.findByText('3 stoly');
    fireEvent.click(pick('2'));
    expect(await screen.findByText('Odstránený stôl: 2.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(seen)).toEqual([expect.objectContaining({ method: 'DELETE', path: '/api/admin/tables/t2' })]);
    expect(rows.map((r) => r.label)).toEqual(['1', '3']);
    await waitFor(() => expect(pressed('2')).toBe('false'));
    expect(screen.getByText('2 stoly')).toBeInTheDocument();
  });

  it('TAB-001 AC1: at the minimum of 2 the selected buttons stay selected, are aria-disabled with the reason, and a press sends nothing', async () => {
    const { seen } = fakeTables(numbered(2));
    renderPanel();
    await screen.findByText('2 stoly');
    const one = pick('1');
    expect(one).toHaveAttribute('aria-disabled', 'true');
    expect(one).toHaveAttribute('aria-pressed', 'true');
    expect(one).not.toBeDisabled(); // aria-disabled keeps focus and hover for the reason
    const tip = document.getElementById(one.getAttribute('aria-describedby') ?? '');
    expect(tip?.textContent).toBe(MIN_REASON);
    expect(tip).not.toBeVisible();
    fireEvent.click(one);
    expect(tip).toBeVisible();
    expect(writes(seen)).toEqual([]);
    expect(pick('3')).not.toHaveAttribute('aria-disabled'); // adding is still on
  });

  it('TAB-001 AC1: the reason bubble opens on keyboard focus and on mouse hover, and Escape closes it', async () => {
    fakeTables(numbered(2));
    renderPanel();
    await screen.findByText('2 stoly');
    const two = pick('2');
    const tip = () => document.getElementById(two.getAttribute('aria-describedby') ?? '');
    fireEvent.focus(two);
    expect(tip()).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(tip()).not.toBeVisible();
    fireEvent.blur(two);
    fireEvent.pointerEnter(two.parentElement as HTMLElement, { pointerType: 'mouse' });
    expect(tip()).toBeVisible();
  });

  it('TAB-001 AC1: at 10 tables the unselected buttons are off with the maximum as the reason (only the extra tables can be removed)', async () => {
    const { seen } = fakeTables([...numbered(9), row('x', 'Hala B')]);
    renderPanel();
    await screen.findByText('10 stolov');
    expect(pick('10')).toHaveAttribute('aria-disabled', 'true');
    expect(document.getElementById(pick('10').getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Podujatie má najviac 10 stolov. Ak chcete pridať ďalší, najprv odstráňte jeden.',
    );
    fireEvent.click(pick('10'));
    expect(writes(seen)).toEqual([]);
  });

  it('TAB-001 AC1: a table with a match in play is off with its reason; one out of service can be removed', async () => {
    fakeTables([row('a', '1', 'in_play'), row('b', '2', 'out_of_service'), row('c', '3')]);
    renderPanel();
    await screen.findByText('3 stoly');
    expect(pick('1')).toHaveAttribute('aria-disabled', 'true');
    expect(document.getElementById(pick('1').getAttribute('aria-describedby') ?? '')?.textContent).toBe('Na stole sa práve hrá, preto sa nedá odstrániť.');
    const out = screen.getByRole('button', { name: 'Stôl 2, mimo prevádzky' });
    expect(out).not.toHaveAttribute('aria-disabled');
    expect(out).toHaveAttribute('data-out', 'true');
    expect(screen.getByText('Stôl s prerušovaným okrajom je mimo prevádzky.')).toBeInTheDocument();
  });

  it('TAB-001 AC1: a table with matches waiting on it (from the board) is selected, off up front with its reason, and a press sends nothing', async () => {
    const { seen } = fakeTables(numbered(3), undefined, new Set(['t3']));
    renderPanel();
    await screen.findByText('3 stoly');
    await waitFor(() => expect(pick('3')).toHaveAttribute('aria-disabled', 'true'));
    expect(pressed('3')).toBe('true');
    expect(document.getElementById(pick('3').getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Stôl má zápasy v rade alebo v hre, preto sa nedá odstrániť.',
    );
    expect(pick('2')).not.toHaveAttribute('aria-disabled');
    fireEvent.click(pick('3'));
    expect(writes(seen)).toEqual([]);
  });

  it('TAB-001 AC1: a refusal the board did not foresee says why; the board is read again, the button turns off and keeps its focus', async () => {
    const { seen, busy } = fakeTables(numbered(3), (s) => {
      if (s.method === 'DELETE') {
        busy.add('t3'); // a match was dealt to table 3 after the screen read the board
        return refusal(409, 'MATCH_LOCKED', 'tableId');
      }
      return null;
    });
    renderPanel();
    await screen.findByText('3 stoly');
    await waitFor(() => expect(seen.some((s) => s.path.endsWith('/board'))).toBe(true));
    const three = pick('3');
    three.focus();
    fireEvent.click(three);
    expect(await screen.findByText('Stôl 3 sa nedá odstrániť, kým má zápasy v rade alebo v hre. Stôl sa neodstránil.')).toBeInTheDocument();
    await waitFor(() => expect(pick('3')).toHaveAttribute('aria-disabled', 'true'));
    expect(pick('3')).toBe(three); // not remounted
    expect(document.activeElement).toBe(three);
    expect(pressed('3')).toBe('true');
  });

  it('TAB-001 AC1: a refused remove at the minimum (another admin removed one) says so and the table stays', async () => {
    fakeTables(numbered(3), (s, rows) => {
      if (s.method === 'DELETE') {
        rows.splice(0, 1);
        return refusal(400, 'VALIDATION_ERROR', 'tableCount');
      }
      return null;
    });
    renderPanel();
    await screen.findByText('3 stoly');
    fireEvent.click(pick('3'));
    expect(await screen.findByText('Podujatie musí mať aspoň 2 stoly, stôl sa neodstránil. Zoznam sa obnovil.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('2 stoly')).toBeInTheDocument());
    expect(pressed('3')).toBe('true');
  });

  it('TAB-001 AC1 Default: a table whose label is not a number 1..10 is an extra outline button with its label that removes it, never renames it', async () => {
    const { seen } = fakeTables([row('a', '1'), row('b', 'Stôl 2'), row('c', 'Hala B')]);
    renderPanel();
    await screen.findByText('3 stoly');
    const others = screen.getByRole('list', { name: 'Ďalšie stoly' });
    expect(Array.from(others.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Hala B', 'Stôl 2']);
    expect(pressed('2')).toBe('false');
    const hala = screen.getByRole('button', { name: 'Odstrániť stôl Hala B' });
    expect(hala).toHaveClass('admin-secondary-button');
    expect(hala).not.toHaveAttribute('aria-pressed');
    fireEvent.click(hala);
    expect(await screen.findByText('Odstránený stôl: Hala B.')).toBeInTheDocument();
    expect(writes(seen)).toEqual([expect.objectContaining({ method: 'DELETE', path: '/api/admin/tables/c' })]);
    expect(writes(seen).some((w) => w.method === 'PATCH')).toBe(false);
  });

  it('TAB-001 AC1: a lost answer says the change may be saved; pressing the same button again sends the same request id', async () => {
    let lose = true;
    const { seen } = fakeTables(numbered(2), (s) => {
      if (s.method === 'POST' && lose) {
        lose = false;
        return 'network';
      }
      return null;
    });
    renderPanel();
    await screen.findByText('2 stoly');
    fireEvent.click(pick('5'));
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    await waitFor(() => expect(pick('5')).toHaveAttribute('aria-pressed', 'false'));
    fireEvent.click(pick('5'));
    expect(await screen.findByText('Pridaný stôl: 5.')).toBeInTheDocument();
    const posts = writes(seen);
    expect(posts).toHaveLength(2);
    expect(posts[1].requestId).toBe(posts[0].requestId);
  });

  it('TAB-001 AC1: after a lost answer a press of a different button sends a new request id', async () => {
    let lose = true;
    const { seen } = fakeTables(numbered(2), (s) => {
      if (s.method === 'POST' && lose) {
        lose = false;
        return 'network';
      }
      return null;
    });
    renderPanel();
    await screen.findByText('2 stoly');
    fireEvent.click(pick('5'));
    await screen.findByText(LOST);
    fireEvent.click(pick('6'));
    expect(await screen.findByText('Pridaný stôl: 6.')).toBeInTheDocument();
    const posts = writes(seen);
    expect(posts[1].requestId).not.toBe(posts[0].requestId);
  });

  it('TAB-001 AC1: a rate limit is a refusal with its wait text, and the next press sends a new request id', async () => {
    let limit = true;
    const { seen } = fakeTables(numbered(2), (s) => {
      if (s.method === 'POST' && limit) {
        limit = false;
        return new Response(JSON.stringify({ code: 'RATE_LIMITED' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '3' } });
      }
      return null;
    });
    renderPanel();
    await screen.findByText('2 stoly');
    fireEvent.click(pick('7'));
    expect(await screen.findByText('Príliš veľa pokusov. Skúste to znova o 3 sekundy.')).toBeInTheDocument();
    fireEvent.click(pick('7'));
    expect(await screen.findByText('Pridaný stôl: 7.')).toBeInTheDocument();
    const posts = writes(seen);
    expect(posts[1].requestId).not.toBe(posts[0].requestId);
  });

  it('TAB-001 AC1: a list that cannot be read says so and offers a retry', async () => {
    fakeTables([], (s) => (s.method === 'GET' ? json(500, { code: 'INTERNAL_ERROR' }) : null));
    renderPanel();
    expect(await screen.findByText('Stoly sa nepodarilo načítať')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Obnoviť|Načítať znova|Skúsiť znova/ })).toBeInTheDocument();
  });
});
