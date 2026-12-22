// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';

// Synthetic values only. This fake checks `expectedVersion` the way the server does (a different version is 409),
// and keeps the PIN as a flag: the answer never carries a PIN or its hash.
interface Stored { name: string; venue: string; date: string; status: 'Draft'; refereePinSet: boolean; version: string }

function versionedServer(stored: Stored) {
  const calls: Array<Record<string, unknown>> = [];
  let counter = 1;
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/admin/divisions') return json(200, []);
    if (url.pathname !== '/api/admin/tournament') return json(404, {});
    if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, stored);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push(body);
    if (body.expectedVersion !== stored.version) return json(409, { code: 'STALE_VERSION', current: stored });
    counter += 1;
    if (typeof body.refereePin === 'string') Object.assign(stored, { refereePinSet: true });
    if (typeof body.venue === 'string') Object.assign(stored, { venue: body.venue });
    Object.assign(stored, { version: `v${counter}` });
    return json(200, stored);
  });
  vi.stubGlobal('fetch', mock);
  return { calls };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fresh = (refereePinSet = false): Stored => ({ name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet, version: 'v1' });
const pinInput = () => screen.getByLabelText(/SPOLOČNÝ PIN ROZHODCOV/) as HTMLInputElement;
const savePin = () => fireEvent.click(screen.getByRole('button', { name: /^(Uložiť|Zmeniť) PIN$/ }));

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
  return client;
}

describe('ADM-004 AC1-AC2: the PIN save and the details form, against one version', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-004 AC2 (point 1): typed details, another admin\'s venue change, a refused PIN save retried on the new version; the details save is refused and overwrites nothing', async () => {
    const stored = fresh(false);
    const { calls } = versionedServer(stored);
    renderScreen();
    const venue = await screen.findByLabelText(/MIESTO KONANIA/);
    fireEvent.change(venue, { target: { value: 'Košice' } });
    fireEvent.change(pinInput(), { target: { value: '0472' } });
    // Another admin saves a venue first.
    Object.assign(stored, { venue: 'Žilina', version: 'v9' });
    savePin();
    expect(await screen.findByText('Údaje medzitým zmenil iný správca. PIN sa neuložil. Skontrolujte ho a uložte znova.')).toBeInTheDocument();
    expect(calls[0]).toEqual({ refereePin: '0472', expectedVersion: 'v1' });
    expect(pinInput()).toHaveValue('0472');

    // The retry uses the fresh version and succeeds.
    savePin();
    expect(await screen.findByText('PIN je uložený. Rozhodcovia sa ním môžu prihlásiť.')).toBeInTheDocument();
    expect(calls[1]).toEqual({ refereePin: '0472', expectedVersion: 'v9' });
    expect(screen.getByLabelText(/MIESTO KONANIA/)).toHaveValue('Košice');

    // The details save still goes against the version it was based on, is refused, and nothing is overwritten.
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca\. V poliach zostali vaše hodnoty/)).toBeInTheDocument();
    expect(calls[2]).toEqual({ venue: 'Košice', expectedVersion: 'v1' });
    expect(stored.venue).toBe('Žilina');
    expect(screen.getByLabelText(/MIESTO KONANIA/)).toHaveValue('Košice');
  });

  it('ADM-004 AC2 (point 2): a background refetch while a PIN is typed does not let the save use the new version', async () => {
    const stored = fresh(false);
    const { calls } = versionedServer(stored);
    const client = renderScreen();
    await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/);
    fireEvent.change(pinInput(), { target: { value: '0472' } });
    // Another admin saves a venue; the refetch is shown on screen (the form follows the saved record) before the click.
    Object.assign(stored, { venue: 'Žilina', version: 'v9' });
    await client.refetchQueries({ queryKey: ['admin', 'setup'] });
    expect(await screen.findByDisplayValue('Žilina')).toBeInTheDocument();
    savePin();
    expect(await screen.findByText(/PIN sa neuložil/)).toBeInTheDocument();
    expect(calls).toEqual([{ refereePin: '0472', expectedVersion: 'v1' }]);
    expect(stored.refereePinSet).toBe(false);
  });

  it('ADM-004 AC2 (point 3): focus goes to the question when it opens, back to the save button on cancel and after a save', async () => {
    const stored = fresh(true);
    versionedServer(stored);
    renderScreen();
    await screen.findByText(/PIN je nastavený/);
    fireEvent.change(pinInput(), { target: { value: '51830276' } });
    savePin();
    const confirm = await screen.findByRole('button', { name: 'Áno, zmeniť PIN' });
    await waitFor(() => expect(confirm).toHaveFocus());
    expect(screen.getByRole('alert')).toHaveTextContent('Naozaj zmeniť PIN?');
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Zmeniť PIN$/ })).toHaveFocus());
    savePin();
    fireEvent.click(await screen.findByRole('button', { name: 'Áno, zmeniť PIN' }));
    // The result is announced by its live region (ADM-002 item 1 Default); the focus comes back to the button, not to the body.
    expect((await screen.findByText(/PIN je zmenený/)).closest('[role="status"]')).not.toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Zmeniť PIN$/ })).toHaveFocus());
  });

  it('ADM-004 AC2 (point 4): a generated PIN is shown, so the admin sees what to pass on', async () => {
    fakeFresh();
    renderScreen();
    await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/);
    expect(pinInput()).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Vygenerovať PIN' }));
    expect(pinInput()).toHaveAttribute('type', 'text');
    expect(pinInput().value).toMatch(/^\d{6}$/);
    expect(pinInput()).toHaveAttribute('autocomplete', 'one-time-code');
  });
});

function fakeFresh() {
  return versionedServer(fresh(false));
}
