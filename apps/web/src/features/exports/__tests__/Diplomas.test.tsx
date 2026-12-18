// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { ExportsScreen } from '../ExportsScreen';
import { captureSaves, fakeServer, json } from './fake-server';

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <ExportsScreen />
    </QueryClientProvider>,
  );
}

async function card(name: string) {
  const article = await screen.findByRole('article', { name });
  await waitFor(() => expect(within(article).queryByText('Zisťujem stav konečného poradia…')).not.toBeInTheDocument());
  return article;
}

/** A new tab as `window.open` hands it back: where it was sent, and whether it was closed. */
function fakeTab() {
  return { location: { href: '' }, close: vi.fn() };
}

describe('ADM-008: printing the diplomas', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('ADM-008 AC1: the print action opens the server\'s diplomas PDF in a new tab for the browser to print', async () => {
    const { paths } = fakeServer();
    const { saved, blobs } = captureSaves();
    const tab = fakeTab();
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderScreen();
    const zeny = await card('Ženy');
    expect(within(zeny).getByText('Diplomy sa otvoria v novej karte (A4 na výšku), odkiaľ ich vytlačíte.')).toBeInTheDocument();
    fireEvent.click(within(zeny).getByRole('button', { name: 'Tlačiť diplomy: Ženy' }));
    // The tab opens inside the click, before the answer, so a pop-up blocker lets it through.
    expect(open).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(tab.location.href).toMatch(/^blob:/));
    expect(paths).toContain('/api/admin/export/divisions/d-zeny/diplomas.pdf');
    const pdf = blobs.get(tab.location.href)!;
    expect(pdf.type).toBe('application/pdf');
    expect(await pdf.text()).toBe('%PDF-1.7 diplomas');
    // The server's PDF is shown as it is: nothing is re-rendered in the browser and nothing is saved.
    expect(saved).toHaveLength(0);
    expect(tab.close).not.toHaveBeenCalled();
  });

  it('ADM-008 AC2: the card says the diplomas are A4 portrait for places 1 to 3, as the server builds them', async () => {
    fakeServer();
    captureSaves();
    renderScreen();
    const zeny = await card('Ženy');
    expect(within(zeny).getByText(/diplomy pre 1\. až 3\. miesto/)).toBeInTheDocument();
    expect(within(zeny).getByText(/A4 na výšku/)).toBeInTheDocument();
  });

  it('ADM-008 AC1: a division without final placings cannot print diplomas yet', async () => {
    const { paths } = fakeServer();
    captureSaves();
    const open = vi.spyOn(window, 'open');
    renderScreen();
    const muzi = await card('Muži 18–35');
    const print = within(muzi).getByRole('button', { name: 'Tlačiť diplomy: Muži 18–35' });
    expect(print).toBeDisabled();
    fireEvent.click(print);
    expect(open).not.toHaveBeenCalled();
    expect(paths).not.toContain('/api/admin/export/divisions/d-muzi/diplomas.pdf');
  });

  it('ADM-008 AC1: a refusal closes the empty tab and shows its Slovak text', async () => {
    fakeServer({ '/api/admin/export/divisions/d-zeny/diplomas.pdf': () => json(409, { code: 'INVALID_STATE', field: 'placings' }) });
    captureSaves();
    const tab = fakeTab();
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderScreen();
    const zeny = await card('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Tlačiť diplomy: Ženy' }));
    expect(await within(zeny).findByRole('alert')).toHaveTextContent('Konečné poradie tejto kategórie ešte nie je určené.');
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe('');
  });

  it('ADM-008 AC1: when the browser blocks the new tab, the diplomas PDF is saved instead and the card says so', async () => {
    fakeServer();
    const { saved } = captureSaves();
    vi.spyOn(window, 'open').mockReturnValue(null);
    renderScreen();
    const zeny = await card('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Tlačiť diplomy: Ženy' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].filename).toBe('diplomy-zeny.pdf');
    expect(
      await within(zeny).findByText('Prehliadač nedovolil otvoriť novú kartu, preto sa diplomy stiahli ako súbor.'),
    ).toBeInTheDocument();
  });
});
