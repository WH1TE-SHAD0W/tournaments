// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import skErrors from '@/locales/sk/errors.json';
import { DiplomaTemplateCard } from '../DiplomaTemplateCard';
import { ExportsScreen } from '../ExportsScreen';
import { captureSaves, file, json } from './fake-server';

const BASE = '/api/admin/t/t1/diploma-template';
const MAX = 10 * 1024 * 1024;

const SAVED = {
  template: {
    places: {
      '1': { contentType: 'image/png', sha256: 'a'.repeat(64), slot: { x: 30, y: 120, width: 150, height: 20 }, color: '#1a1a1a', fontSize: 36 },
      '2': { contentType: 'image/png', sha256: 'b'.repeat(64), slot: { x: 30, y: 120, width: 150, height: 20 }, color: '#1a1a1a', fontSize: 36 },
      '3': { contentType: 'application/pdf', sha256: 'c'.repeat(64), slot: { x: 30, y: 120, width: 150, height: 20 }, color: '#1a1a1a', fontSize: 36 },
    },
    updatedAt: '2026-12-19T10:00:00.000Z',
  },
};
const DRAFT = { draft: 'signed-draft-token', places: SAVED.template.places, expiresAt: '2026-12-19T11:00:00.000Z' };

interface Call {
  method: string;
  path: string;
  body: BodyInit | null | undefined;
}
type Handler = (call: Call) => Response | Promise<Response>;

/**
 * A fake server for the diploma template routes, keyed by `METHOD path`. Every request is kept (method, path, body)
 * for the checks; an unknown route answers 404.
 */
function fakeTemplateServer(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const routes: Record<string, Handler> = {
    [`GET ${BASE}`]: () => json(200, { template: null }),
    [`POST ${BASE}/check`]: () => json(200, DRAFT),
    [`POST ${BASE}/preview`]: () => file('%PDF-1.7 draft preview', 'application/pdf', 'diplom-ukazka.pdf'),
    [`PUT ${BASE}`]: () => json(200, SAVED),
    [`GET ${BASE}/preview.pdf`]: () => file('%PDF-1.7 saved preview', 'application/pdf', 'diplom-ukazka.pdf'),
    [`DELETE ${BASE}`]: () => json(200, { deleted: true }),
    ...overrides,
  };
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(raw, 'http://localhost').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    const call = { method, path, body: init?.body };
    calls.push(call);
    const handler = routes[`${method} ${path}`];
    return handler ? handler(call) : json(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', fetchMock);
  const sent = (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path);
  return { calls, sent };
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <DiplomaTemplateCard />
    </QueryClientProvider>,
  );
  return client;
}

/** A new tab as `window.open` hands it back: where it was sent, and whether it was closed. */
function fakeTab() {
  return { location: { href: '' }, close: vi.fn() };
}

function diploma(name: string, type = 'image/png', size?: number) {
  const f = new File(['diploma artwork'], name, { type });
  if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
  return f;
}

async function card() {
  const article = await screen.findByRole('article', { name: 'Šablóna diplomu' });
  await waitFor(() => expect(within(article).queryByText('Zisťujem stav šablóny…')).not.toBeInTheDocument());
  return article;
}

const slot = (article: HTMLElement, place: 1 | 2 | 3) => within(article).getByRole('group', { name: `${place}. miesto` });

function choose(article: HTMLElement, place: 1 | 2 | 3, f: File) {
  const input = within(article).getByLabelText(`Súbor diplomu: ${place}. miesto`);
  fireEvent.change(input, { target: { files: [f] } });
}

function chooseAll(article: HTMLElement) {
  choose(article, 1, diploma('prve-miesto.png'));
  choose(article, 2, diploma('druhe-miesto.jpg', 'image/jpeg'));
  choose(article, 3, diploma('tretie-miesto.pdf', 'application/pdf'));
}

const button = (article: HTMLElement, name: string) => within(article).getByRole('button', { name });

async function checkAll(article: HTMLElement) {
  chooseAll(article);
  fireEvent.click(button(article, 'Skontrolovať diplomy'));
  await within(article).findByText(/Diplomy sú skontrolované\./);
}

