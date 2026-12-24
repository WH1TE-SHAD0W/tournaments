// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// REG-008 items 1, 2, 3, 6 and 14 on the console's players page (#1414). Synthetic names (docs/05-slovak.md).
interface FakePlayer {
  id: string;
  name: string;
  showName: boolean;
  nickname: string | null;
  oddNickname: string | null;
  status: string;
}
const person = (id: string, name: string, nickname: string | null = null, oddNickname: string | null = null, status = 'active'): FakePlayer => ({ id, name, showName: nickname === null, nickname, oddNickname, status });
const full = (p: FakePlayer) => ({ age: 30, sex: 'M', phone: null, email: null, source: 'qr', divisionId: null, divisionManual: false, isDuplicate: false, createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-01T08:00:00.000Z', ...p });

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Body = Record<string, unknown>;

/** The players routes: a save is stored, and `odd` is worked out again on every read, as the server does. */
function fakeServer(players: FakePlayer[], options: { refuse?: { status: number; code: string; field?: string }; loseFirstAnswer?: boolean } = {}) {
  const writes: { method: string; body: Body; requestId: string | null }[] = [];
  let lose = options.loseFirstAnswer === true;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', divisions: [] });
    if (url.pathname === '/api/admin/players/duplicates') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') return reply(200, { players: players.map(full) });
    const body = JSON.parse(String(init?.body)) as Body;
    writes.push({ method, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
    if (lose) {
      lose = false;
      throw new TypeError('Failed to fetch');
    }
    if (options.refuse) return reply(options.refuse.status, { code: options.refuse.code, field: options.refuse.field });
    if (method === 'POST') return reply(201, { player: full(person('new', String(body.name), (body.nickname as string) ?? null)) });
    const target = players.find((p) => url.pathname.endsWith(`/${p.id}`))!;
    if (body.showName === true) Object.assign(target, { showName: true, nickname: null, oddNickname: null });
    else if (body.nickname !== undefined) Object.assign(target, { showName: false, nickname: body.nickname, oddNickname: null });
    return reply(200, { player: full(target) });
  }));
  return writes;
}

function renderScreen() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PlayersScreen />
    </QueryClientProvider>,
  );
}
const form = () => document.querySelector('form.admin-form-grid') as HTMLFormElement;
const box = () => within(form()).getByRole('checkbox', { name: 'Zobraziť meno hráča verejne' });
const nicknameBox = () => within(form()).getByLabelText(/Prezývka/);
const submit = () => fireEvent.submit(form());
async function openEdit(name: string) {
  const table = await screen.findByRole('table');
  fireEvent.click(within(table).getByRole('button', { name: `Upraviť hráča ${name}` }));
}
async function openAdd() {
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('button', { name: 'Pridať hráča' }));
  fireEvent.change(within(form()).getByLabelText(/Meno a priezvisko/), { target: { value: 'Jakub Kováč' } });
  fireEvent.change(within(form()).getByLabelText(/Vek/), { target: { value: '24' } });
  fireEvent.change(within(form()).getByLabelText(/Pohlavie/), { target: { value: 'M' } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('REG-008: the nickname on the console players page', () => {
  it('REG-008 AC6: the row shows the nickname after the real name, only for a player who has one', async () => {
    fakeServer([person('a', 'Jakub Kováč', 'Kubo'), person('b', 'Peter Novák')]);
    renderScreen();
    const cells = within(await screen.findByRole('table')).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[2]!);
    expect(cells[0]!.querySelector('strong')).toHaveTextContent(/^Jakub Kováč · Kubo$/);
    expect(cells[0]!.querySelector('.player-nickname')).toHaveTextContent('Kubo');
    expect(cells[1]!.querySelector('strong')).toHaveTextContent(/^Peter Novák$/);
  });

  it('REG-008 AC1: the add form has the box ticked and no nickname; unticked it asks for one and sends it', async () => {
    const writes = fakeServer([person('b', 'Peter Novák')]);
    renderScreen();
    await openAdd();
    expect(box()).toBeChecked();
    expect(within(form()).queryByLabelText(/Prezývka/)).toBeNull();
    fireEvent.click(box());
    submit();
    expect(await screen.findByText('Zadajte prezývku (2 až 30 znakov).')).toBeInTheDocument();
    expect(nicknameBox()).toHaveFocus();
    expect(writes).toHaveLength(0);
    fireEvent.change(nicknameBox(), { target: { value: 'Kubo' } });
    submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({ name: 'Jakub Kováč', showName: false, nickname: 'Kubo' });
  });

  it('REG-008 AC14: a nickname typed before the box was ticked again is not sent', async () => {
    const writes = fakeServer([person('b', 'Peter Novák')]);
    renderScreen();
    await openAdd();
    fireEvent.click(box());
    fireEvent.change(nicknameBox(), { target: { value: 'Kubo' } });
    fireEvent.click(box());
    submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).not.toHaveProperty('nickname');
    expect(writes[0]!.body).not.toHaveProperty('showName');
  });

  it('REG-008 AC14: ticking the box in the edit form sends only the shown name, and the nickname is gone', async () => {
    const writes = fakeServer([person('a', 'Jakub Kováč', 'Kubo')]);
    renderScreen();
    await openEdit('Jakub Kováč');
    expect(box()).not.toBeChecked();
    expect(nicknameBox()).toHaveValue('Kubo');
    fireEvent.click(box());
    submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ showName: true });
    await waitFor(() => expect(screen.queryByText('Kubo')).toBeNull());
  });

  it('REG-008 AC14: a nickname left behind a box ticked again is no change: the form closes without asking', async () => {
    fakeServer([person('a', 'Jakub Kováč')]);
    renderScreen();
    await openEdit('Jakub Kováč');
    fireEvent.click(box());
    fireEvent.change(nicknameBox(), { target: { value: 'Kubo' } });
    fireEvent.click(box());
    fireEvent.click(within(form()).getByRole('button', { name: 'Zrušiť' }));
    await waitFor(() => expect(form()).toBeNull());
  });

  it('REG-008 AC6: the withdraw question names the player with the nickname', async () => {
    fakeServer([person('a', 'Jakub Kováč', 'Kubo')]);
    renderScreen();
    fireEvent.click(within(await screen.findByRole('table')).getByRole('button', { name: 'Odhlásiť hráča Jakub Kováč' }));
    expect(within(await screen.findByRole('dialog')).getByRole('heading')).toHaveTextContent('Jakub Kováč · Kubo');
  });

  it('REG-007 AC5: an edit of another field leaves the nickname out of the request', async () => {
    const writes = fakeServer([person('a', 'Jakub Kováč', 'Kubo')]);
    renderScreen();
    await openEdit('Jakub Kováč');
    fireEvent.change(within(form()).getByLabelText(/Vek/), { target: { value: '31' } });
    submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ age: 31 });
  });

  it('REG-007 AC5: a nickname saved again after a lost answer is the same request, with the same request id', async () => {
    const writes = fakeServer([person('a', 'Jakub Kováč')], { loseFirstAnswer: true });
    renderScreen();
    await openEdit('Jakub Kováč');
    fireEvent.click(box());
    fireEvent.change(nicknameBox(), { target: { value: 'Kubo' } });
    submit();
    await within(form()).findByRole('alert');
    submit();
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[0]!.body).toEqual({ showName: false, nickname: 'Kubo' });
    expect(writes[1]!.body).toEqual(writes[0]!.body);
    expect(writes[0]!.requestId).toBeTruthy();
    expect(writes[1]!.requestId).toBe(writes[0]!.requestId);
  });

  it.each([
    [409, 'NICKNAME_TAKEN', 'Táto prezývka sa už používa. Zvoľte inú.'],
    [400, 'VALIDATION_ERROR', 'Táto prezývka nie je povolená. Zvoľte inú.'],
  ])('REG-008 AC2: the server refusal %s %s is shown at the nickname, which takes the focus', async (status, code, text) => {
    fakeServer([person('a', 'Jakub Kováč')], { refuse: { status, code, field: 'nickname' } });
    renderScreen();
    await openEdit('Jakub Kováč');
    fireEvent.click(box());
    fireEvent.change(nicknameBox(), { target: { value: 'Kubo' } });
    submit();
    expect(await screen.findByText(text)).toBeInTheDocument();
    await waitFor(() => expect(nicknameBox()).toHaveFocus());
  });

  it('REG-008 AC3: odd nicknames are listed with the reason; the button opens the edit form and the warning goes once the nickname changes', async () => {
    fakeServer([person('a', 'Jakub Kováč', 'xkqzvw', 'no_vowel'), person('b', 'Peter Novák', 'Peťo'), person('c', 'Ján Varga')]);
    renderScreen();
    const summary = await screen.findByText('Nezvyčajné prezývky: 1 hráč');
    const warning = summary.closest('details')!;
    expect(warning).not.toHaveAttribute('open');
    fireEvent.click(summary);
    expect(within(warning).getByText('Bez samohlásky')).toBeInTheDocument();
    expect(warning).not.toHaveTextContent('Peter Novák');
    fireEvent.click(within(warning).getByRole('button', { name: 'Upraviť hráča Jakub Kováč · xkqzvw' }));
    fireEvent.change(nicknameBox(), { target: { value: 'Kubo' } });
    submit();
    await waitFor(() => expect(screen.queryByText(/Nezvyčajné prezývky/)).toBeNull());
  });

  it('REG-008 AC3: without an odd nickname there is no warning', async () => {
    fakeServer([person('b', 'Peter Novák', 'Peťo')]);
    renderScreen();
    await screen.findByRole('table');
    expect(screen.queryByText(/Nezvyčajné prezývky/)).toBeNull();
  });
});
