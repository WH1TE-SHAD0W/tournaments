// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';
import { checkRefereePin, generateRefereePin, sanitizeRefereePin } from '../setup-model';

// Synthetic values only. The server keeps a PIN as a hash; this fake keeps just the flag and the version, as the
// real answer does. The PIN values are made up.
interface Stored { name: string; venue: string; date: string; status: 'Draft'; refereePinSet: boolean; version: string }

const PIN = '51830276';

function fakeServer(stored: Stored, options: { pinStatus?: number; reveal?: { status: number; body: unknown } } = {}) {
  const calls: Array<{ body: Record<string, unknown> }> = [];
  const reveals: string[] = [];
  let counter = 1;
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/admin/tournament/pin') {
      reveals.push(stored.version);
      const answer = options.reveal ?? { status: 200, body: { pin: PIN } };
      return json(answer.status, answer.body);
    }
    if (url.pathname !== '/api/admin/tournament') return json(404, {});
    if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, stored);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ body });
    if (options.pinStatus) return json(options.pinStatus, { code: 'STALE_VERSION', current: stored });
    counter += 1;
    if (typeof body.refereePin === 'string') Object.assign(stored, { refereePinSet: true });
    if (typeof body.name === 'string') Object.assign(stored, { name: body.name });
    if (typeof body.venue === 'string') Object.assign(stored, { venue: body.venue });
    Object.assign(stored, { version: `v${counter}` });
    return json(200, stored);
  });
  vi.stubGlobal('fetch', mock);
  return { calls, reveals };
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

const fresh = (refereePinSet = false): Stored => ({ name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet, version: 'v1' });
const pinInput = () => screen.getByLabelText(/SPOLOČNÝ PIN ROZHODCOV/) as HTMLInputElement;
const savePin = () => fireEvent.click(screen.getByRole('button', { name: /^(Uložiť|Zmeniť) PIN$/ }));

