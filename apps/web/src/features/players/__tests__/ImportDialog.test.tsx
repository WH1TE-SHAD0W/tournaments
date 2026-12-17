// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { ImportDialog } from '../ImportDialog';
import type { AdminPlayer } from '../players-api';

// Synthetic Slovak names (docs/05-slovak.md). A fake server keeps the players in memory: it applies an import once per
// request id, as the server does, so a lost answer sent again with the same id never imports twice.

const EXISTING: AdminPlayer = {
  id: 'p1',
  name: 'Mária Kováčová',
  age: 34,
  sex: 'F',
  status: 'active',
  source: 'qr',
  divisionId: null,
  phone: null,
  email: null,
  createdAt: '2026-12-01T08:00:00Z',
};

const CSV = ['Mária Kováčová;34;F', 'Peter Novák;40;M', 'Ján Varga;x;M'].join('\r\n');

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Fake {
  /** Every save the fake applied (the text and the parent confirmation only; no names are logged). */
  applied: number;
  /** The request ids the save came with, in order. */
  saveIds: string[];
  /** When set, the next save is applied and then its answer is lost (the connection drops). */
  loseNextAnswer: boolean;
  /** Replies of earlier request ids: a repeated id gets the stored answer, never a second import. */
  stored: Map<string, unknown>;
  saveResult: unknown;
}

function fakeServer(options: { loseNextAnswer?: boolean; saveResult?: unknown } = {}): Fake {
  return {
    applied: 0,
    saveIds: [],
    loseNextAnswer: options.loseNextAnswer ?? false,
    stored: new Map(),
    saveResult: options.saveResult ?? { importedCount: 2, duplicateCount: 0, waitlistedCount: 0, errors: [{ rowNumber: 3, reason: 'AGE_INVALID' }] },
  };
}

function installFetch(fake: Fake) {
  const stub = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const requestId = new Headers(init?.headers).get('X-Request-ID') ?? '';
    if (url.pathname === '/api/admin/players/import/preview') {
      return reply(200, {
        rows: [
          { rowNumber: 1, name: 'Mária Kováčová', age: 34, sex: 'F', status: 'possible_duplicate', reason: 'SAME_NAME_AGE_AS_EXISTING_PLAYER', matchesPlayerId: 'p1' },
          { rowNumber: 2, name: 'Peter Novák', age: 40, sex: 'M', status: 'valid' },
          { rowNumber: 3, name: 'Ján Varga', age: null, ageText: 'x', sex: 'M', status: 'invalid', reason: 'AGE_INVALID' },
        ],
      });
    }
    if (url.pathname === '/api/admin/players/import/execute') {
      fake.saveIds.push(requestId);
      if (fake.stored.has(requestId)) return reply(201, fake.stored.get(requestId));
      fake.applied += 1;
      fake.stored.set(requestId, fake.saveResult);
      if (fake.loseNextAnswer) {
        fake.loseNextAnswer = false;
        throw new TypeError('connection lost');
      }
      return reply(201, fake.saveResult);
    }
    return reply(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', stub);
  return stub;
}

function renderDialog(onClose = vi.fn(), onSaved = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ImportDialog players={[EXISTING]} onClose={onClose} onSaved={onSaved} />
    </QueryClientProvider>,
  );
  return { onClose, onSaved };
}

const pasteText = (text: string) => fireEvent.change(screen.getByLabelText('Zoznam hráčov'), { target: { value: text } });
const previewButton = () => screen.getByRole('button', { name: 'Zobraziť náhľad' });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('REG-007 AC2: the import shows a preview of every row before anything is saved', () => {
  it('REG-007 AC2: counts on top, and each row as valid, invalid (with the reason) or a possible duplicate (which player)', async () => {
    const fake = fakeServer();
    installFetch(fake);
    renderDialog();
    pasteText(CSV);
    fireEvent.click(previewButton());
    expect(await screen.findByText('Riadkov: 3. V poriadku: 1. Možné duplicity: 1. Neplatné: 1. Pridá sa: 2.')).toBeInTheDocument();
    const table = screen.getByRole('region', { name: 'Náhľad riadkov' });
    expect(within(table).getByText('Možná duplicita, pridá sa: rovnaký ako hráč Mária Kováčová.')).toBeInTheDocument();
    expect(within(table).getByText('V poriadku')).toBeInTheDocument();
    expect(within(table).getByText('Vek musí byť číslo od 4 do 100.')).toBeInTheDocument();
    expect(fake.applied).toBe(0);
  });

  it('REG-007 AC2: the save is not offered until the shown preview is the text in the box', async () => {
    installFetch(fakeServer());
    renderDialog();
    pasteText(CSV);
    fireEvent.click(previewButton());
    await screen.findByText(/Riadkov: 3/);
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovať' }));
    expect(screen.getByRole('button', { name: 'Importovať 2 hráčov' })).toBeInTheDocument();
    // A change of the text drops the preview: the old rows can no longer be saved.
    pasteText(`${CSV}\r\nLucia Szabová;30;F`);
    expect(screen.queryByRole('region', { name: 'Náhľad riadkov' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Importovať/ })).not.toBeInTheDocument();
  });

  it('REG-007 AC2: the parent or guardian checkbox is unchecked at first and changes what the preview says', async () => {
    installFetch(fakeServer());
    renderDialog();
    const box = screen.getByRole('checkbox', { name: /Rodič alebo zákonný zástupca/ });
    expect(box).not.toBeChecked();
    pasteText(CSV);
    fireEvent.click(previewButton());
    await screen.findByText(/Riadkov: 3/);
    fireEvent.click(box);
    // The checkbox changed: the preview is no longer the answer for this import.
    expect(screen.queryByText(/Riadkov: 3/)).not.toBeInTheDocument();
  });
});

