// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { SystemScreen } from '../SystemScreen';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Request-ID': 'r' } });
const copy = () => new Response('PGDMP', { status: 200, headers: { 'Content-Disposition': 'attachment; filename="choppa-20261228T080000Z.dump"', 'X-Request-ID': 'r' } });
const MB = 1024 * 1024;
const ENTRIES = [
  { id: 'e2', kind: 'import', at: '2026-12-28T09:00:00.000Z', who: 'spravca@example.test', sizeBytes: 2.5 * MB },
  { id: 'e1', kind: 'export', at: '2026-12-28T08:00:00.000Z', who: 'spravca@example.test', sizeBytes: 1.25 * MB },
];

interface Opts {
  status?: () => Response;
  exported?: () => Response | Promise<Response>;
  imported?: () => Response | Promise<Response>;
}

function fakeServer(opts: Opts = {}) {
  const calls: Array<{ path: string; id: string | null; body: unknown; type: string | null }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://localhost').pathname.replace('/api/admin/system', '');
    const headers = new Headers(init?.headers);
    if (path !== '') calls.push({ path, id: headers.get('X-Request-ID'), body: init?.body, type: headers.get('Content-Type') });
    if (path === '/export') return (opts.exported ?? copy)();
    if (path === '/import') return (opts.imported ?? (() => reply(200, { sizeBytes: 5, matchesInPlay: 0 })))();
    return (opts.status ?? (() => reply(200, { entries: ENTRIES, matchesInPlay: 0, maxImportBytes: 50 * MB })))();
  }));
  return calls;
}

function renderScreen() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SystemScreen />
    </QueryClientProvider>,
  );
}

const FILE = new File(['PGDMP rows'], 'moja zaloha.dump');
async function chooseFile(file: File = FILE) {
  fireEvent.change(await screen.findByLabelText('Súbor zálohy'), { target: { files: [file] } });
}
async function confirmDialog() {
  const dialog = await screen.findByRole('dialog', { name: 'Nahradiť celú databázu?' });
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'obnoviť' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Obnoviť databázu' }));
  return dialog;
}

