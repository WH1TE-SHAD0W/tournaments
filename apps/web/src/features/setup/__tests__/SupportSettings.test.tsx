// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import { decode } from 'bysquare/pay';
import '@/lib/i18n';
import { decodeQrSvg } from '../../support/__tests__/decode-qr';
import { SupportSettingsPanel } from '../SupportSettingsPanel';
import { fetchSetup, setupKey } from '../setup-api';

// Synthetic values only: a published example IBAN and an invented recipient.
const IBAN = 'SK3112000000198742637541';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer(settings: Record<string, unknown> = {}) {
  const stored = { id: 'tsupport', name: 'Turnaj o pohár', venue: 'Prešov', date: '2026-12-29', status: 'Draft', version: 'v1', settings };
  const patches: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, stored);
      const body = JSON.parse(String(init?.body)) as { settings: Record<string, unknown> };
      patches.push(body);
      stored.settings = { ...stored.settings, ...body.settings };
      stored.version = `v${patches.length + 1}`;
      return json(200, stored);
    }),
  );
  return { patches };
}

function Harness() {
  const record = useQuery({ queryKey: setupKey, queryFn: fetchSetup }).data;
  const [pending, setPending] = useState(false);
  return record ? (
    <SupportSettingsPanel record={record} busy={false} pending={pending} onPendingChange={setPending} onSaved={() => undefined} />
  ) : null;
}

async function open(settings?: Record<string, unknown>) {
  const server = fakeServer(settings);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
  await screen.findByRole('region', { name: 'Podpora' });
  return server;
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Uložiť podporu' }));
const switchBox = () => screen.getByRole('checkbox');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('The support panel on the setup screen (SPN-011, ADM-002 item 8)', () => {
  it('ADM-002 AC8, SPN-011 AC1: the panel "Podpora" has the switch, the IBAN, the name and the text; support starts off', async () => {
    await open();
    expect(switchBox()).not.toBeChecked();
    expect(screen.getByLabelText('IBAN')).toHaveValue('');
    expect(screen.getByLabelText('Meno príjemcu')).toHaveValue('');
    expect(screen.getByLabelText('Váš text', { exact: false })).toHaveValue('');
    expect(screen.getByText('IBAN, meno príjemcu a váš text budú verejné.')).toBeInTheDocument();
    expect(screen.getByText('Pred zapnutím overte QR kód vo svojej bankovej aplikácii.')).toBeInTheDocument();
    expect(screen.queryByTestId('pay-qr')).toBeNull();
  });

  it('SPN-011 AC2: what was typed is sent tidied, the whole support key and nothing else', async () => {
    const server = await open({ queueDepth: 4 });
    fireEvent.click(switchBox());
    type('IBAN', 'sk31 1200 0000 1987 4263 7541');
    type('Meno príjemcu', '  Klub Príklad ');
    type('Váš text', 'Ďakujeme.');
    save();
    await screen.findByText('Podpora je uložená.');
    expect(server.patches).toEqual([
      { settings: { support: { enabled: true, iban: IBAN, recipient: 'Klub Príklad', text: 'Ďakujeme.' } }, expectedVersion: 'v1' },
    ]);
  });

  it('SPN-011 AC2, AC3: a wrong IBAN or a missing name is named and nothing is sent', async () => {
    const server = await open();
    fireEvent.click(switchBox());
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('Zadajte platný IBAN.');
    type('IBAN', 'SK32 1200 0000 1987 4263 7541');
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('Zadajte platný IBAN.');
    expect(screen.getByLabelText('IBAN')).toHaveAttribute('aria-invalid', 'true');
    type('IBAN', IBAN);
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('Zadajte meno príjemcu, najviac 70 znakov.');
    expect(server.patches).toEqual([]);
  });

  it('SPN-011 AC6: the preview shows the code of the typed details, with the note "Podpora: " and the tournament name', async () => {
    await open();
    type('IBAN', IBAN);
    expect(screen.queryByTestId('pay-qr')).toBeNull();
    type('Meno príjemcu', 'Klub Sever');
    const [payment] = decode(decodeQrSvg(screen.getByTestId('pay-qr'))!).payments;
    expect(payment).toMatchObject({ paymentNote: 'Podpora: Turnaj o pohar', bankAccounts: [{ iban: IBAN }] });
    expect(screen.getByText('SK31 1200 0000 1987 4263 7541', { exact: false })).toBeInTheDocument();
  });

  it('SPN-011 AC3: switching off keeps the details; saving with nothing changed sends nothing', async () => {
    const details = { enabled: true, iban: IBAN, recipient: 'Klub Príklad', text: '' };
    const server = await open({ support: details });
    save();
    await screen.findByText('Podpora sa nezmenila.');
    fireEvent.click(switchBox());
    save();
    await waitFor(() => expect(server.patches).toHaveLength(1));
    expect(server.patches[0]!.settings).toEqual({ support: { ...details, enabled: false } });
  });
});
