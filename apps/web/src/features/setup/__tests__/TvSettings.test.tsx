// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { TvSettingsPanel } from '../TvSettingsPanel';
import { SetupScreen } from '../SetupScreen';
import { fetchSetup, setupKey, type SetupRecord } from '../setup-api';
import type { PinNotice } from '../RefereePinPanel';

// Synthetic tournament values only. The fake answers like the server: it merges a settings change into what is stored, moves
// the version with every change, refuses a stale version, and replays the first answer for a request id it has seen.

interface Stored {
  name: string;
  venue: string;
  date: string;
  status: 'Draft';
  version: string;
  refereePinSet: boolean;
  settings: Record<string, unknown>;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface FakeOptions {
  /** The next PATCH is answered with this status and code, and nothing is applied. */
  answerNext?: { status: number; code: string };
  /** The next PATCH is applied, and then its answer is lost. */
  loseNext?: boolean;
  /** The tournament read fails with this status. */
  readStatus?: number;
}

function fakeServer(stored: Stored, options: FakeOptions = {}) {
  const patches: Array<{ requestId: string; body: Record<string, unknown> }> = [];
  const replies = new Map<string, Response>();
  let answerNext = options.answerNext ?? null;
  let loseNext = options.loseNext ?? false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, 'http://localhost');
      if (url.pathname !== '/api/admin/tournament') return json(404, { code: 'NOT_FOUND' });
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') {
        return options.readStatus ? json(options.readStatus, { code: 'INTERNAL_ERROR' }) : json(200, stored);
      }
      const requestId = new Headers(init?.headers).get('X-Request-ID') ?? '';
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      patches.push({ requestId, body });
      const first = replies.get(requestId);
      if (first) return first.clone();
      if (answerNext) {
        const answer = answerNext;
        answerNext = null;
        return json(answer.status, { code: answer.code });
      }
      let reply: Response;
      if (body.expectedVersion !== stored.version) {
        reply = json(409, { code: 'STALE_VERSION' });
      } else {
        stored.settings = { ...stored.settings, ...(body.settings as Record<string, unknown>) };
        stored.version = `v${patches.length + 1}`;
        reply = json(200, stored);
      }
      replies.set(requestId, reply.clone());
      if (loseNext) {
        loseNext = false;
        throw new TypeError('Failed to fetch');
      }
      return reply;
    }),
  );
  return { patches, stored };
}

const storedNow = (settings: Record<string, unknown> = {}): Stored => ({
  name: 'Rally — Slovenský pohár',
  venue: 'Bratislava',
  date: '2026-12-29',
  status: 'Draft',
  version: 'v1',
  refereePinSet: true,
  settings,
});

/** The panel on the page, with the record from the setup query and the notice it shows. */
function PanelHarness() {
  const record = useQuery({ queryKey: setupKey, queryFn: fetchSetup, staleTime: 0 }).data as SetupRecord | undefined;
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<PinNotice>(null);
  if (record === undefined) return null;
  return (
    <>
      <TvSettingsPanel
        record={record}
        busy={false}
        pending={pending}
        onPendingChange={setPending}
        onSaved={() => undefined}
        onNotice={setNotice}
      />
      <p data-testid="notice">{notice?.text ?? ''}</p>
    </>
  );
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PanelHarness />
    </QueryClientProvider>,
  );
  return client;
}

const toggle = () => screen.getByLabelText(/^Ukazovať na TV využitý oddychový čas/) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /Uložiť TV režim|Skúsiť znova/ });
const notice = () => screen.getByTestId('notice').textContent;

describe('ADM-002 AC1: the TV timeout-icon switch on the setup screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ADM-002 AC1: the switch is on when the setting is absent, and switching it off sends only tvTimeoutIcon with the version read', async () => {
    const server = fakeServer(storedNow({ tapToConfirm: true }));
    renderPanel();
    await waitFor(() => expect(toggle()).toBeTruthy());
    expect(toggle().checked).toBe(true);
    fireEvent.click(toggle());
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie TV režimu je uložené.'));
    expect(server.patches).toHaveLength(1);
    expect(server.patches[0].body).toEqual({ settings: { tvTimeoutIcon: false }, expectedVersion: 'v1' });
    expect(server.stored.settings).toEqual({ tapToConfirm: true, tvTimeoutIcon: false });
    await waitFor(() => expect(toggle().checked).toBe(false));
  });

  it('ADM-002 AC1: a stored off shows as off, and switching it on is sent as true', async () => {
    const server = fakeServer(storedNow({ tvTimeoutIcon: false }));
    renderPanel();
    await waitFor(() => expect(toggle().checked).toBe(false));
    fireEvent.click(toggle());
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie TV režimu je uložené.'));
    expect(server.patches[0].body).toEqual({ settings: { tvTimeoutIcon: true }, expectedVersion: 'v1' });
  });

  it('ADM-002 AC1: a save that changed nothing says so and sends nothing', async () => {
    const server = fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(toggle()).toBeTruthy());
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie TV režimu sa nezmenilo.'));
    expect(server.patches).toHaveLength(0);
  });

  it('ADM-002 AC1: the setup screen shows the switch in its own panel beside the queue switch', async () => {
    fakeServer(storedNow({ tvTimeoutIcon: false }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SetupScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('region', { name: 'TV režim' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Rady zápasov pri stoloch' })).toBeTruthy();
    await waitFor(() => expect(toggle().checked).toBe(false));
  });
});
