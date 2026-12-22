// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SponsorsPanel } from '../SponsorsPanel';
import type { Sponsor, SponsorBody } from '../sponsors-model';

// Synthetic sponsors only. The fake answers as /api/admin/t/:id/sponsors does (SPN-002, SPN-003); `override` replaces an
// answer with a refusal or a lost answer. The real server is behind the end-to-end spec (e2e/admin-sponsors.spec.ts).
const BASE = '/api/admin/t/t1/sponsors';
interface Seen { method: string; path: string; requestId: string | null; body: unknown }
type Override = (seen: Seen) => Response | 'network' | null;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sponsor = (id: string, name: string, changes: Partial<Sponsor> = {}): Sponsor => ({
  id, name, category: 'other', publicText: null, websiteUrl: null, cateringItem: null, thankYouText: null, logo: null, ...changes,
});

function fakeSponsors(initial: Sponsor[], override?: Override) {
  const state = { rows: [...initial] };
  const seen: Seen[] = [];
  let made = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(raw, 'http://localhost').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : init?.body;
    const entry = { method, path, requestId: new Headers(init?.headers).get('X-Request-ID'), body };
    seen.push(entry);
    const forced = override?.(entry);
    if (forced === 'network') throw new TypeError('network down');
    if (forced) return forced;
    const [id, part] = path.slice(BASE.length + 1).split('/');
    if (method === 'GET') return json(200, { sponsors: state.rows });
    if (method === 'POST') {
      const row = { ...sponsor(`new-${++made}`, ''), ...(body as SponsorBody) };
      state.rows.push(row);
      return json(201, row);
    }
    if (id === 'order') {
      state.rows = (body as { ids: string[] }).ids.map((x) => state.rows.find((r) => r.id === x)!);
      return json(200, { sponsors: state.rows });
    }
    const index = state.rows.findIndex((r) => r.id === id);
    if (index < 0) return json(404, { code: 'NOT_FOUND' });
    if (method === 'DELETE' && !part) {
      state.rows.splice(index, 1);
      return json(200, { deleted: true });
    }
    const change = part === 'logo' ? { logo: method === 'PUT' ? { version: 'abc123' } : null } : (body as SponsorBody);
    state.rows[index] = { ...state.rows[index]!, ...change };
    return json(200, state.rows[index]);
  }));
  return { seen, state, writes: () => seen.filter((s) => s.method !== 'GET') };
}

async function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SponsorsPanel />
    </QueryClientProvider>,
  );
  await screen.findByRole('region', { name: 'Sponzori' });
  await waitFor(() => expect(screen.queryByText('Načítavajú sa sponzori…')).toBeNull());
  return client;
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const names = (region: string) => within(screen.getByRole('region', { name: region })).getAllByRole('listitem').map((li) => li.querySelector('strong')?.textContent);

const ITEM = 'OBČERSTVENIE';
const THANKS = 'POĎAKOVANIE (NEPOVINNÉ)';
const PEKAREN = sponsor('a', 'Pekáreň Kováč', { category: 'catering', cateringItem: 'Hot dog' });
const MASIAR = sponsor('b', 'Mäsiarstvo Horný', { category: 'catering', cateringItem: 'Klobása' });
const BANKA = sponsor('c', 'Testovacia banka', { category: 'main', logo: { version: 'v9' } });