describe('ADM-015: the diploma template card', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/admin/t/t1/export');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
  });

  it('ADM-015 AC1: without a template the card offers three upload slots, one each for 1st, 2nd and 3rd place', async () => {
    const { sent } = fakeTemplateServer();
    captureSaves();
    renderCard();
    const article = await card();
    expect(sent('GET', BASE)).toHaveLength(1);
    expect(within(article).getByText('Turnaj zatiaľ nemá šablónu, diplomy sa tlačia v základnom vzhľade.')).toBeInTheDocument();
    for (const place of [1, 2, 3] as const) {
      expect(slot(article, place)).toBeInTheDocument();
      expect(within(article).getByLabelText(`Súbor diplomu: ${place}. miesto`)).toHaveAttribute('type', 'file');
    }
    expect(within(article).queryByRole('button', { name: 'Nahradiť' })).not.toBeInTheDocument();
    expect(within(article).queryByRole('button', { name: 'Odstrániť' })).not.toBeInTheDocument();
  });

  it('ADM-015 AC1: the check is offered only once all three diplomas are chosen', async () => {
    const { calls } = fakeTemplateServer();
    captureSaves();
    renderCard();
    const article = await card();
    const check = button(article, 'Skontrolovať diplomy');
    expect(check).toBeDisabled();
    choose(article, 1, diploma('prve-miesto.png'));
    choose(article, 2, diploma('druhe-miesto.png'));
    expect(check).toBeDisabled();
    fireEvent.click(check);
    choose(article, 3, diploma('tretie-miesto.png'));
    expect(check).toBeEnabled();
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  });

  it('ADM-015 AC1, AC6: three uploads are checked, previewed and saved, and the card then shows the saved template with Nahradiť and Odstrániť', async () => {
    const { sent } = fakeTemplateServer();
    const { blobs, saved: downloads } = captureSaves();
    const tab = fakeTab();
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const client = renderCard();
    const article = await card();

    chooseAll(article);
    expect(within(slot(article, 1)).getByText('prve-miesto.png')).toBeInTheDocument();
    expect(within(slot(article, 3)).getByText('tretie-miesto.pdf')).toBeInTheDocument();
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    await within(article).findByText(/Diplomy sú skontrolované\./);
    // The pressed button is gone: focus moves to the card's heading, not to the top of the page.
    await waitFor(() => expect(within(article).getByRole('heading', { name: 'Šablóna diplomu' })).toHaveFocus());

    // The three files go as multipart fields place1, place2 and place3.
    const [check] = sent('POST', `${BASE}/check`);
    expect(check).toBeDefined();
    const form = check!.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect((form.get('place1') as File).name).toBe('prve-miesto.png');
    expect((form.get('place2') as File).name).toBe('druhe-miesto.jpg');
    expect((form.get('place3') as File).name).toBe('tretie-miesto.pdf');

    // Item 10: Save waits for the preview.
    expect(button(article, 'Uložiť')).toBeDisabled();
    expect(within(article).getByText('Uložiť sa dá až po otvorení ukážky.')).toBeInTheDocument();

    fireEvent.click(button(article, 'Ukážka'));
    expect(open).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(tab.location.href).toMatch(/^blob:/));
    const [preview] = sent('POST', `${BASE}/preview`);
    expect(JSON.parse(preview!.body as string)).toEqual({ draft: 'signed-draft-token' });
    expect(await blobs.get(tab.location.href)!.text()).toBe('%PDF-1.7 draft preview');
    expect(downloads).toHaveLength(0);

    await waitFor(() => expect(button(article, 'Uložiť')).toBeEnabled());
    expect(within(article).queryByText('Uložiť sa dá až po otvorení ukážky.')).not.toBeInTheDocument();
    fireEvent.click(button(article, 'Uložiť'));

    expect(await within(article).findByText('Šablóna je uložená.')).toBeInTheDocument();
    await waitFor(() => expect(within(article).getByRole('heading', { name: 'Šablóna diplomu' })).toHaveFocus());
    const [put] = sent('PUT', BASE);
    expect(JSON.parse(put!.body as string)).toEqual({ draft: 'signed-draft-token' });
    expect(within(article).getByText(/^Šablóna je uložená \(.+\)\. Diplomy všetkých kategórií sa tlačia na ňu\.$/)).toBeInTheDocument();
    expect(button(article, 'Nahradiť')).toBeEnabled();
    expect(button(article, 'Odstrániť')).toBeEnabled();
    expect(button(article, 'Ukážka')).toBeEnabled();
    expect(within(article).queryByLabelText('Súbor diplomu: 1. miesto')).not.toBeInTheDocument();
    expect(client.getQueryData(['admin', 'exports', 'diploma-template', 't1'])).toEqual({ updatedAt: SAVED.template.updatedAt });
  });

  it('ADM-015 AC10 (Default): Save stays disabled until the preview has been opened, and nothing is saved before', async () => {
    const { sent } = fakeTemplateServer();
    captureSaves();
    vi.spyOn(window, 'open').mockReturnValue(fakeTab() as unknown as Window);
    renderCard();
    const article = await card();
    await checkAll(article);
    const save = button(article, 'Uložiť');
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(sent('PUT', BASE)).toHaveLength(0);
    expect(sent('POST', `${BASE}/preview`)).toHaveLength(0);
  });

  it('ADM-015 AC10 (Default): a preview that fails does not unlock Save', async () => {
    fakeTemplateServer({ [`POST ${BASE}/preview`]: () => json(500, { code: 'INTERNAL_ERROR' }) });
    captureSaves();
    const tab = fakeTab();
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderCard();
    const article = await card();
    await checkAll(article);
    fireEvent.click(button(article, 'Ukážka'));
    expect(await within(article).findByRole('alert')).toHaveTextContent(skErrors.INTERNAL_ERROR);
    expect(tab.close).toHaveBeenCalled();
    expect(button(article, 'Uložiť')).toBeDisabled();
  });

  it('ADM-015 AC1: Zrušiť on a checked draft drops it and returns to empty upload slots, so nothing can be saved', async () => {
    fakeTemplateServer();
    captureSaves();
    vi.spyOn(window, 'open').mockReturnValue(fakeTab() as unknown as Window);
    renderCard();
    const article = await card();
    await checkAll(article);
    fireEvent.click(button(article, 'Zrušiť'));
    expect(button(article, 'Skontrolovať diplomy')).toBeDisabled();
    expect(within(article).queryByRole('button', { name: 'Uložiť' })).not.toBeInTheDocument();
  });

  it('ADM-015 AC6: the preview opens the server\'s PDF as a blob URL in a new tab, never a server URL', async () => {
    const { calls } = fakeTemplateServer();
    const { blobs } = captureSaves();
    const tab = fakeTab();
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderCard();
    const article = await card();
    await checkAll(article);
    fireEvent.click(button(article, 'Ukážka'));
    await waitFor(() => expect(tab.location.href).not.toBe(''));
    expect(tab.location.href).toMatch(/^blob:/);
    expect(tab.location.href).not.toContain('/api/');
    expect(blobs.get(tab.location.href)!.type).toBe('application/pdf');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    // window.open got an empty address (opened inside the click), never the route.
    expect(vi.mocked(window.open).mock.calls.every(([url]) => url === '')).toBe(true);
    expect(calls.map((c) => c.path)).toContain(`${BASE}/preview`);
  });

  it('ADM-015 AC10 (Default): when the browser blocks the tab, the preview is saved as a file, the card says so and Save is unlocked', async () => {
    fakeTemplateServer();
    const { saved } = captureSaves();
    vi.spyOn(window, 'open').mockReturnValue(null);
    renderCard();
    const article = await card();
    await checkAll(article);
    fireEvent.click(button(article, 'Ukážka'));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.filename).toBe('diplom-ukazka.pdf');
    expect(await saved[0]!.blob.text()).toBe('%PDF-1.7 draft preview');
    expect(
      await within(article).findByText('Prehliadač nedovolil otvoriť novú kartu, preto sa ukážka stiahla ako súbor.'),
    ).toBeInTheDocument();
    expect(button(article, 'Uložiť')).toBeEnabled();
  });

  it('ADM-015 AC6: a saved template\'s preview comes from GET preview.pdf and opens as a blob URL', async () => {
    const { sent } = fakeTemplateServer({ [`GET ${BASE}`]: () => json(200, SAVED) });
    const { blobs } = captureSaves();
    const tab = fakeTab();
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderCard();
    const article = await card();
    expect(within(article).getByText(/^Šablóna je uložená \(/)).toBeInTheDocument();
    fireEvent.click(button(article, 'Ukážka'));
    await waitFor(() => expect(tab.location.href).toMatch(/^blob:/));
    expect(sent('GET', `${BASE}/preview.pdf`)).toHaveLength(1);
    expect(await blobs.get(tab.location.href)!.text()).toBe('%PDF-1.7 saved preview');
  });

  it('ADM-015 AC10 (Default): a file over 10 MB is refused on its slot before any request is sent', async () => {
    const { calls } = fakeTemplateServer();
    captureSaves();
    renderCard();
    const article = await card();
    choose(article, 1, diploma('prve-miesto.png'));
    choose(article, 2, diploma('velky-diplom.png', 'image/png', MAX + 1));
    choose(article, 3, diploma('tretie-miesto.png'));
    const second = slot(article, 2);
    expect(within(second).getByRole('alert')).toHaveTextContent(skErrors.DIPLOMA_FILE_INVALID);
    expect(within(second).queryByText('velky-diplom.png')).not.toBeInTheDocument();
    expect(within(second).getByLabelText('Súbor diplomu: 2. miesto')).toHaveAttribute('aria-invalid', 'true');
    expect(within(slot(article, 1)).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(slot(article, 3)).queryByRole('alert')).not.toBeInTheDocument();
    expect(button(article, 'Skontrolovať diplomy')).toBeDisabled();
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  });

  it('ADM-015 AC10 (Default): a file of exactly 10 MB is accepted and sent', async () => {
    const { sent } = fakeTemplateServer();
    captureSaves();
    renderCard();
    const article = await card();
    choose(article, 1, diploma('prve-miesto.png', 'image/png', MAX));
    choose(article, 2, diploma('druhe-miesto.png'));
    choose(article, 3, diploma('tretie-miesto.png'));
    expect(within(slot(article, 1)).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    await within(article).findByText(/Diplomy sú skontrolované\./);
    expect(sent('POST', `${BASE}/check`)).toHaveLength(1);
  });

  it('ADM-015 AC10 (Default): choosing a smaller file after a too-large one clears the slot\'s refusal', async () => {
    fakeTemplateServer();
    captureSaves();
    renderCard();
    const article = await card();
    choose(article, 2, diploma('velky-diplom.png', 'image/png', MAX + 1));
    expect(within(slot(article, 2)).getByRole('alert')).toBeInTheDocument();
    choose(article, 2, diploma('druhe-miesto.png'));
    expect(within(slot(article, 2)).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(slot(article, 2)).getByText('druhe-miesto.png')).toBeInTheDocument();
  });

  it('ADM-015 AC4: a refused file (400 DIPLOMA_FILE_INVALID, field place3) shows its Slovak text on the 3rd place slot', async () => {
    fakeTemplateServer({ [`POST ${BASE}/check`]: () => json(400, { code: 'DIPLOMA_FILE_INVALID', field: 'place3' }) });
    captureSaves();
    renderCard();
    const article = await card();
    chooseAll(article);
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    const third = slot(article, 3);
    expect(await within(third).findByRole('alert')).toHaveTextContent(skErrors.DIPLOMA_FILE_INVALID);
    expect(within(slot(article, 1)).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(slot(article, 2)).queryByRole('alert')).not.toBeInTheDocument();
    // Nothing saved: no draft, no Save; the admin can try again.
    expect(within(article).queryByRole('button', { name: 'Uložiť' })).not.toBeInTheDocument();
    expect(button(article, 'Skontrolovať diplomy')).toBeEnabled();
  });

  it('ADM-015 AC4: no slot found (422 DIPLOMA_SLOT_NOT_FOUND, field place2) shows its Slovak text on the 2nd place slot', async () => {
    const { sent } = fakeTemplateServer({
      [`POST ${BASE}/check`]: () => json(422, { code: 'DIPLOMA_SLOT_NOT_FOUND', field: 'place2' }),
    });
    captureSaves();
    renderCard();
    const article = await card();
    chooseAll(article);
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    const second = slot(article, 2);
    expect(await within(second).findByRole('alert')).toHaveTextContent(skErrors.DIPLOMA_SLOT_NOT_FOUND);
    expect(within(second).getByLabelText('Súbor diplomu: 2. miesto')).toHaveAttribute('aria-invalid', 'true');
    expect(within(slot(article, 1)).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(slot(article, 3)).queryByRole('alert')).not.toBeInTheDocument();
    expect(sent('PUT', BASE)).toHaveLength(0);
    expect(within(article).queryByRole('button', { name: 'Uložiť' })).not.toBeInTheDocument();
  });

  it('ADM-015 AC4: analysis unavailable (503 DIPLOMA_ANALYSIS_UNAVAILABLE, no field) shows its Slovak text on the card, and a retry can succeed', async () => {
    let attempts = 0;
    const { sent } = fakeTemplateServer({
      [`POST ${BASE}/check`]: () => (++attempts === 1 ? json(503, { code: 'DIPLOMA_ANALYSIS_UNAVAILABLE' }) : json(200, DRAFT)),
    });
    captureSaves();
    renderCard();
    const article = await card();
    chooseAll(article);
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    await waitFor(() => expect(within(article).getAllByRole('alert')).toHaveLength(1));
    const alert = within(article).getByRole('alert');
    expect(alert).toHaveTextContent(skErrors.DIPLOMA_ANALYSIS_UNAVAILABLE);
    for (const place of [1, 2, 3] as const) expect(within(slot(article, place)).queryByRole('alert')).not.toBeInTheDocument();
    // The files stay chosen, so the admin can try again at once.
    expect(within(slot(article, 1)).getByText('prve-miesto.png')).toBeInTheDocument();
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    await within(article).findByText(/Diplomy sú skontrolované\./);
    expect(within(article).queryByRole('alert')).not.toBeInTheDocument();
    expect(sent('POST', `${BASE}/check`)).toHaveLength(2);
  });

  it('ADM-015 AC4: a 400 VALIDATION_ERROR without a field shows its Slovak text on the card', async () => {
    fakeTemplateServer({ [`POST ${BASE}/check`]: () => json(400, { code: 'VALIDATION_ERROR' }) });
    captureSaves();
    renderCard();
    const article = await card();
    chooseAll(article);
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    await waitFor(() => expect(within(article).getAllByRole('alert')).toHaveLength(1));
    expect(within(article).getByRole('alert')).toHaveTextContent(skErrors.VALIDATION_ERROR);
    for (const place of [1, 2, 3] as const) expect(within(slot(article, place)).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ADM-015 AC4: a 400 VALIDATION_ERROR naming field place1 shows its Slovak text on the 1st place slot', async () => {
    fakeTemplateServer({ [`POST ${BASE}/check`]: () => json(400, { code: 'VALIDATION_ERROR', field: 'place1' }) });
    captureSaves();
    renderCard();
    const article = await card();
    chooseAll(article);
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    expect(await within(slot(article, 1)).findByRole('alert')).toHaveTextContent(skErrors.VALIDATION_ERROR);
  });

  it('ADM-015 AC4: a refusal on one slot is replaced by the next check\'s answer, not kept beside it', async () => {
    let attempts = 0;
    fakeTemplateServer({
      [`POST ${BASE}/check`]: () =>
        ++attempts === 1
          ? json(422, { code: 'DIPLOMA_SLOT_NOT_FOUND', field: 'place1' })
          : json(400, { code: 'DIPLOMA_FILE_INVALID', field: 'place3' }),
    });
    captureSaves();
    renderCard();
    const article = await card();
    chooseAll(article);
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    await within(slot(article, 1)).findByRole('alert');
    fireEvent.click(button(article, 'Skontrolovať diplomy'));
    expect(await within(slot(article, 3)).findByRole('alert')).toHaveTextContent(skErrors.DIPLOMA_FILE_INVALID);
    expect(within(slot(article, 1)).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ADM-015 AC6: an expired draft (400, field draft) on the preview returns to the upload with the expiry text', async () => {
    fakeTemplateServer({ [`POST ${BASE}/preview`]: () => json(400, { code: 'VALIDATION_ERROR', field: 'draft' }) });
    captureSaves();
    const tab = fakeTab();
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderCard();
    const article = await card();
    await checkAll(article);
    fireEvent.click(button(article, 'Ukážka'));
    expect(await within(article).findByRole('alert')).toHaveTextContent('Kontrola diplomov už neplatí. Skontrolujte ich prosím znova.');
    expect(tab.close).toHaveBeenCalled();
    expect(within(article).getByLabelText('Súbor diplomu: 1. miesto')).toBeInTheDocument();
    expect(button(article, 'Skontrolovať diplomy')).toBeInTheDocument();
    expect(within(article).queryByRole('button', { name: 'Uložiť' })).not.toBeInTheDocument();
    expect(within(article).queryByText(/Diplomy sú skontrolované\./)).not.toBeInTheDocument();
  });

  it('ADM-015 AC1: an expired draft (400, field draft) on save returns to the upload and nothing is saved', async () => {
    const { sent } = fakeTemplateServer({ [`PUT ${BASE}`]: () => json(400, { code: 'VALIDATION_ERROR', field: 'draft' }) });
    captureSaves();
    vi.spyOn(window, 'open').mockReturnValue(fakeTab() as unknown as Window);
    const client = renderCard();
    const article = await card();
    await checkAll(article);
    fireEvent.click(button(article, 'Ukážka'));
    await waitFor(() => expect(button(article, 'Uložiť')).toBeEnabled());
    fireEvent.click(button(article, 'Uložiť'));
    expect(await within(article).findByRole('alert')).toHaveTextContent('Kontrola diplomov už neplatí. Skontrolujte ich prosím znova.');
    expect(sent('PUT', BASE)).toHaveLength(1);
    expect(within(article).getByLabelText('Súbor diplomu: 1. miesto')).toBeInTheDocument();
    expect(within(article).queryByRole('button', { name: 'Uložiť' })).not.toBeInTheDocument();
    expect(within(article).queryByRole('button', { name: 'Odstrániť' })).not.toBeInTheDocument();
    expect(client.getQueryData(['admin', 'exports', 'diploma-template', 't1'])).toBeNull();
  });

  it('ADM-015 AC1: Nahradiť offers the upload again and Zrušiť returns to the saved template without a request', async () => {
    const { calls } = fakeTemplateServer({ [`GET ${BASE}`]: () => json(200, SAVED) });
    captureSaves();
    renderCard();
    const article = await card();
    fireEvent.click(button(article, 'Nahradiť'));
    expect(within(article).getByLabelText('Súbor diplomu: 1. miesto')).toBeInTheDocument();
    expect(within(article).queryByText('Turnaj zatiaľ nemá šablónu, diplomy sa tlačia v základnom vzhľade.')).not.toBeInTheDocument();
    choose(article, 1, diploma('prve-miesto.png'));
    fireEvent.click(button(article, 'Zrušiť'));
    expect(button(article, 'Nahradiť')).toBeInTheDocument();
    expect(within(article).queryByLabelText('Súbor diplomu: 1. miesto')).not.toBeInTheDocument();
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  });

  it('ADM-015 AC1: uploading again replaces the saved template (check, preview and PUT from the saved state)', async () => {
    const { sent } = fakeTemplateServer({
      [`GET ${BASE}`]: () => json(200, SAVED),
      [`PUT ${BASE}`]: () => json(200, { template: { ...SAVED.template, updatedAt: '2026-12-19T12:30:00.000Z' } }),
    });
    captureSaves();
    vi.spyOn(window, 'open').mockReturnValue(fakeTab() as unknown as Window);
    const client = renderCard();
    const article = await card();
    fireEvent.click(button(article, 'Nahradiť'));
    await checkAll(article);
    fireEvent.click(button(article, 'Ukážka'));
    await waitFor(() => expect(button(article, 'Uložiť')).toBeEnabled());
    fireEvent.click(button(article, 'Uložiť'));
    expect(await within(article).findByText('Šablóna je uložená.')).toBeInTheDocument();
    expect(sent('PUT', BASE)).toHaveLength(1);
    expect(button(article, 'Nahradiť')).toBeInTheDocument();
    expect(client.getQueryData(['admin', 'exports', 'diploma-template', 't1'])).toEqual({ updatedAt: '2026-12-19T12:30:00.000Z' });
  });

  it('ADM-015 AC1: Odstrániť asks for confirmation and Zrušiť keeps the template without a request', async () => {
    const { sent } = fakeTemplateServer({ [`GET ${BASE}`]: () => json(200, SAVED) });
    captureSaves();
    renderCard();
    const article = await card();
    fireEvent.click(button(article, 'Odstrániť'));
    const dialog = screen.getByRole('dialog', { name: 'Odstrániť šablónu diplomu?' });
    expect(within(dialog).getByText('Odstránenie sa nedá vrátiť späť.')).toBeInTheDocument();
    const cancel = within(dialog).getByRole('button', { name: 'Zrušiť' });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent('DELETE', BASE)).toHaveLength(0);
    expect(button(article, 'Odstrániť')).toHaveFocus();
    expect(within(article).getByText(/^Šablóna je uložená \(/)).toBeInTheDocument();
  });

  it('ADM-015 AC1: Escape closes the delete confirmation without deleting', async () => {
    const { sent } = fakeTemplateServer({ [`GET ${BASE}`]: () => json(200, SAVED) });
    captureSaves();
    renderCard();
    const article = await card();
    fireEvent.click(button(article, 'Odstrániť'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent('DELETE', BASE)).toHaveLength(0);
  });

  it('ADM-015 AC1: confirming the deletion sends DELETE, then the card offers the upload again', async () => {
    const { sent } = fakeTemplateServer({ [`GET ${BASE}`]: () => json(200, SAVED) });
    captureSaves();
    const client = renderCard();
    const article = await card();
    fireEvent.click(button(article, 'Odstrániť'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť šablónu' }));
    expect(await within(article).findByText('Šablóna je odstránená. Diplomy sa tlačia v základnom vzhľade.')).toBeInTheDocument();
    expect(sent('DELETE', BASE)).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(article).getByLabelText('Súbor diplomu: 1. miesto')).toBeInTheDocument();
    expect(within(article).getByText('Turnaj zatiaľ nemá šablónu, diplomy sa tlačia v základnom vzhľade.')).toBeInTheDocument();
    expect(within(article).queryByRole('button', { name: 'Odstrániť' })).not.toBeInTheDocument();
    expect(client.getQueryData(['admin', 'exports', 'diploma-template', 't1'])).toBeNull();
  });

  it('ADM-015 AC1: a refused deletion keeps the dialog open with the reason and reads the state again', async () => {
    const { sent } = fakeTemplateServer({
      [`GET ${BASE}`]: () => json(200, SAVED),
      [`DELETE ${BASE}`]: () => json(403, { code: 'FORBIDDEN' }),
    });
    captureSaves();
    renderCard();
    const article = await card();
    fireEvent.click(button(article, 'Odstrániť'));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Odstrániť šablónu' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/^Šablóna nebola odstránená\. /);
    await waitFor(() => expect(sent('GET', BASE)).toHaveLength(2));
    expect(within(article).getByText(/^Šablóna je uložená \(/)).toBeInTheDocument();
  });

  it('ADM-015 AC1: a failed status read shows the error and a retry, never "no template"', async () => {
    let attempts = 0;
    fakeTemplateServer({
      [`GET ${BASE}`]: () => (++attempts === 1 ? json(500, { code: 'INTERNAL_ERROR' }) : json(200, { template: null })),
    });
    captureSaves();
    renderCard();
    const article = await screen.findByRole('article', { name: 'Šablóna diplomu' });
    expect(await within(article).findByText('Stav šablóny sa nepodarilo načítať.')).toBeInTheDocument();
    expect(within(article).queryByText('Turnaj zatiaľ nemá šablónu, diplomy sa tlačia v základnom vzhľade.')).not.toBeInTheDocument();
    expect(within(article).queryByLabelText('Súbor diplomu: 1. miesto')).not.toBeInTheDocument();
    fireEvent.click(button(article, 'Skúsiť znova'));
    expect(await within(article).findByText('Turnaj zatiaľ nemá šablónu, diplomy sa tlačia v základnom vzhľade.')).toBeInTheDocument();
  });

  it('ADM-015 AC1: a file name with markup is shown as plain text', async () => {
    fakeTemplateServer();
    captureSaves();
    renderCard();
    const article = await card();
    const name = '<img src=x onerror=alert(1)>.png';
    choose(article, 1, diploma(name));
    expect(within(slot(article, 1)).getByText(name)).toBeInTheDocument();
    expect(article.querySelector('img')).toBeNull();
  });

  it('ADM-015 AC1: outside a chosen tournament\'s console address the card shows nothing and asks nothing', () => {
    window.history.pushState({}, '', '/admin/export');
    const { calls } = fakeTemplateServer();
    renderCard();
    expect(screen.queryByRole('article', { name: 'Šablóna diplomu' })).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('ADM-015 AC1: the template card is part of the export section of the chosen tournament', async () => {
    fakeTemplateServer({ [`GET /api/admin/t/t1/divisions`]: () => json(200, []) });
    captureSaves();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    render(
      <QueryClientProvider client={client}>
        <ExportsScreen />
      </QueryClientProvider>,
    );
    const article = await card();
    expect(within(article).getByRole('heading', { name: 'Šablóna diplomu' })).toBeInTheDocument();
    expect(within(article).getByLabelText('Súbor diplomu: 3. miesto')).toBeInTheDocument();
  });
});