describe('REG-007 AC2: a confirmed save and its answer', () => {
  it('REG-007 AC2: the confirmation says what is added and what is left out; the answer is shown row by row', async () => {
    const fake = fakeServer();
    installFetch(fake);
    const { onSaved } = renderDialog();
    pasteText(CSV);
    fireEvent.click(previewButton());
    await screen.findByText(/Riadkov: 3/);
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovať' }));
    expect(screen.getByText('Pridajú sa 2 hráči.')).toBeInTheDocument();
    expect(screen.getByText('Z toho 1 možná duplicita sa pridá a označí.')).toBeInTheDocument();
    expect(screen.getByText('Vynechá sa 1 neplatný riadok.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Importovať 2 hráčov' }));
    expect(await screen.findByText('Importovaných hráčov: 2. Z toho možné duplicity: 0. Na čakacej listine: 0. Nepridaných riadkov: 1.')).toBeInTheDocument();
    expect(screen.getByText('Riadok 3 sa nepridal: Vek musí byť číslo od 4 do 100.')).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(fake.applied).toBe(1);
  });

  it('REG-007 AC2: a lost answer is sent again with the same request id, and the import is saved once', async () => {
    const fake = fakeServer({ loseNextAnswer: true });
    installFetch(fake);
    const { onSaved } = renderDialog();
    pasteText(CSV);
    fireEvent.click(previewButton());
    await screen.findByText(/Riadkov: 3/);
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovať' }));
    fireEvent.click(screen.getByRole('button', { name: 'Importovať 2 hráčov' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Odpoveď servera nedorazila');
    // The server applied the first save; the screen says it is not known and offers the same save again.
    expect(fake.applied).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Odoslať znova' }));
    expect(await screen.findByText(/Importovaných hráčov: 2/)).toBeInTheDocument();
    expect(fake.saveIds).toHaveLength(2);
    expect(fake.saveIds[1]).toBe(fake.saveIds[0]);
    expect(fake.applied).toBe(1);
    expect(onSaved).toHaveBeenCalled();
  });

  it('REG-007 AC2: after a lost answer the lists are read again, and closing says the import may be saved; Escape keeps the dialog', async () => {
    const fake = fakeServer({ loseNextAnswer: true });
    installFetch(fake);
    const { onClose, onSaved } = renderDialog();
    pasteText(CSV);
    fireEvent.click(previewButton());
    await screen.findByText(/Riadkov: 3/);
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovať' }));
    fireEvent.click(screen.getByRole('button', { name: 'Importovať 2 hráčov' }));
    await screen.findByRole('alert');
    expect(onSaved).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    const ask = screen.getByRole('alertdialog', { name: 'Zatvoriť bez importu?' });
    expect(ask).toHaveTextContent('Odpoveď servera nedorazila, takže import mohol byť uložený.');
    // The safe default takes the focus when the prompt opens; a second Escape keeps the import.
    expect(screen.getByRole('button', { name: 'Zostať' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('REG-007 AC2: the pool changed between preview and save: the reply decides, waitlisted and skipped rows are counted', async () => {
    installFetch(fakeServer({ saveResult: { importedCount: 1, duplicateCount: 0, waitlistedCount: 1, errors: [{ rowNumber: 2, reason: 'REGISTRATION_FULL' }] } }));
    renderDialog();
    pasteText(CSV);
    fireEvent.click(previewButton());
    await screen.findByText(/Riadkov: 3/);
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovať' }));
    fireEvent.click(screen.getByRole('button', { name: 'Importovať 2 hráčov' }));
    expect(await screen.findByText('Importovaných hráčov: 1. Z toho možné duplicity: 0. Na čakacej listine: 1. Nepridaných riadkov: 1.')).toBeInTheDocument();
    expect(screen.getByText('Riadok 2 sa nepridal: Kapacita turnaja je naplnená a čakacia listina je vypnutá.')).toBeInTheDocument();
  });
});

describe('REG-007 AC2: closing with an unsaved import asks first', () => {
  it('REG-007 AC2: Escape with a text in the box asks; staying keeps the import, leaving closes it', async () => {
    installFetch(fakeServer());
    const { onClose } = renderDialog();
    pasteText(CSV);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alertdialog', { name: 'Zatvoriť bez importu?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Zostať' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Zostať' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Zatvoriť bez importu' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('REG-007 AC2: an empty box closes at once', () => {
    installFetch(fakeServer());
    const { onClose } = renderDialog();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('REG-007 AC2: a refused preview is said and saves nothing', () => {
  it('REG-007 AC2: a refused preview says the server reason and saves nothing', async () => {
    const stub = vi.fn(async () => reply(400, { code: 'VALIDATION_ERROR', field: 'content' }));
    vi.stubGlobal('fetch', stub);
    renderDialog();
    pasteText(CSV);
    await act(async () => {
      fireEvent.click(previewButton());
    });
    expect(await screen.findByText('Zoznam má viac ako 500 riadkov. Rozdeľte ho na dva importy.')).toBeInTheDocument();
    await waitFor(() => expect(stub).toHaveBeenCalledTimes(1));
  });
});

describe('REG-007 AC2: a file over 400,000 bytes is refused before it is read', () => {
  it('REG-007 AC2: the size is checked first, so a huge file is never read into the dialog', async () => {
    installFetch(fakeServer());
    renderDialog();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const huge = new File([new Uint8Array(400_001)], 'velky.csv', { type: 'text/csv' });
    fireEvent.change(input, { target: { files: [huge] } });
    expect(await screen.findByText('Zoznam má viac ako 100 000 znakov. Rozdeľte ho na dva importy.')).toBeInTheDocument();
    expect(screen.getByLabelText('Zoznam hráčov')).toHaveValue('');
  });
});