describe('SPN-006: the sponsors panel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
    window.history.replaceState(null, '', '/admin/t/t1/setup');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('SPN-006 AC1, AC3: lists name, category and logo, grouped as on the public card', async () => {
    fakeSponsors([PEKAREN, MASIAR, BANKA]);
    await renderPanel();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Hlavný partner', 'Partner občerstvenia']);
    expect(names('Partner občerstvenia')).toEqual(['Pekáreň Kováč', 'Mäsiarstvo Horný']);
    expect(screen.getByAltText('Logo: Testovacia banka')).toHaveAttribute('src', '/api/public/t/t1/sponsors/c/logo?v=v9');
    expect(screen.queryByAltText('Logo: Pekáreň Kováč')).toBeNull();
  });

  it('SPN-006 AC3: states the logo types and size and asks not to enter players’ names', async () => {
    fakeSponsors([]);
    await renderPanel();
    expect(screen.getByText('Názvy, texty a logá sponzorov sú verejné. Nezadávajte mená hráčov.')).toBeInTheDocument();
    expect(screen.getByText('Logo pridáte k uloženému sponzorovi: PNG, JPEG alebo WebP, najviac 2 MB.')).toBeInTheDocument();
    expect(screen.getByText('Turnaj zatiaľ nemá sponzorov.')).toBeInTheDocument();
  });

  it('SPN-006 AC1, AC2: the item and thank-you fields show for Partner občerstvenia only, and are saved with it', async () => {
    const server = fakeSponsors([]);
    await renderPanel();
    press('Pridať sponzora');
    await waitFor(() => expect(screen.getByLabelText('NÁZOV')).toHaveFocus());
    expect(screen.queryByLabelText(ITEM)).toBeNull();
    type('NÁZOV', 'Pekáreň Kováč');
    type('KATEGÓRIA', 'catering');
    type(ITEM, 'Hot dog');
    type(THANKS, 'Dobrú chuť!');
    type('KATEGÓRIA', 'media');
    expect(screen.queryByLabelText(ITEM)).toBeNull();
    expect(screen.queryByLabelText(THANKS)).toBeNull();
    type('KATEGÓRIA', 'catering');
    press('Uložiť sponzora');
    expect(await screen.findByText('Sponzor pridaný: Pekáreň Kováč.')).toBeInTheDocument();
    expect(server.writes()).toHaveLength(1);
    expect(server.writes()[0]).toMatchObject({
      method: 'POST',
      path: BASE,
      requestId: expect.any(String) as string,
      body: { name: 'Pekáreň Kováč', category: 'catering', cateringItem: 'Hot dog', thankYouText: 'Dobrú chuť!', publicText: null, websiteUrl: null },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pridať sponzora' })).toHaveFocus());
  });

  it('SPN-006 AC2: a refused field shows its error beside it, keeps what was typed, and nothing is sent', async () => {
    const server = fakeSponsors([]);
    await renderPanel();
    press('Pridať sponzora');
    type('NÁZOV', 'Pekáreň Kováč');
    type('KATEGÓRIA', 'catering');
    type('WEBOVÁ ADRESA (NEPOVINNÁ)', 'pekaren.example');
    press('Uložiť sponzora');
    const item = screen.getByLabelText(ITEM);
    await waitFor(() => expect(item).toHaveFocus());
    expect(item).toHaveAccessibleDescription(/Zadajte občerstvenie, najviac 60 znakov\./);
    const link = screen.getByLabelText('WEBOVÁ ADRESA (NEPOVINNÁ)');
    expect(link).toHaveAccessibleDescription('Zadajte platnú adresu, ktorá sa začína https://, bez prihlasovacích údajov, najviac 500 znakov.');
    expect(link).toHaveValue('pekaren.example');
    expect(screen.getByLabelText('NÁZOV')).toHaveValue('Pekáreň Kováč');
    expect(server.writes()).toHaveLength(0);
  });

  it('SPN-006 AC2: a field the server refuses shows its error and keeps what was typed', async () => {
    fakeSponsors([], (s) => (s.method === 'POST' ? json(400, { code: 'VALIDATION_ERROR', field: 'websiteUrl' }) : null));
    await renderPanel();
    press('Pridať sponzora');
    type('NÁZOV', 'Pekáreň Kováč');
    type('WEBOVÁ ADRESA (NEPOVINNÁ)', 'https://pekaren.example:99999');
    press('Uložiť sponzora');
    const link = screen.getByLabelText('WEBOVÁ ADRESA (NEPOVINNÁ)');
    await waitFor(() => expect(link).toHaveAttribute('aria-invalid', 'true'));
    await waitFor(() => expect(link).toHaveFocus());
    expect(link).toHaveValue('https://pekaren.example:99999');
  });

  it('SPN-006 AC1: a lost answer keeps the form, and saving again sends the same request id', async () => {
    let lost = true;
    const server = fakeSponsors([], (s) => (s.method === 'POST' && lost ? 'network' : null));
    await renderPanel();
    press('Pridať sponzora');
    type('NÁZOV', 'Pekáreň Kováč');
    press('Uložiť sponzora');
    expect(await screen.findByRole('alert')).toHaveTextContent('Odpoveď nedorazila');
    expect(screen.getByRole('form', { name: 'Nový sponzor' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Uložiť sponzora' })).toHaveFocus());
    lost = false;
    press('Uložiť sponzora');
    expect(await screen.findByText('Sponzor pridaný: Pekáreň Kováč.')).toBeInTheDocument();
    const [first, second] = server.writes();
    expect(second!.requestId).toBe(first!.requestId);
  });

  it('SPN-006 AC3: after a lost answer, a change in between gives the same move a new request id', async () => {
    let lose = true;
    const server = fakeSponsors([PEKAREN, MASIAR], (s) => {
      if (!s.path.endsWith('/order') || !lose) return null;
      lose = false;
      // Saved, but the answer never arrives.
      server.state.rows = [MASIAR, PEKAREN];
      return 'network';
    });
    await renderPanel();
    press('Nižšie: Pekáreň Kováč');
    await waitFor(() => expect(names('Partner občerstvenia')).toEqual(['Mäsiarstvo Horný', 'Pekáreň Kováč']));
    await screen.findByText(/^Odpoveď nedorazila/);
    press('Vyššie: Pekáreň Kováč');
    await waitFor(() => expect(names('Partner občerstvenia')).toEqual(['Pekáreň Kováč', 'Mäsiarstvo Horný']));
    await screen.findByText('Poradie uložené: Pekáreň Kováč.');
    press('Nižšie: Pekáreň Kováč');
    await waitFor(() => expect(names('Partner občerstvenia')).toEqual(['Mäsiarstvo Horný', 'Pekáreň Kováč']));
    const [first, , third] = server.writes();
    expect(third!.body).toEqual(first!.body);
    expect(third!.requestId).not.toBe(first!.requestId);
  });

  it('SPN-006 AC1: an open form closes with a message when another admin deletes its sponsor', async () => {
    const server = fakeSponsors([PEKAREN]);
    const client = await renderPanel();
    press('Upraviť sponzora Pekáreň Kováč');
    server.state.rows = [];
    await act(() => client.invalidateQueries());
    expect(await screen.findByText('Tento sponzor už neexistuje. Zoznam sa obnovil.')).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pridať sponzora' })).toHaveFocus());
  });

  it('SPN-006 AC1: removing a logo another admin removed does not say that the sponsor is gone', async () => {
    fakeSponsors([BANKA], (s) => (s.method === 'DELETE' ? json(404, { code: 'NOT_FOUND' }) : null));
    await renderPanel();
    press('Odstrániť logo sponzora Testovacia banka');
    expect(await screen.findByText('Logo alebo sponzor už neexistuje. Zoznam sa obnovil.')).toBeInTheDocument();
  });

  it('SPN-006 AC1: editing starts from the saved values and replaces them; Zrušiť changes nothing', async () => {
    const server = fakeSponsors([PEKAREN]);
    await renderPanel();
    press('Upraviť sponzora Pekáreň Kováč');
    type('NÁZOV', 'Iný názov');
    press('Zrušiť');
    expect(server.writes()).toHaveLength(0);
    press('Upraviť sponzora Pekáreň Kováč');
    expect(screen.getByLabelText('NÁZOV')).toHaveValue('Pekáreň Kováč');
    expect(screen.getByLabelText(ITEM)).toHaveValue('Hot dog');
    type('KATEGÓRIA', 'main');
    press('Uložiť sponzora');
    // ADM-002 item 1 Default: the result stands in the sponsor's row, and the focus on its edit button.
    expect((await screen.findByText('Sponzor uložený: Pekáreň Kováč.')).closest('li')).toHaveTextContent('Upraviť');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upraviť sponzora Pekáreň Kováč' })).toHaveFocus());
    expect(server.writes()[0]).toMatchObject({ method: 'PUT', path: `${BASE}/a`, body: { category: 'main', cateringItem: null, thankYouText: null } });
    expect(names('Hlavný partner')).toEqual(['Pekáreň Kováč']);
  });

  it('SPN-006 AC1: an edit of a sponsor another admin deleted closes the form and says so', async () => {
    const server = fakeSponsors([PEKAREN]);
    await renderPanel();
    press('Upraviť sponzora Pekáreň Kováč');
    server.state.rows = [];
    press('Uložiť sponzora');
    expect(await screen.findByText('Tento sponzor už neexistuje. Zoznam sa obnovil.')).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
    await waitFor(() => expect(screen.getByText('Turnaj zatiaľ nemá sponzorov.')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Pridať sponzora' })).toBeEnabled();
  });

  it('SPN-006 AC3: Vyššie and Nižšie move a sponsor within its category and keep the focus', async () => {
    const server = fakeSponsors([PEKAREN, BANKA, MASIAR]);
    await renderPanel();
    expect(screen.queryByRole('button', { name: 'Vyššie: Testovacia banka' })).toBeNull();
    const up = screen.getByRole('button', { name: 'Vyššie: Pekáreň Kováč' });
    expect(up).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(up);
    expect(server.writes()).toHaveLength(0);
    press('Nižšie: Pekáreň Kováč');
    await waitFor(() => expect(names('Partner občerstvenia')).toEqual(['Mäsiarstvo Horný', 'Pekáreň Kováč']));
    expect(server.writes()[0]).toMatchObject({ method: 'PUT', path: `${BASE}/order`, body: { ids: ['b', 'c', 'a'] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nižšie: Pekáreň Kováč' })).toHaveFocus());
    expect(screen.getByText('Poradie uložené: Pekáreň Kováč.')).toBeInTheDocument();
  });

  it('SPN-006 AC3: a refused reorder says the list changed and reads it again', async () => {
    const server = fakeSponsors([PEKAREN, MASIAR], (s) => (s.path.endsWith('/order') ? json(409, { code: 'CONFLICT' }) : null));
    await renderPanel();
    server.state.rows = [PEKAREN, MASIAR, BANKA];
    press('Nižšie: Pekáreň Kováč');
    expect(await screen.findByText(/poradie sa neuložilo/)).toBeInTheDocument();
    expect(await screen.findByText('Testovacia banka')).toBeInTheDocument();
  });

  it('SPN-006 AC3: deleting asks first and names the sponsor', async () => {
    const server = fakeSponsors([PEKAREN, MASIAR]);
    await renderPanel();
    press('Zmazať sponzora Pekáreň Kováč');
    const dialog = screen.getByRole('dialog', { name: 'Zmazať sponzora?' });
    expect(dialog).toHaveTextContent('Sponzor Pekáreň Kováč sa zmaže aj s logom.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(server.writes()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Zmazať sponzora Pekáreň Kováč' })).toHaveFocus();
    press('Zmazať sponzora Pekáreň Kováč');
    press('Áno, zmazať');
    expect(await screen.findByText('Sponzor zmazaný: Pekáreň Kováč.')).toBeInTheDocument();
    expect(server.writes().map((w) => [w.method, w.path])).toEqual([['DELETE', `${BASE}/a`]]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(names('Partner občerstvenia')).toEqual(['Mäsiarstvo Horný']);
  });

  it('SPN-006 AC1: uploads, replaces and removes a logo', async () => {
    const server = fakeSponsors([PEKAREN]);
    await renderPanel();
    const file = new File([new Uint8Array(10)], 'logo.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Pridať logo sponzora Pekáreň Kováč'), { target: { files: [file] } });
    expect(await screen.findByText('Logo uložené: Pekáreň Kováč.')).toBeInTheDocument();
    const [upload] = server.writes();
    expect(upload).toMatchObject({ method: 'PUT', path: `${BASE}/a/logo` });
    expect((upload!.body as FormData).get('logo')).toBeInstanceOf(File);
    const logo = screen.getByAltText('Logo: Pekáreň Kováč');
    expect(logo).toHaveAttribute('src', '/api/public/t/t1/sponsors/a/logo?v=abc123');
    fireEvent.error(logo);
    expect(screen.queryByAltText('Logo: Pekáreň Kováč')).toBeNull();
    expect(screen.getByLabelText('Vymeniť logo sponzora Pekáreň Kováč')).toBeInTheDocument();
    press('Odstrániť logo sponzora Pekáreň Kováč');
    expect(await screen.findByText('Logo odstránené: Pekáreň Kováč.')).toBeInTheDocument();
    expect(server.writes()[1]).toMatchObject({ method: 'DELETE', path: `${BASE}/a/logo` });
  });

  it('SPN-006 AC1: a logo over 2 MB is refused before it is sent, and a server refusal stands at its sponsor', async () => {
    let code = 'SPONSOR_LOGO_INVALID';
    const server = fakeSponsors([PEKAREN, BANKA], (s) => (s.path.endsWith('/logo') ? json(code === 'SPONSOR_LOGO_INVALID' ? 400 : 503, { code, field: 'logo' }) : null));
    await renderPanel();
    const input = screen.getByLabelText('Pridať logo sponzora Pekáreň Kováč');
    const invalid = 'Logo musí byť obrázok PNG, JPEG alebo WebP, najviac 2 MB.';
    fireEvent.change(input, { target: { files: [new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'velke.png')] } });
    expect(input).toHaveAccessibleDescription(invalid);
    expect(server.writes()).toHaveLength(0);
    fireEvent.change(input, { target: { files: [new File(['<svg/>'], 'logo.svg')] } });
    await waitFor(() => expect(server.writes()).toHaveLength(1));
    await waitFor(() => expect(input).toHaveAccessibleDescription(invalid));
    code = 'SPONSOR_LOGO_UNAVAILABLE';
    await waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, { target: { files: [new File(['x'], 'logo.png')] } });
    await waitFor(() => expect(input).toHaveAccessibleDescription('Logo sa teraz nedá uložiť. Skúste to prosím znova.'));
  });

  it('SPN-006 AC1: at 24 sponsors adding is not offered and the panel says why', async () => {
    fakeSponsors(Array.from({ length: 24 }, (_, i) => sponsor(`s${i}`, `Sponzor ${i + 1}`)));
    await renderPanel();
    expect(screen.queryByRole('button', { name: 'Pridať sponzora' })).toBeNull();
    expect(screen.getByText(/najviac 24 sponzorov/)).toBeInTheDocument();
  });

  it('SPN-006 AC1: a list that cannot be read offers to read it again', async () => {
    let down = true;
    fakeSponsors([PEKAREN], () => (down ? json(500, { code: 'INTERNAL_ERROR' }) : null));
    await renderPanel();
    expect(screen.getByText('Sponzorov sa nepodarilo načítať')).toBeInTheDocument();
    expect(screen.queryByText('Turnaj zatiaľ nemá sponzorov.')).toBeNull();
    down = false;
    press('Obnoviť');
    expect(await screen.findByText('Pekáreň Kováč')).toBeInTheDocument();
  });
});
