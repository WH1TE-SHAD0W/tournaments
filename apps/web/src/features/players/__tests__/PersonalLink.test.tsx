// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// REG-007 items 8, 9, 11, 13 and 14, ADM-003 item 3 (#1632, #1643). Synthetic players and tokens (docs/05-slovak.md).
const TOKEN = 'test-token-not-real';
const person = (id: string, name: string, status = 'active', extra: object = {}) => ({ id, name, age: 31, sex: 'M', phone: null, email: null, status, source: 'admin', divisionId: null, arrivedAt: null, deleted: false, updatedAt: '2026-12-29T07:00:00.000Z', isDuplicate: false, ...extra });
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const LINK = { personalToken: TOKEN, tournamentId: 'zimny' };
const REPEAT = { ...LINK, personalToken: null };

type Step = Response | 'lost' | Promise<Response>;
function fakeServer({ add = [], renew = [], show = [] }: { add?: Step[]; renew?: Step[]; show?: Step[] } = {}) {
  const db = [person('p1', 'Ján Varga'), person('p2', 'Peter Novák', 'withdrawn'), person('p3', 'Lucia Sokolová', 'waitlist'), person('p4', 'Anonymný hráč', 'active', { deleted: true })];
  const posts: Array<{ path: string; requestId: string | null }> = [];
  const reads: string[] = [];
  const next = (steps: Step[]) => {
    const step = steps.shift();
    if (!step) throw new Error('no answer left');
    if (step === 'lost') throw new TypeError('Failed to fetch');
    return step;
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'POST') posts.push({ path: url.pathname, requestId: new Headers(init?.headers).get('X-Request-ID') });
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Zimný pohár', date: '2026-12-29', venue: 'Bratislava', divisions: [] });
    if (url.pathname === '/api/admin/players/duplicates') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') return reply(200, { players: db });
    if (url.pathname === '/api/admin/divisions') return reply(200, []);
    if (url.pathname === '/api/admin/players' && method === 'POST') return next(add);
    if (url.pathname.endsWith('/personal-link') && method === 'POST') return next(renew);
    if (url.pathname.endsWith('/personal-link') && method === 'GET') {
      reads.push(url.pathname);
      return next(show);
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  }));
  return { posts, reads };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><PlayersScreen /></QueryClientProvider>);
  return client;
}
const newLinkButton = (name: string) => screen.findByRole('button', { name: `Nový odkaz pre hráča ${name}` });
const showButton = (name: string) => screen.findByRole('button', { name: `Odkaz a QR hráča ${name}` });
const dialog = () => screen.findByRole('dialog');
const confirm = async () => fireEvent.click(within(await dialog()).getByRole('button', { name: 'Vytvoriť nový odkaz' }));
const URL_TEXT = `${window.location.origin}/t/zimny/player?token=${TOKEN}`;

