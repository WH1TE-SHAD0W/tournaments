// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';

// Synthetic values only: the fake keeps the flags and the version, as the real answer does.
interface Stored { name: string; venue: string; date: string; status: 'Draft'; refereePinSet: boolean; buffetPinSet: boolean; version: string }

const BUFFET_PIN = '61840273';

function fakeServer(stored: Stored) {
  const patches: Array<Record<string, unknown>> = [];
  const reveals: string[] = [];
  let counter = 1;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(raw, 'http://localhost').pathname;
      if (path === '/api/admin/tournament/buffet-pin' || path === '/api/admin/tournament/pin') {
        reveals.push(path);
        return json(200, { pin: BUFFET_PIN });
      }
      if (path !== '/api/admin/tournament') return json(404, {});
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, stored);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      patches.push(body);
      counter += 1;
      if (typeof body.buffetPin === 'string') stored.buffetPinSet = true;
      if (typeof body.refereePin === 'string') stored.refereePinSet = true;
      stored.version = `v${counter}`;
      return json(200, stored);
    }),
  );
  return { patches, reveals };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
}

const fresh = (buffetPinSet: boolean): Stored => ({ name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, buffetPinSet, version: 'v1' });

describe('BUF-001: the buffet PIN on the setup screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('BUF-001 AC1: the buffet PIN has its own field next to the referee PIN and saves as buffetPin only', async () => {
    const { patches } = fakeServer(fresh(false));
    renderScreen();
    const field = (await screen.findByLabelText(/SPOLOČNÝ PIN BUFETU/)) as HTMLInputElement;
    expect(screen.getByLabelText(/SPOLOČNÝ PIN ROZHODCOV/)).toBeInTheDocument();
    expect(screen.getByText('PIN bufetu zatiaľ nie je nastavený. Obsluha bufetu sa bez neho nemôže prihlásiť.')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '0472' } });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť PIN bufetu' }));
    expect(await screen.findByText('PIN je uložený. Obsluha bufetu sa ním môže prihlásiť.')).toBeInTheDocument();
    expect(patches).toEqual([{ buffetPin: '0472', expectedVersion: 'v1' }]);
  });

  it('BUF-001 AC2: "Show current PIN" of the buffet asks the buffet route only, after the press', async () => {
    const { reveals } = fakeServer(fresh(true));
    renderScreen();
    await screen.findByLabelText(/SPOLOČNÝ PIN BUFETU/);
    expect(reveals).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť aktuálny PIN bufetu' }));
    expect(await screen.findByText(BUFFET_PIN)).toBeInTheDocument();
    expect(reveals).toEqual(['/api/admin/tournament/buffet-pin']);
    expect(screen.getByText('AKTUÁLNY PIN BUFETU')).toBeInTheDocument();
  });
});
