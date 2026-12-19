// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { StandingsPanel } from '../StandingsPanel';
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
  answerNext?: { status: number; code: string };
  loseNext?: boolean;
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
        const incoming = body.settings as Record<string, unknown>;
        const points = { ...((stored.settings.standingsPoints as object) ?? {}), ...((incoming.standingsPoints as object) ?? {}) };
        stored.settings = { ...stored.settings, ...incoming, standingsPoints: points };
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

function PanelHarness() {
  const record = useQuery({ queryKey: setupKey, queryFn: fetchSetup, staleTime: 0 }).data as SetupRecord | undefined;
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<PinNotice>(null);
  if (record === undefined) return null;
  return (
    <>
      <StandingsPanel record={record} busy={false} pending={pending} onPendingChange={setPending} onSaved={() => undefined} onNotice={setNotice} />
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

const field = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /^Uložiť body a poradie$|^Skúsiť znova$/ });
const notice = () => screen.getByTestId('notice').textContent;
const orderItems = () => within(screen.getByRole('list')).getAllByRole('listitem').map((item) => item.textContent);
const moveUp = (name: string) => screen.getByRole('button', { name: `Posunúť ${name} vyššie` });
const moveDown = (name: string) => screen.getByRole('button', { name: `Posunúť ${name} nižšie` });

describe('RUL-007 and RUL-008: the standings settings panel on the setup screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('RUL-007 AC2: shows the stored points, and a changed points value is sent alone against the version read', async () => {
    const server = fakeServer(storedNow({ standingsPoints: { winPoints: 3, playedLossPoints: 1, walkoverLossPoints: 0 } }));
    renderPanel();
    await waitFor(() => expect(field(/^Výhra$/).value).toBe('3'));
    fireEvent.change(field(/^Výhra$/), { target: { value: '2' } });
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Body a poradie sú uložené.'));
    expect(server.patches[0].body).toEqual({ settings: { standingsPoints: { winPoints: 2 } }, expectedVersion: 'v1' });
    expect(server.stored.settings.standingsPoints).toMatchObject({ winPoints: 2, playedLossPoints: 1 });
  });

  it('RUL-007 AC1: the defaults show when nothing is stored: 2, 1 and 0', async () => {
    fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(field(/^Výhra$/).value).toBe('2'));
    expect(field(/^Prehra v zápase$/).value).toBe('1');
    expect(field(/^Prehra kontumáciou$/).value).toBe('0');
  });

  it('RUL-007 AC2: a points value that is not a whole number from 0 is refused on the screen, and nothing is sent', async () => {
    const server = fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(field(/^Výhra$/)).toBeTruthy());
    fireEvent.change(field(/^Prehra kontumáciou$/), { target: { value: '-1' } });
    fireEvent.click(save());
    expect(await screen.findByText('Body musia byť celé čísla 0 alebo viac.')).toBeTruthy();
    expect(server.patches).toHaveLength(0);
  });

  it('RUL-008 AC2: moving a criterion saves the whole order, and the admin decision stays last and is not in the list', async () => {
    const server = fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(moveUp('Rozdiel setov')).toBeTruthy());
    fireEvent.click(moveUp('Rozdiel setov'));
    expect(orderItems()[0]).toMatch(/Rozdiel setov/);
    expect(orderItems()[6]).toMatch(/Rozhodnutie správcu alebo žreb/);
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Body a poradie sú uložené.'));
    expect(server.patches[0].body).toEqual({
      settings: { tiebreakOrder: ['set_diff', 'standings_points', 'point_diff', 'head_to_head', 'point_ratio', 'matches_won'] },
      expectedVersion: 'v1',
    });
  });

  it('RUL-008 AC2: the top criterion cannot move up and the last one cannot move down', async () => {
    fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(moveUp('Body za zápasy')).toBeTruthy());
    expect(moveUp('Body za zápasy')).toBeDisabled();
    expect(moveDown('Počet výhier')).toBeDisabled();
  });

  it('RUL-008 AC2: a refused save (another admin changed the tournament) says so and keeps the typed order and points', async () => {
    fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(moveUp('Rozdiel bodov')).toBeTruthy());
    fireEvent.change(field(/^Výhra$/), { target: { value: '4' } });
    fireEvent.click(moveUp('Rozdiel bodov'));
    await fetch('/api/admin/tournament', { method: 'PATCH', body: JSON.stringify({ settings: { approvalMode: true }, expectedVersion: 'v1' }), headers: { 'X-Request-ID': 'other-admin' } });
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Údaje medzitým zmenil iný správca. Nastavenie sa neuložilo. Skontrolujte ho a uložte znova.'));
    expect(field(/^Výhra$/).value).toBe('4');
    expect(orderItems()[1]).toMatch(/Rozdiel bodov/);
  });

  it('PLT-001 AC2: a lost answer keeps the attempt: the retry sends the same request id and the change is applied once', async () => {
    const server = fakeServer(storedNow(), { loseNext: true });
    renderPanel();
    await waitFor(() => expect(field(/^Výhra$/).value).toBe('2'));
    fireEvent.change(field(/^Výhra$/), { target: { value: '3' } });
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toMatch(/^Spojenie zlyhalo a nevieme/));
    expect(field(/^Výhra$/)).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Skúsiť znova$/ }));
    await waitFor(() => expect(notice()).toBe('Body a poradie sú uložené.'));
    expect(server.patches).toHaveLength(2);
    expect(server.patches[1].requestId).toBe(server.patches[0].requestId);
    expect(server.stored.settings.standingsPoints).toMatchObject({ winPoints: 3 });
  });

  it('PLT-001 AC2: a gateway answer from 520 up keeps the attempt the same way: the retry sends the same request id', async () => {
    const server = fakeServer(storedNow(), { answerNext: { status: 524, code: 'INTERNAL_ERROR' } });
    renderPanel();
    await waitFor(() => expect(moveUp('Body za zápasy')).toBeTruthy());
    fireEvent.click(moveDown('Body za zápasy'));
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toMatch(/^Spojenie zlyhalo a nevieme/));
    fireEvent.click(screen.getByRole('button', { name: /^Skúsiť znova$/ }));
    await waitFor(() => expect(notice()).toBe('Body a poradie sú uložené.'));
    expect(server.patches[1].requestId).toBe(server.patches[0].requestId);
    expect(server.stored.settings.tiebreakOrder).toEqual(['set_diff', 'standings_points', 'point_diff', 'head_to_head', 'point_ratio', 'matches_won']);
  });

  it('RUL-007 AC2: a failed load shows the load error and no points or order, never default values', async () => {
    fakeServer(storedNow(), { readStatus: 500 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SetupScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Údaje turnaja sa nepodarilo načítať')).toBeTruthy();
    expect(document.getElementById('setup-standings-win')).toBeNull();
  });
});