describe('ADM-004: the shared referee PIN on the setup screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-004 AC1: a PIN of 4 to 8 digits is accepted and keeps its leading zeros; other lengths and letters are refused', () => {
    expect(checkRefereePin('0472')).toBeNull();
    expect(checkRefereePin('00000000')).toBeNull();
    expect(checkRefereePin('123')).toBe('pinLength');
    expect(checkRefereePin('123456789')).toBe('pinLength');
    expect(sanitizeRefereePin('0a4-7 2')).toBe('0472');
    expect(sanitizeRefereePin('1234567890')).toBe('12345678');
    expect(generateRefereePin()).toMatch(/^\d{6}$/);
  });

  it('ADM-004 AC1: the field takes digits only, uses the numeric keyboard, and a 3-digit PIN is refused with nothing sent', async () => {
    const { calls } = (() => fakeServer(fresh()))();
    renderScreen();
    await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/);
    expect(pinInput()).toHaveAttribute('inputmode', 'numeric');
    fireEvent.change(pinInput(), { target: { value: '0a1' } });
    expect(pinInput()).toHaveValue('01');
    savePin();
    expect(await screen.findByText('PIN musí mať 4 až 8 číslic.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('ADM-004 AC1 (point 2): with no PIN set the screen says so; it never shows a PIN, and a first set needs no confirmation', async () => {
    const { calls } = fakeServer(fresh(false));
    renderScreen();
    expect(await screen.findByText('PIN zatiaľ nie je nastavený. Rozhodcovia sa bez neho nemôžu prihlásiť.')).toBeInTheDocument();
    expect(pinInput()).toHaveValue('');
    fireEvent.change(pinInput(), { target: { value: '0472' } });
    savePin();
    expect(await screen.findByText('PIN je uložený. Rozhodcovia sa ním môžu prihlásiť.')).toBeInTheDocument();
    expect(calls).toEqual([{ body: { refereePin: '0472', expectedVersion: 'v1' } }]);
    expect(pinInput()).toHaveValue('');
  });

  it('ADM-004 AC2 (point 3): when a PIN is set, the warning is the change button\'s description and a change asks first; cancel sends nothing', async () => {
    const { calls } = fakeServer(fresh(true));
    renderScreen();
    expect(await screen.findByText('PIN je nastavený. Nový PIN ho nahradí.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zmeniť PIN' })).toHaveAccessibleDescription(/Zmena PIN-u odhlási všetkých rozhodcov naraz/);
    fireEvent.change(pinInput(), { target: { value: PIN } });
    savePin();
    expect(await screen.findByText('Naozaj zmeniť PIN? Všetci rozhodcovia sa odhlásia a prihlásia sa novým PIN-om.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    expect(calls).toHaveLength(0);
    expect(pinInput()).toHaveValue(PIN);
  });

  it('ADM-004 AC2 (point 3): confirming a change sends it against the version shown, and the field is emptied after the save', async () => {
    const { calls } = fakeServer(fresh(true));
    renderScreen();
    await screen.findByText(/PIN je nastavený/);
    fireEvent.change(pinInput(), { target: { value: PIN } });
    savePin();
    fireEvent.click(await screen.findByRole('button', { name: 'Áno, zmeniť PIN' }));
    expect(await screen.findByText(/PIN je zmenený\. Všetci rozhodcovia boli odhlásení/)).toBeInTheDocument();
    expect(calls).toEqual([{ body: { refereePin: PIN, expectedVersion: 'v1' } }]);
    expect(pinInput()).toHaveValue('');
  });

  it('ADM-004 AC2 (point 4): the PIN can be shown and hidden; the typed PIN stays after a refused save', async () => {
    fakeServer(fresh(false), { pinStatus: 409 });
    renderScreen();
    await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/);
    expect(pinInput()).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť PIN' }));
    expect(pinInput()).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Skryť PIN' }));
    expect(pinInput()).toHaveAttribute('type', 'password');
    fireEvent.change(pinInput(), { target: { value: '0472' } });
    savePin();
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca\. PIN sa neuložil/)).toBeInTheDocument();
    expect(pinInput()).toHaveValue('0472');
  });

  it('ADM-004 AC2 (point 4): the generated PIN is 6 digits and is put in the field to pass on', async () => {
    fakeServer(fresh(false));
    renderScreen();
    await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/);
    fireEvent.click(screen.getByRole('button', { name: 'Vygenerovať PIN' }));
    expect(pinInput().value).toMatch(/^\d{6}$/);
  });

  it('ADM-004 AC2 (point 5): typed details survive a PIN save, and a typed PIN survives a details save; both use one version', async () => {
    const { calls } = fakeServer(fresh(false));
    renderScreen();
    const venue = await screen.findByLabelText(/MIESTO KONANIA/);
    fireEvent.change(venue, { target: { value: 'Košice' } });
    fireEvent.change(pinInput(), { target: { value: '0472' } });
    savePin();
    expect(await screen.findByText('PIN je uložený. Rozhodcovia sa ním môžu prihlásiť.')).toBeInTheDocument();
    // The details the admin typed are still there after the PIN save.
    expect(screen.getByLabelText(/MIESTO KONANIA/)).toHaveValue('Košice');
    fireEvent.change(screen.getByLabelText(/NÁZOV TURNAJA/), { target: { value: 'Jesenný pohár' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText('Nastavenie turnaja je uložené.')).toBeInTheDocument();
    // The details save goes against the version the PIN save returned, and carries only the typed details.
    expect(calls[1]).toEqual({ body: { venue: 'Košice', name: 'Jesenný pohár', expectedVersion: 'v2' } });
    expect(screen.getByLabelText(/NÁZOV TURNAJA/)).toHaveValue('Jesenný pohár');
  });

  it('ADM-004 AC2 (point 5): a PIN typed before a details save stays in the field', async () => {
    fakeServer(fresh(false));
    renderScreen();
    fireEvent.change(await screen.findByLabelText(/MIESTO KONANIA/), { target: { value: 'Košice' } });
    fireEvent.change(pinInput(), { target: { value: '0472' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť nastavenie/ }));
    expect(await screen.findByText('Nastavenie turnaja je uložené.')).toBeInTheDocument();
    expect(pinInput()).toHaveValue('0472');
  });

  it('ADM-004 AC2 (point 4): the PIN never reaches the query cache or the address', async () => {
    fakeServer(fresh(false));
    const client = renderScreen();
    await screen.findByLabelText(/SPOLOČNÝ PIN ROZHODCOV/);
    fireEvent.change(pinInput(), { target: { value: PIN } });
    savePin();
    await waitFor(() => expect(screen.getByText(/PIN je uložený/)).toBeInTheDocument());
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(PIN);
    expect(window.location.href).not.toContain(PIN);
  });

  it('ADM-004 AC5: the current PIN is fetched only after "Show current PIN" is pressed, and hidden again on request', async () => {
    const { reveals } = fakeServer(fresh(true));
    renderScreen();
    await screen.findByText(/PIN je nastavený/);
    expect(reveals).toHaveLength(0);
    expect(screen.queryByText(PIN)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť aktuálny PIN' }));
    expect(await screen.findByText(PIN)).toBeInTheDocument();
    expect(reveals).toHaveLength(1);
    expect(screen.getByText('Každé zobrazenie sa zapíše do záznamu zmien (bez PIN-u).')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skryť aktuálny PIN' }));
    expect(screen.queryByText(PIN)).toBeNull();
  });

  it('ADM-004 AC5: with no PIN set there is no "Show current PIN" action', async () => {
    fakeServer(fresh(false));
    renderScreen();
    await screen.findByText(/PIN zatiaľ nie je nastavený/);
    expect(screen.queryByRole('button', { name: 'Zobraziť aktuálny PIN' })).toBeNull();
  });

  it('ADM-004 AC9: a PIN without a readable copy shows a clear message telling the admin to set a new PIN, not an empty field', async () => {
    fakeServer(fresh(true), { reveal: { status: 409, body: { code: 'PIN_COPY_UNAVAILABLE' } } });
    renderScreen();
    await screen.findByText(/PIN je nastavený/);
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť aktuálny PIN' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Uložený PIN sa nedá zobraziť. Nastavte nový PIN; nahradí ten starý.');
    expect(screen.queryByText('AKTUÁLNY PIN ROZHODCOV')).toBeNull();
  });

  it('ADM-004 AC10: after the PIN is changed the old one is no longer shown', async () => {
    fakeServer(fresh(true));
    renderScreen();
    await screen.findByText(/PIN je nastavený/);
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť aktuálny PIN' }));
    expect(await screen.findByText(PIN)).toBeInTheDocument();
    fireEvent.change(pinInput(), { target: { value: '0472' } });
    savePin();
    fireEvent.click(await screen.findByRole('button', { name: 'Áno, zmeniť PIN' }));
    await screen.findByText(/PIN je zmenený/);
    await waitFor(() => expect(screen.queryByText(PIN)).toBeNull());
  });
});