async function fillAndAdd() {
  fireEvent.click(await screen.findByRole('button', { name: 'Pridať hráča' }));
  fireEvent.change(screen.getByLabelText(/^Meno a priezvisko/), { target: { value: 'Zuzana Bieliková' } });
  fireEvent.change(screen.getByLabelText(/^Vek/), { target: { value: '28' } });
  fireEvent.change(screen.getByLabelText(/^Pohlavie/), { target: { value: 'F' } });
  submitAdd();
}
const submitAdd = () => fireEvent.submit(document.querySelector('form.admin-form-grid')!);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe('REG-007: the player\'s personal link in the players list', () => {
  it('REG-007 AC8: after an add the link, its QR code and a copy button show; nothing is stored in the browser', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    fakeServer({ add: [reply(201, { player: person('p9', 'Zuzana Bieliková'), ...LINK })] });
    const client = renderScreen();
    await fillAndAdd();

    const box = await dialog();
    expect(within(box).getByRole('heading', { name: 'Osobný odkaz hráča Zuzana Bieliková' })).toBeInTheDocument();
    expect(within(box).getByText('Nechajte hráča naskenovať QR kód telefónom.')).toBeInTheDocument();
    expect(within(box).getByText(URL_TEXT)).toBeInTheDocument();
    expect(within(box).getByRole('img', { name: 'QR kód s osobným odkazom hráča' })).toBeInTheDocument();
    const done = within(box).getByRole('button', { name: 'Hotovo' });
    expect(done).toHaveFocus();
    fireEvent.click(within(box).getByRole('button', { name: 'Kopírovať odkaz' }));
    expect(await within(box).findByText('Odkaz je skopírovaný.')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(URL_TEXT);

    fireEvent.click(done);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Hráč bol pridaný.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pridať hráča' })).toHaveFocus());
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(TOKEN);
    // Nor in the query client, once the form has gone.
    await waitFor(() => expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state.data ?? null))).not.toContain(TOKEN));
  });

  it('REG-007 AC8: a refused copy says so and leaves the link to mark by hand', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: async () => { throw new Error('denied'); } } }));
    fakeServer({ renew: [reply(200, LINK)] });
    renderScreen();
    fireEvent.click(await newLinkButton('Ján Varga'));
    await confirm();
    fireEvent.click(await screen.findByRole('button', { name: 'Kopírovať odkaz' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Odkaz sa nepodarilo skopírovať.');
    expect(screen.getByText(URL_TEXT)).toBeInTheDocument();
  });

  it('REG-007 AC9, ADM-003 AC3: "Nový odkaz" asks first, a cancel sends nothing, a confirm shows the new link', async () => {
    const { posts } = fakeServer({ renew: [reply(200, LINK)] });
    renderScreen();
    const button = await newLinkButton('Ján Varga');
    fireEvent.click(button);
    expect(within(await dialog()).getByText(/^Starý odkaz prestane fungovať\./)).toBeInTheDocument();
    expect(within(await dialog()).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(button).toHaveFocus());
    expect(posts).toEqual([]);

    fireEvent.click(button);
    await confirm();
    expect(await screen.findByText(URL_TEXT)).toBeInTheDocument();
    expect(posts.map((p) => p.path)).toEqual(['/api/admin/players/p1/personal-link']);
    fireEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
    await waitFor(() => expect(button).toHaveFocus());
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it('REG-007 AC10, AC13: every status has both actions, a deleted player\'s row has none', async () => {
    fakeServer();
    renderScreen();
    for (const name of ['Ján Varga', 'Peter Novák', 'Lucia Sokolová']) {
      expect(await newLinkButton(name)).toBeEnabled();
      expect(await showButton(name)).toBeEnabled();
    }
    expect(screen.queryByRole('button', { name: /odkaz.*Anonymný hráč/i })).toBeNull();
  });

  it('REG-007 AC11: after a lost answer the same request id is sent again, and its answer without the link points to "Odkaz a QR"', async () => {
    const { posts } = fakeServer({ renew: ['lost', reply(200, REPEAT)] });
    renderScreen();
    fireEvent.click(await newLinkButton('Ján Varga'));
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Nie je isté, či sa nový odkaz vytvoril');
    await confirm();
    expect(await screen.findByText(/starý už nefunguje\. Nový zobrazíte tlačidlom Odkaz a QR/)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'QR kód s osobným odkazom hráča' })).toBeNull();
    expect(new Set(posts.map((p) => p.requestId)).size).toBe(1);
  });

  it('REG-007 AC9: a double tap on the confirmation sends one request, so the link stays on the screen', async () => {
    const { posts } = fakeServer({ renew: [reply(200, LINK), reply(200, REPEAT)] });
    renderScreen();
    fireEvent.click(await newLinkButton('Ján Varga'));
    const submit = within(await dialog()).getByRole('button', { name: 'Vytvoriť nový odkaz' });
    // Two native clicks before React draws the disabled button.
    act(() => {
      submit.click();
      submit.click();
    });
    expect(await screen.findByText(URL_TEXT)).toBeInTheDocument();
    expect(posts).toHaveLength(1);
  });

  it('REG-007 AC11: a refusal after a lost answer stays uncertain, because the first request may have made the link', async () => {
    fakeServer({ renew: ['lost', reply(500, { code: 'INTERNAL_ERROR' })] });
    renderScreen();
    fireEvent.click(await newLinkButton('Ján Varga'));
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Nie je isté');
    await confirm();
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vytvoriť nový odkaz' })).toBeEnabled());
    expect(screen.getByRole('alert')).toHaveTextContent('Nie je isté');
  });

  it('REG-007 AC11: an add repeated after a lost answer says the player is saved and points to "Odkaz a QR"', async () => {
    fakeServer({ add: ['lost', reply(201, { player: person('p9', 'Zuzana Bieliková'), ...REPEAT })] });
    renderScreen();
    await fillAndAdd();
    expect(await screen.findByText(/Nie je spojenie so serverom/)).toBeInTheDocument();
    submitAdd();
    expect(await screen.findByText(/^Hráč je uložený\. Jeho odkaz zobrazíte tlačidlom Odkaz a QR/)).toBeInTheDocument();
  });

  it('REG-007 AC10: a player who is gone closes the dialog with a notice; another refusal says the old link still works', async () => {
    fakeServer({ renew: [reply(403, { code: 'FORBIDDEN' }), reply(404, { code: 'NOT_FOUND' })] });
    renderScreen();
    fireEvent.click(await newLinkButton('Ján Varga'));
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Nový odkaz sa nevytvoril. Starý funguje ďalej.');
    await confirm();
    expect(await screen.findByText(/^Hráč sa v turnaji nenašiel, nový odkaz sa nevytvoril\./)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('REG-007 AC13, ADM-003 AC3: "Odkaz a QR" reads the current link once, shows it with the QR code and leaves nothing behind', async () => {
    const { posts, reads } = fakeServer({ show: [reply(200, LINK), reply(200, LINK)] });
    const client = renderScreen();
    const button = await showButton('Ján Varga');
    expect(reads).toEqual([]);
    fireEvent.click(button);
    expect(await screen.findByText(URL_TEXT)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'QR kód s osobným odkazom hráča' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hotovo' })).toHaveFocus();
    // Every read is audited: coming back to the tab does not read again.
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads).toEqual(['/api/admin/players/p1/personal-link']);
    expect(posts).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(button).toHaveFocus());
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(TOKEN);
    await waitFor(() => expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data ?? null))).not.toContain(TOKEN));
    // It can be opened again.
    fireEvent.click(button);
    expect(await screen.findByText(URL_TEXT)).toBeInTheDocument();
    expect(reads).toHaveLength(2);
  });

  it('REG-007 AC14: without a readable copy it says so and leads to "Nový odkaz" with its confirmation', async () => {
    const { posts } = fakeServer({ show: [reply(409, { code: 'LINK_COPY_UNAVAILABLE' })], renew: [reply(200, LINK)] });
    renderScreen();
    const button = await showButton('Ján Varga');
    fireEvent.click(button);
    expect(await screen.findByText(/^Tento odkaz sa nedá zobraziť/)).toBeInTheDocument();
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Nový odkaz' }));
    expect(within(await dialog()).getByText(/^Starý odkaz prestane fungovať\./)).toBeInTheDocument();
    expect(posts).toEqual([]);
    await confirm();
    expect(await screen.findByText(URL_TEXT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('REG-007 AC13: without a network the dialog says so at once and offers to try again', async () => {
    fakeServer({ show: ['lost'] });
    renderScreen();
    const button = await showButton('Ján Varga');
    onlineManager.setOnline(false);
    try {
      fireEvent.click(button);
      expect(await screen.findByRole('alert')).toHaveTextContent('Nie je spojenie so serverom.');
      expect(screen.getByRole('button', { name: 'Skúsiť znova' })).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('REG-007 AC13: a failed read says so and can be tried again; a player who is gone leaves a notice', async () => {
    let lose = () => {};
    const slow = new Promise<Response>((_, reject) => { lose = () => reject(new TypeError('Failed to fetch')); });
    fakeServer({ show: ['lost', slow, reply(200, LINK), reply(404, { code: 'NOT_FOUND' })] });
    renderScreen();
    fireEvent.click(await showButton('Ján Varga'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Odkaz sa nepodarilo načítať. Nie je spojenie so serverom.');
    const retry = screen.getByRole('button', { name: 'Skúsiť znova' });
    retry.focus();
    fireEvent.click(retry);
    // The button goes while the link is read again; the focus stays in the dialog, also after a second failure.
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    lose();
    await screen.findByRole('button', { name: 'Skúsiť znova' });
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByText(URL_TEXT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
    fireEvent.click(await showButton('Lucia Sokolová'));
    expect(await screen.findByText('Hráč sa v turnaji nenašiel. Zoznam sa obnovuje.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
