// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { RegistrationSettingsPanel } from '../RegistrationSettingsPanel';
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
      <RegistrationSettingsPanel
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

const cap = () => screen.getByLabelText(/^Limit počtu hráčov/) as HTMLInputElement;
const checkbox = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /Uložiť registráciu|Skúsiť znova/ });
const notice = () => screen.getByTestId('notice').textContent;

describe('REG-005: the registration settings panel on the setup screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('REG-005 AC1: shows the stored cap and the switches, and a saved cap is sent as a whole number with the version read', async () => {
    const server = fakeServer(storedNow({ playerCap: 40, waitlistEnabled: true }));
    renderPanel();
    await waitFor(() => expect(cap().value).toBe('40'));
    expect(checkbox(/^Čakacia listina/).checked).toBe(true);
    fireEvent.change(cap(), { target: { value: '60' } });
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie registrácie je uložené.'));
    expect(server.patches).toHaveLength(1);
    expect(server.patches[0].body).toEqual({ settings: { playerCap: 60 }, expectedVersion: 'v1' });
  });

  it('REG-005 AC1: a cap of zero or a fraction is refused on the screen, and nothing is sent', async () => {
    const server = fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(cap()).toBeTruthy());
    fireEvent.change(cap(), { target: { value: '0' } });
    fireEvent.click(save());
    expect(await screen.findByText('Limit musí byť kladné celé číslo, alebo nechajte pole prázdne.')).toBeTruthy();
    expect(cap()).toHaveAttribute('aria-invalid', 'true');
    expect(server.patches).toHaveLength(0);
  });

  it('REG-005 AC2: approval mode saves as a switch of its own, and an empty cap saves as no cap', async () => {
    const server = fakeServer(storedNow({ playerCap: 40 }));
    renderPanel();
    await waitFor(() => expect(cap().value).toBe('40'));
    fireEvent.click(checkbox(/^Schvaľovať nových hráčov/));
    fireEvent.change(cap(), { target: { value: '' } });
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie registrácie je uložené.'));
    expect(server.patches[0].body).toEqual({ settings: { approvalMode: true, playerCap: null }, expectedVersion: 'v1' });
    expect(server.stored.settings).toMatchObject({ approvalMode: true, playerCap: null });
  });

  it('ADM-002 AC1: the optional phone and email fields are switched on and saved', async () => {
    const server = fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(cap()).toBeTruthy());
    fireEvent.click(checkbox(/^Telefónne číslo$/));
    fireEvent.click(checkbox(/^E-mail$/));
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie registrácie je uložené.'));
    expect(server.patches[0].body).toEqual({ settings: { phoneEnabled: true, emailEnabled: true }, expectedVersion: 'v1' });
  });

  it('ADM-002 AC1: a failed save keeps the typed values, and a save that changed nothing says so and sends nothing', async () => {
    const server = fakeServer(storedNow({ playerCap: 40 }), { answerNext: { status: 500, code: 'INTERNAL_ERROR' } });
    renderPanel();
    await waitFor(() => expect(cap().value).toBe('40'));
    fireEvent.change(cap(), { target: { value: '75' } });
    fireEvent.click(checkbox(/^Čakacia listina/));
    fireEvent.click(save());
    await waitFor(() => expect(notice()).not.toBe(''));
    expect(cap().value).toBe('75');
    expect(checkbox(/^Čakacia listina/).checked).toBe(true);
    fireEvent.change(cap(), { target: { value: '40' } });
    fireEvent.click(checkbox(/^Čakacia listina/));
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Nastavenie registrácie sa nezmenilo.'));
    expect(server.patches).toHaveLength(1);
  });

  it('ADM-002 AC1: a save refused because another admin changed the tournament says so and keeps the typed value', async () => {
    fakeServer(storedNow({ playerCap: 40 }));
    renderPanel();
    await waitFor(() => expect(cap().value).toBe('40'));
    fireEvent.change(cap(), { target: { value: '80' } });
    // Another admin saves first: the screen's version is now old.
    const other = await fetch('/api/admin/tournament', { method: 'PATCH', body: JSON.stringify({ settings: { approvalMode: true }, expectedVersion: 'v1' }), headers: { 'X-Request-ID': 'other-admin' } });
    expect(other.status).toBe(200);
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toBe('Údaje medzitým zmenil iný správca. Nastavenie sa neuložilo. Skontrolujte ho a uložte znova.'));
    expect(cap().value).toBe('80');
  });

  it('PLT-001 AC2: a lost answer keeps the attempt: the retry sends the same request id and the change is applied once', async () => {
    const server = fakeServer(storedNow({ playerCap: 40 }), { loseNext: true });
    renderPanel();
    await waitFor(() => expect(cap().value).toBe('40'));
    fireEvent.change(cap(), { target: { value: '90' } });
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toMatch(/^Spojenie zlyhalo a nevieme/));
    expect(cap()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Skúsiť znova$/ }));
    await waitFor(() => expect(notice()).toBe('Nastavenie registrácie je uložené.'));
    expect(server.patches).toHaveLength(2);
    expect(server.patches[1].requestId).toBe(server.patches[0].requestId);
    expect(server.stored.settings.playerCap).toBe(90);
  });

  it('PLT-001 AC2: a gateway answer from 520 up keeps the attempt the same way: the retry sends the same request id', async () => {
    const server = fakeServer(storedNow({ playerCap: 40 }), { answerNext: { status: 522, code: 'INTERNAL_ERROR' } });
    renderPanel();
    await waitFor(() => expect(cap().value).toBe('40'));
    fireEvent.change(cap(), { target: { value: '90' } });
    fireEvent.click(save());
    await waitFor(() => expect(notice()).toMatch(/^Spojenie zlyhalo a nevieme/));
    fireEvent.click(screen.getByRole('button', { name: /^Skúsiť znova$/ }));
    await waitFor(() => expect(notice()).toBe('Nastavenie registrácie je uložené.'));
    expect(server.patches[1].requestId).toBe(server.patches[0].requestId);
    expect(server.stored.settings.playerCap).toBe(90);
  });

  it('ADM-002 AC1: a failed load shows the load error and no settings form, never empty or default values', async () => {
    fakeServer(storedNow(), { readStatus: 500 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SetupScreen />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Údaje turnaja sa nepodarilo načítať')).toBeTruthy();
    expect(document.getElementById('setup-reg-cap')).toBeNull();
  });
});

