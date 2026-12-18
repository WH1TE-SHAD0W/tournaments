// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { QueueSettingsPanel } from '../QueueSettingsPanel';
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
      <QueueSettingsPanel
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

const toggle = () => screen.getByLabelText(/^Potvrdzovať doplnenie a výmeny radov/) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /Uložiť rady|Skúsiť znova/ });
const notice = () => screen.getByTestId('notice').textContent;

describe('TAB-003 AC4: the tap-to-confirm switch on the setup screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('TAB-003 AC4: the switch is off when the setting is absent, and switching it on sends only tapToConfirm with the version read', async () => {
    const server = fakeServer(storedNow({ playerCap: 40 }));
    renderPanel();
    await waitFor(() => expect(toggle()).toBeTruthy());
    expect(toggle().checked).toBe(false);
    expect(screen.getByText(/Po vypnutí sa všetko, čo čaká, hneď použije\./)).toBeTruthy();
    fireEvent.click(toggle());
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie radov je uložené.'));
    expect(server.patches).toHaveLength(1);
    expect(server.patches[0].body).toEqual({ settings: { tapToConfirm: true }, expectedVersion: 'v1' });
    expect(server.stored.settings).toEqual({ playerCap: 40, tapToConfirm: true });
    await waitFor(() => expect(toggle().checked).toBe(true));
  });

  it('TAB-003 AC4: a stored mode shows as on, and switching it off is sent as false', async () => {
    const server = fakeServer(storedNow({ tapToConfirm: true }));
    renderPanel();
    await waitFor(() => expect(toggle().checked).toBe(true));
    fireEvent.click(toggle());
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie radov je uložené.'));
    expect(server.patches[0].body).toEqual({ settings: { tapToConfirm: false }, expectedVersion: 'v1' });
    await waitFor(() => expect(toggle().checked).toBe(false));
  });

  it('TAB-003 AC4: a broken stored value reads as off, and a save that changed nothing says so and sends nothing', async () => {
    const server = fakeServer(storedNow({ tapToConfirm: 'yes' }));
    renderPanel();
    await waitFor(() => expect(toggle()).toBeTruthy());
    expect(toggle().checked).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie radov sa nezmenilo.'));
    expect(server.patches).toHaveLength(0);
  });

  it('TAB-003 AC4: a failed save keeps the switch as set and says why', async () => {
    fakeServer(storedNow(), { answerNext: { status: 500, code: 'INTERNAL_ERROR' } });
    renderPanel();
    await waitFor(() => expect(toggle()).toBeTruthy());
    fireEvent.click(toggle());
    fireEvent.click(save());
    await waitFor(() => expect(notice()).not.toBe(''));
    expect(notice()).not.toBe('Nastavenie radov je uložené.');
    expect(toggle().checked).toBe(true);
  });

  it('TAB-003 AC4: a save refused because another admin changed the tournament says so and keeps the switch as set', async () => {
    fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(toggle()).toBeTruthy());
    fireEvent.click(toggle());
    const other = await fetch('/api/admin/tournament', { method: 'PATCH', body: JSON.stringify({ settings: { approvalMode: true }, expectedVersion: 'v1' }), headers: { 'X-Request-ID': 'other-admin' } });
    expect(other.status).toBe(200);
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Údaje medzitým zmenil iný správca. Nastavenie sa neuložilo. Skontrolujte ho a uložte znova.'));
    expect(toggle().checked).toBe(true);
  });

  it('TAB-003 AC4: a lost answer keeps the attempt: the retry sends the same request id and the mode is set once', async () => {
    const server = fakeServer(storedNow(), { loseNext: true });
    renderPanel();
    await waitFor(() => expect(toggle()).toBeTruthy());
    fireEvent.click(toggle());
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toMatch(/^Spojenie zlyhalo a nevieme/));
    expect(toggle()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Skúsiť znova$/ }));
    await waitFor(() => expect(notice()).toBe('Nastavenie radov je uložené.'));
    expect(server.patches).toHaveLength(2);
    expect(server.patches[1].requestId).toBe(server.patches[0].requestId);
    expect(server.stored.settings.tapToConfirm).toBe(true);
  });

  it('TAB-003 AC4: the setup screen shows the switch in its own panel', async () => {
    fakeServer(storedNow({ tapToConfirm: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SetupScreen />
      </QueryClientProvider>,
    );
    const panel = await screen.findByRole('region', { name: 'Rady zápasov pri stoloch' });
    expect(panel).toBeTruthy();
    await waitFor(() => expect(toggle().checked).toBe(true));
  });
});
