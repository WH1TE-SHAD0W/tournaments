// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';

// Synthetic details only: a made-up tournament name, venue and version token.
interface Stored { name: string; venue: string; date: string; status: 'Draft'; version: string }

function fakeServer(stored: Stored, options: { patchStatus?: number; networkFail?: boolean; afterPatch?: Partial<Stored> } = {}) {
  const calls: Array<{ method: string; body: unknown }> = [];
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/admin/divisions') return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.pathname !== '/api/admin/tournament') return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET') return json(200, stored);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ method, body });
    if (options.networkFail) throw new TypeError('network down');
    if (options.patchStatus) return json(options.patchStatus, { code: 'STALE_VERSION', current: stored });
    Object.assign(stored, { name: body.name ?? stored.name, venue: body.venue ?? stored.venue, date: body.date ?? stored.date, version: 'v2' }, options.afterPatch ?? {});
    return json(200, stored);
  });
  vi.stubGlobal('fetch', mock);
  return { calls };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
  return client;
}

const fresh = (): Stored => ({ name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', version: 'v1' });

describe('ADM-002 AC1: tournament details screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-002 AC1: loads the saved name, venue and date into the form with the Slovak date', async () => {
    fakeServer(fresh());
    renderScreen();
    expect(await screen.findByLabelText(/NÁZOV TURNAJA/)).toHaveValue('Rally — Slovenský pohár');
    expect(screen.getByLabelText(/MIESTO KONANIA/)).toHaveValue('Bratislava');
    expect(screen.getByLabelText(/DÁTUM ZAČIATKU/)).toHaveValue('2026-12-29');
    expect(screen.getByText('Zobrazí sa ako 29. decembra 2026')).toBeInTheDocument();
  });

  it('ADM-002 AC1: saves the changed details with the version it showed, and says so', async () => {
    const stored = fresh();
    const { calls } = fakeServer(stored);
    renderScreen();
    const venue = await screen.findByLabelText(/MIESTO KONANIA/);
    fireEvent.change(venue, { target: { value: 'Košice' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText('Nastavenie turnaja je uložené.')).toBeInTheDocument();
    expect(calls).toEqual([{ method: 'PATCH', body: { venue: 'Košice', expectedVersion: 'v1' } }]);
  });

  it('ADM-002 AC1: an unchanged form sends nothing and says it is unchanged', async () => {
    const { calls } = fakeServer(fresh());
    renderScreen();
    await screen.findByLabelText(/MIESTO KONANIA/);
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText('Nič sa nezmenilo. Údaje sú už uložené.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('ADM-002 AC1: a change by another admin is refused, the screen keeps the typed values and asks for a new save', async () => {
    const stored = fresh();
    const { calls } = fakeServer(stored, { patchStatus: 409 });
    renderScreen();
    const name = await screen.findByLabelText(/NÁZOV TURNAJA/);
    fireEvent.change(name, { target: { value: 'Jesenný pohár' } });
    // The other admin's change is what the server now holds.
    Object.assign(stored, { venue: 'Žilina', version: 'v9' });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca/)).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(name).toHaveValue('Jesenný pohár');
  });

  it('ADM-002 AC1: edit, another admin saves, the screen refetches, then save: the old version is sent, refused, and the notice shows', async () => {
    const stored = fresh();
    const { calls } = fakeServer(stored, { patchStatus: 409 });
    const client = renderScreen();
    const name = await screen.findByLabelText(/NÁZOV TURNAJA/);
    fireEvent.change(name, { target: { value: 'Jesenný pohár' } });
    // Another admin saves a new venue and version; this screen refetches but the admin has not saved yet.
    Object.assign(stored, { venue: 'Žilina', version: 'v9' });
    await client.refetchQueries({ queryKey: ['admin', 'setup'] });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca/)).toBeInTheDocument();
    // The version sent is the one the admin started from; only the typed name is sent.
    expect(calls).toEqual([{ method: 'PATCH', body: { name: 'Jesenný pohár', expectedVersion: 'v1' } }]);
    expect(name).toHaveValue('Jesenný pohár');
    expect(screen.getByLabelText(/MIESTO KONANIA/)).toHaveValue('Žilina');
  });

  it('ADM-002 AC1: typed back to the saved values, the form shows the newest details and sends nothing', async () => {
    const stored = fresh();
    const { calls } = fakeServer(stored);
    const client = renderScreen();
    const name = await screen.findByLabelText(/NÁZOV TURNAJA/);
    fireEvent.change(name, { target: { value: 'Jesenný pohár' } });
    Object.assign(stored, { venue: 'Žilina', version: 'v9' });
    await client.refetchQueries({ queryKey: ['admin', 'setup'] });
    fireEvent.change(name, { target: { value: 'Rally — Slovenský pohár' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText('Nič sa nezmenilo. Údaje sú už uložené.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    expect(screen.getByLabelText(/MIESTO KONANIA/)).toHaveValue('Žilina');
    expect(name).toHaveValue('Rally — Slovenský pohár');
  });

  it('ADM-002 AC1: a lost answer shows the network text and keeps the typed values', async () => {
    fakeServer(fresh(), { networkFail: true });
    renderScreen();
    const venue = await screen.findByLabelText(/MIESTO KONANIA/);
    fireEvent.change(venue, { target: { value: 'Košice' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Spojenie zlyhalo'));
    expect(venue).toHaveValue('Košice');
  });
});
