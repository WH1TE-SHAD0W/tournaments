// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { ImportDialog } from '../ImportDialog';

// Synthetic Slovak names (docs/05-slovak.md). The fake preview answers what the server classifies for the optional
// fourth cell "Klub" (REG-007 item 4, ADM-019 item 2): marked, not marked, and an unknown value.
const ROWS = [
  { rowNumber: 1, name: 'Mária Kováčová', age: 34, sex: 'F', status: 'valid', clubPlayer: true, nickname: 'Majka' },
  { rowNumber: 2, name: 'Peter Novák', age: 40, sex: 'M', status: 'valid', clubPlayer: false },
  { rowNumber: 3, name: 'Ján Varga', age: 23, sex: 'M', status: 'invalid', reason: 'CLUB_INVALID', clubPlayer: false },
  { rowNumber: 4, name: 'Tomáš Baláž', age: 25, sex: 'M', status: 'valid', clubPlayer: false, memberState: 'sstz' },
];
const CSV = ['Mária Kováčová;34;F;áno', 'Peter Novák;40;M', 'Ján Varga;23;M;možno', 'Tomáš Baláž;25;M;sstz'].join('\r\n');

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer() {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/admin/players/import/preview') return reply(200, { rows: ROWS });
    return reply(404, { code: 'NOT_FOUND' });
  }));
}

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <div className="admin-players">
        <ImportDialog players={[]} onClose={vi.fn()} onSaved={vi.fn()} />
      </div>
    </QueryClientProvider>,
  );
}

async function showPreview() {
  fireEvent.change(screen.getByLabelText('Zoznam hráčov'), { target: { value: CSV } });
  fireEvent.click(screen.getByRole('button', { name: 'Zobraziť náhľad' }));
  return screen.findByRole('region', { name: 'Náhľad riadkov' });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-019 AC2: the import reads the optional fourth cell "Klub"', () => {
  it('ADM-019 AC2: the dialog says the fourth cell Klub is optional, with its values', () => {
    fakeServer();
    renderDialog();
    expect(screen.getByText(/Štvrtá bunka Klub je nepovinná \(áno, nie alebo sstz; prázdna znamená nie\)\./)).toBeInTheDocument();
  });

  it('ADM-019 AC2: the preview marks the rows that will be imported as club players', async () => {
    fakeServer();
    renderDialog();
    const preview = await showPreview();
    const rows = within(preview).getAllByRole('row');
    const kovacova = rows.find((row) => row.textContent?.includes('Mária Kováčová'))!;
    const novak = rows.find((row) => row.textContent?.includes('Peter Novák'))!;
    expect(within(kovacova).getByText('Klub')).toBeInTheDocument();
    expect(within(novak).queryByText('Klub')).toBeNull();
  });

  it('ADM-022 AC7, REG-007 AC16: a row with "sstz" is marked SSTZ in the preview', async () => {
    fakeServer();
    renderDialog();
    const balaz = within(await showPreview()).getAllByRole('row').find((row) => row.textContent?.includes('Tomáš Baláž'))!;
    expect(within(balaz).getByText('SSTZ')).toBeInTheDocument();
    expect(within(balaz).queryByText('Klub')).toBeNull();
  });

  it('ADM-019 AC2: an unknown value makes only that row invalid, with its own reason', async () => {
    fakeServer();
    renderDialog();
    const preview = await showPreview();
    const varga = within(preview).getAllByRole('row').find((row) => row.textContent?.includes('Ján Varga'))!;
    expect(within(varga).getByText('Štvrtá bunka Klub musí byť áno, nie alebo sstz. Prázdna bunka znamená nie.')).toBeInTheDocument();
    // The other rows are still imported: three valid, one invalid.
    expect(screen.getByText('Riadkov: 4. V poriadku: 3. Možné duplicity: 0. Neplatné: 1. Pridá sa: 3.')).toBeInTheDocument();
  });
});

describe('REG-007 AC6: the import reads the optional fifth cell, the nickname', () => {
  it('REG-007 AC6: the dialog names the fifth cell, and the preview shows each nickname in its own column', async () => {
    fakeServer();
    renderDialog();
    expect(screen.getByText(/Piata bunka Prezývka je tiež nepovinná/)).toBeInTheDocument();
    const preview = await showPreview();
    const column = within(preview).getAllByRole('columnheader').findIndex((head) => head.textContent === 'Prezývka');
    const nicknames = within(preview).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[column]!.textContent);
    expect(nicknames).toEqual(['Majka', '—', '—', '—']);
  });

  it.each([
    ['NICKNAME_INVALID', 'Prezývka nie je povolená (2 až 30 znakov, bez urážlivých slov).'],
    ['NICKNAME_TAKEN', 'Prezývka sa už používa alebo je menom iného hráča.'],
  ])('REG-007 AC6: a row refused with %s says why', async (reason, text) => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { rows: [{ rowNumber: 1, name: 'Mária Kováčová', age: 34, sex: 'F', status: 'invalid', reason, nickname: 'Majka' }] })));
    renderDialog();
    expect(within(await showPreview()).getByText(text)).toBeInTheDocument();
  });
});