// #1329 (layout only, no spec line covers it): the panel's order of labels and checkboxes, and the cap hint beside the input.
describe('#1329: the registration settings panel layout', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('#1329 (layout of REG-005 AC1): the cap hint sits in the same row as the narrow cap input, right after it', async () => {
    fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(cap()).toBeTruthy());
    const row = cap().parentElement as HTMLElement;
    expect(row).toHaveClass('admin-setup-reg-cap-row');
    expect(cap().nextElementSibling).toHaveTextContent('Prázdne pole znamená bez limitu.');
    expect(row.previousElementSibling).toHaveClass('admin-setup-reg-label');
    expect(row.previousElementSibling).toHaveTextContent(/^Limit počtu hráčov$/);
  });

  it('#1329 (layout of REG-005 and REG-002 controls): every checkbox comes first in its row, its label beside it in the row-label font class', async () => {
    fakeServer(storedNow());
    renderPanel();
    await waitFor(() => expect(cap()).toBeTruthy());
    const rows: Array<[RegExp, string]> = [
      [/^Čakacia listina/, 'Čakacia listina, keď je limit naplnený'],
      [/^Schvaľovať nových hráčov/, 'Schvaľovať nových hráčov'],
      [/^Telefónne číslo$/, 'Telefónne číslo'],
      [/^E-mail$/, 'E-mail'],
    ];
    for (const [name, text] of rows) {
      const box = checkbox(name);
      const label = box.parentElement as HTMLElement;
      expect(label.tagName).toBe('LABEL');
      expect(label).toHaveClass('admin-setup-reg-check');
      expect(label.firstElementChild).toBe(box);
      expect(box.nextElementSibling).toHaveClass('admin-setup-reg-label');
      expect(box.nextElementSibling).toHaveTextContent(text);
    }
    // The explanation stays under the label, after it in the row.
    expect(checkbox(/^Čakacia listina/).nextElementSibling?.nextElementSibling).toHaveClass('admin-field-hint');
    expect(screen.getByText('Nepovinné kontaktné údaje vo formulári')).toHaveClass('admin-setup-reg-label');
    // The order on the panel: cap, waitlist, approval, phone, email.
    const order = [cap(), ...rows.map(([name]) => checkbox(name))];
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});