describe('ADM-023: the "Systém" section', () => {
  const savedNames: string[] = [];
  beforeEach(() => {
    savedNames.length = 0;
    URL.createObjectURL = vi.fn(() => 'blob:copy');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      savedNames.push(this.download);
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('ADM-023 AC1, AC2: "Záloha teraz" downloads a copy under the server\'s name, with a request id', async () => {
    const calls = fakeServer();
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Záloha teraz' }));
    expect(await screen.findByText('Záloha je stiahnutá.')).toBeInTheDocument();
    expect(savedNames).toEqual(['choppa-20261228T080000Z.dump']);
    expect(calls).toEqual([expect.objectContaining({ path: '/export', id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string })]);
  });

  it('ADM-023 AC2: a failed copy says why and saves nothing; one over the import limit says so', async () => {
    let answer = () => reply(503, { code: 'SERVER_BUSY' });
    fakeServer({ exported: () => answer(), status: () => reply(200, { entries: [], matchesInPlay: 3, maxImportBytes: 2 }) });
    renderScreen();
    // The export is never refused for a running match.
    fireEvent.click(await screen.findByRole('button', { name: 'Záloha teraz' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server je práve vyťažený');
    expect(savedNames).toEqual([]);
    answer = copy;
    fireEvent.click(screen.getByRole('button', { name: 'Záloha teraz' }));
    expect(await screen.findByText(/príliš veľká na obnovenie na tejto stránke/)).toBeInTheDocument();
  });

  it('ADM-023 AC7: the list shows the kind, time, admin and size, newest first', async () => {
    fakeServer();
    renderScreen();
    const rows = within(await screen.findByRole('list', { name: 'Posledné zálohy a obnovenia' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/Obnovenie zo zálohy.*2026.*2,50 MB.*spravca@example\.test/);
    expect(rows[1]).toHaveTextContent(/Stiahnutá záloha.*1,25 MB/);
  });

  it('ADM-023 AC3: while a match is being played no copy can be chosen, and the screen says why', async () => {
    fakeServer({ status: () => reply(200, { entries: [], matchesInPlay: 2, maxImportBytes: 50 * MB }) });
    renderScreen();
    expect(await screen.findByText('Obnoviť sa teraz nedá: práve sa hrajú 2 zápasy.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vybrať zálohu' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Záloha teraz' })).toBeEnabled();
  });

  it('ADM-023 Default, PRV-004 AC5: the confirmation says what is lost and what comes back; only the typed word turns it on', async () => {
    const calls = fakeServer();
    renderScreen();
    expect(await screen.findByText(/Hráč, ktorého neskôr vymažete, v ňom zostane/)).toBeInTheDocument();
    await chooseFile();
    const dialog = await screen.findByRole('dialog', { name: 'Nahradiť celú databázu?' });
    for (const text of [/nie je v zálohe, zmizne/, /záznam zmien/, /znova prihlásiť/, /Vrátia sa hráči vymazaní.*vek, pohlavie, telefón a e-mail/, /Najprv sa stiahne záloha/]) {
      expect(within(dialog).getByText(text)).toBeInTheDocument();
    }
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    const confirm = within(dialog).getByRole('button', { name: 'Obnoviť databázu' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'OBNOVI' } });
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('ADM-023 Default: an import saves a fresh copy first, then sends the file itself', async () => {
    const calls = fakeServer({ imported: () => reply(200, { sizeBytes: 5, matchesInPlay: 1 }) });
    renderScreen();
    await chooseFile();
    await confirmDialog();
    expect(await screen.findByText(/Databáza je obnovená zo zálohy\. V zálohe sa hral 1 zápas a teraz znova beží/)).toBeInTheDocument();
    expect(calls.map((c) => c.path)).toEqual(['/export', '/import']);
    expect(savedNames).toEqual(['choppa-20261228T080000Z.dump']);
    expect(calls[1]!.body).toBe(FILE);
    expect(calls[1]!.type).toBe('application/octet-stream');
  });

  it('ADM-023 Default: without the fresh copy nothing is imported', async () => {
    const calls = fakeServer({ exported: () => reply(500, { code: 'INTERNAL_ERROR' }) });
    renderScreen();
    await chooseFile();
    const dialog = await confirmDialog();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Aktuálnu databázu sa nepodarilo zálohovať, preto sa nič neobnovilo.');
    expect(calls.map((c) => c.path)).toEqual(['/export']);
  });

  it('ADM-023 AC5: a refused file says why; the next try has a new request id', async () => {
    const calls = fakeServer({ imported: () => reply(400, { code: 'BACKUP_INVALID' }) });
    renderScreen();
    await chooseFile();
    const dialog = await confirmDialog();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Nič sa nezmenilo. Súbor nie je záloha tejto aplikácie alebo je poškodený.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Obnoviť databázu' }));
    await waitFor(() => expect(calls.filter((c) => c.path === '/import')).toHaveLength(2));
    const ids = calls.filter((c) => c.path === '/import').map((c) => c.id);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('ADM-023 AC5: a file over the limit is refused before anything is sent', async () => {
    const calls = fakeServer({ status: () => reply(200, { entries: [], matchesInPlay: 0, maxImportBytes: 4 }) });
    renderScreen();
    await chooseFile();
    expect(await screen.findByRole('alert')).toHaveTextContent('Súbor je príliš veľký');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('ADM-023 Default: after a lost answer the same file goes again under the same id, without a second copy', async () => {
    let lost = true;
    let busy = false;
    const calls = fakeServer({
      imported: () => {
        if (busy) return reply(503, { code: 'SERVER_BUSY' });
        if (lost) return Promise.reject(new TypeError('network'));
        return reply(200, { sizeBytes: 5, matchesInPlay: 0 });
      },
    });
    renderScreen();
    await chooseFile();
    const dialog = await confirmDialog();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('nevieme, či sa záloha obnovila');
    lost = false;
    // The first import still runs, so the repeat finds the server busy: that says nothing about the first one.
    busy = true;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Obnoviť databázu' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('nevieme, či sa záloha obnovila');
    busy = false;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Obnoviť databázu' }));
    expect(await screen.findByText('Databáza je obnovená zo zálohy.')).toBeInTheDocument();
    expect(calls.map((c) => c.path)).toEqual(['/export', '/import', '/import', '/import']);
    expect(new Set(calls.slice(1).map((c) => c.id)).size).toBe(1);
  });

  it('ADM-023 AC8: an organiser who opens the address sees that it is for the platform admin only', async () => {
    fakeServer({ status: () => reply(403, { code: 'FORBIDDEN' }) });
    renderScreen();
    expect(await screen.findByRole('alert')).toHaveTextContent('Túto časť môže otvoriť iba správca platformy.');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
