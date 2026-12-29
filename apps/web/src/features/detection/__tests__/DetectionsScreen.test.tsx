// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DetectionsScreen } from '../DetectionsScreen';
import '@/lib/i18n';
import type { DetectionPlayer, Detections } from '../detection-api';

const person = (number: string, over: Partial<DetectionPlayer['people'][number]> = {}): DetectionPlayer['people'][number] => ({
  number,
  name: 'Vlček Ján',
  birthYear: 1990,
  club: 'STK Ukážka',
  licenceUntil: '2027-06-30',
  licence: 'active',
  likely: false,
  notes: [],
  registerUrl: `https://register.example.test/${number}`,
  ...over,
});

const player = (id: string, name: string, over: Partial<DetectionPlayer> = {}): DetectionPlayer => ({
  id,
  name,
  age: 36,
  sex: 'M',
  status: 'active',
  memberState: 'off',
  state: 'found',
  reason: null,
  group: 'to_check',
  clarity: 'unclear',
  flag: 'unclear',
  decision: null,
  decidedNumbers: [],
  checkedAt: '2026-12-28T18:42:00.000Z',
  autoCheck: true,
  licenceOverride: null,
  licence: { status: 'several', until: null, byHand: false },
  foundCount: 2,
  people: [person('00001', { likely: true }), person('00002', { licence: 'inactive', licenceUntil: '2025-06-30', notes: ['BIRTH_YEAR', 'SEX', 'PARTIAL_NAME'] })],
  ...over,
});

const answer = (): Detections => ({
  detectionOn: true,
  available: true,
  registerUrl: 'https://register.example.test/',
  queue: { state: 'idle', waitUntil: null, checked: 3, total: 4 },
  players: [
    player('p1', 'Ján Vlček'),
    player('p2', 'Mária Kováčová', {
      sex: 'F',
      clarity: 'clear',
      flag: 'clear',
      licence: { status: 'active', until: '2027-06-30', byHand: false },
      people: [person('00003')],
      foundCount: 1,
    }),
    player('p3', 'Peter Novák', { state: 'manual_review', reason: 'TOO_MANY', clarity: null, flag: null, licence: { status: 'none', until: null, byHand: false }, people: [], foundCount: 0 }),
    player('p4', 'Lucia Sokolová', { memberState: 'sstz', group: 'confirmed', flag: null, licence: { status: 'inactive', until: '2025-06-30', byHand: true }, people: [], foundCount: 0 }),
    player('p5', 'Martin Tomčík', { state: 'none', group: 'none', flag: null, clarity: null, licence: { status: 'none', until: null, byHand: false }, people: [], foundCount: 0 }),
  ],
});

let data: Detections;
const sent: { method: string; path: string; body: unknown }[] = [];

beforeEach(() => {
  data = answer();
  sent.length = 0;
  window.history.pushState({}, '', '/admin/t/t1/detections');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname;
      const method = init?.method ?? 'GET';
      if (method !== 'GET') sent.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : null });
      let body: unknown = data;
      if (path.endsWith('/decision')) body = { player: data.players[0] };
      else if (path.endsWith('/licence')) body = { player: { ...data.players[1], licenceOverride: false, decision: null, memberState: 'sstz', licence: { status: 'inactive', until: null, byHand: true } } };
      else if (path.endsWith('/check') || path.endsWith('/auto-check')) body = { player: data.players[0] };
      else if (path.endsWith('/check-all')) body = { queued: 2 };
      else if (path.endsWith('/run')) body = { queue: data.queue };
      else if (path.endsWith('/switch')) body = { detectionOn: false, queued: 0 };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DetectionsScreen />
    </QueryClientProvider>,
  );
  await screen.findByText('Overených 3 / 4');
}
const row = (name: string) => screen.queryByRole('rowheader', { name: new RegExp(name) });
const group = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name} · `) });

describe('DET-006: the Detekcie section', () => {
  it('DET-006 AC2: five groups with the counts of all players, "Na kontrolu" open first with the unclear ones first', async () => {
    await show();
    // Item 9: the default filter hides the unflagged ones, so those headers say how many are shown.
    for (const [name, count] of [['Na kontrolu', '3 · zobrazení 2'], ['Potvrdení', '1'], ['Zamietnutí', '0'], ['Bez zhody', '1 · zobrazení 0'], ['Čakajú na overenie', '0']] as const) {
      expect(group(name).textContent).toBe(`${name} · ${count}`);
    }
    expect(group('Na kontrolu').getAttribute('aria-expanded')).toBe('true');
    expect(group('Potvrdení').getAttribute('aria-expanded')).toBe('false');
    const names = screen.getAllByRole('rowheader').map((r) => r.querySelector('strong')?.textContent);
    expect(names).toEqual(['Ján Vlček', 'Mária Kováčová']);
  });

  it('DET-006 AC3, AC5: each found person shows number, name, year, club, licence, link and notes; the likely one is marked', async () => {
    await show();
    const first = screen.getAllByRole('listitem')[0]!;
    expect(first.textContent).toContain('č. 00001 · 1990 · STK Ukážka');
    expect(first.textContent).toContain('licencia do 30. 6. 2027 · aktívna');
    expect(first.textContent).toContain('Najpravdepodobnejší');
    const link = within(first).getByRole('link', { name: 'Otvoriť v registri (nová karta): Vlček Ján, č. 00001' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    const second = screen.getAllByRole('listitem')[1]!;
    for (const note of ['neaktívna', 'Ročník nesedí', 'Pohlavie nesedí', 'Čiastočná zhoda mena']) expect(second.textContent).toContain(note);
  });

  it('DET-006 AC4: the Licencia column says the date, "Viac osôb" or "ručne", sorts by its header and filters', async () => {
    await show();
    expect(screen.getByText('Viac osôb')).toBeTruthy();
    expect(screen.getByText('Aktívna do 30. 6. 2027')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'LICENCIA' }));
    expect(screen.getAllByRole('rowheader').map((r) => r.querySelector('strong')?.textContent)).toEqual(['Mária Kováčová', 'Ján Vlček']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter licencie' }), { target: { value: 'inactive' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter hráčov' }), { target: { value: 'confirmed' } });
    expect(row('Lucia Sokolová')).toBeTruthy();
    expect(screen.getByText('Neaktívna od 30. 6. 2025 · ručne')).toBeTruthy();
    expect(row('Mária Kováčová')).toBeNull();
  });

  it('DET-006 AC6: a player in manual review shows the reason in Slovak and a link to the register', async () => {
    await show();
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter hráčov' }), { target: { value: 'to_check' } });
    expect(screen.getByText('V SSTZ je priveľa ľudí s týmto menom.')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /^Otvoriť v registri/ }).some((a) => a.getAttribute('href') === 'https://register.example.test/')).toBe(true);
  });

  it('DET-006 AC7: "Skontrolovať všetkých", "Skontrolovať znova", the last check and the queue state', async () => {
    data.queue = { state: 'waiting', waitUntil: '2026-12-28T19:00:00.000Z', checked: 3, total: 4 };
    await show();
    expect(screen.getByText(/^Čaká sa na odpoveď SSTZ do \d/)).toBeTruthy();
    expect(screen.getAllByText(/^Overené 28\. 12\. 2026/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Skontrolovať všetkých' }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe('/api/admin/t/t1/detections/check-all'));
    fireEvent.click(await screen.findByRole('button', { name: 'Skontrolovať znova: Ján Vlček' }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe('/api/admin/t/t1/detections/p1/check'));
  });

  it('DET-006 AC9: only flagged players by default; the search looks through everybody and clearing it brings the filter back', async () => {
    await show();
    expect(row('Peter Novák')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'tomcik' } });
    expect(row('Martin Tomčík')).toBeTruthy();
    expect(group('Na kontrolu').textContent).toBe('Na kontrolu · 3 · zobrazení 0');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    expect(row('Martin Tomčík')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter hráčov' }), { target: { value: 'all' } });
    fireEvent.click(group('Bez zhody'));
    expect(row('Martin Tomčík')).toBeTruthy();
  });

  it('DET-006 AC9: a header says how many are shown only when the group has hidden players; the total stays', async () => {
    await show();
    expect(group('Bez zhody').textContent).toBe('Bez zhody · 1 · zobrazení 0');
    expect(group('Zamietnutí').textContent).toBe('Zamietnutí · 0');
    // A closed group has no line; the open one shows some rows, so it has none either.
    expect(screen.queryByRole('button', { name: 'Zobraziť všetkých' })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter hráčov' }), { target: { value: 'all' } });
    for (const [name, count] of [['Na kontrolu', 3], ['Potvrdení', 1], ['Bez zhody', 1]] as const) {
      expect(group(name).textContent).toBe(`${name} · ${count}`);
    }
  });

  it('DET-006 AC9: an open group with every player hidden says so; "Zobraziť všetkých" resets the filters and the search', async () => {
    await show();
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter licencie' }), { target: { value: 'inactive' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nikto' } });
    expect(screen.getByText('3 hráči tejto skupiny sú skrytí.')).toBeTruthy();
    expect(screen.getAllByText('1 hráč tejto skupiny je skrytý.')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Zobraziť všetkých' })).toHaveLength(3);
    fireEvent.click(group('Bez zhody'));
    expect(screen.getAllByRole('button', { name: 'Zobraziť všetkých' })).toHaveLength(2);
    fireEvent.click(group('Bez zhody'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Zobraziť všetkých' })[2]!);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('combobox', { name: 'Filter hráčov' }) as HTMLSelectElement).value).toBe('all');
    expect((screen.getByRole('combobox', { name: 'Filter licencie' }) as HTMLSelectElement).value).toBe('');
    // The group it was tapped in stays open.
    expect(row('Martin Tomčík')).toBeTruthy();
    expect(group('Bez zhody').textContent).toBe('Bez zhody · 1');
    expect(screen.queryByRole('button', { name: 'Zobraziť všetkých' })).toBeNull();
  });

  it('DET-006 AC9, DET-007 AC7: with one player opened from the players list, "Zobraziť všetkých" leaves that mode', async () => {
    const onShowAll = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DetectionsScreen playerId="p1" onShowAll={onShowAll} />
      </QueryClientProvider>,
    );
    await screen.findByText('Overených 3 / 4');
    expect(group('Bez zhody').textContent).toBe('Bez zhody · 1 · zobrazení 0');
    fireEvent.click(screen.getAllByRole('button', { name: 'Zobraziť všetkých' })[0]!);
    expect(onShowAll).toHaveBeenCalled();
  });

  it('DET-006 AC11: a player checked and not found has the green flag "Nenájdený"; nobody else does', async () => {
    data.players.push(
      player('p6', 'Zuzana Bieliková', { state: 'unchecked', group: 'waiting', flag: null, people: [], foundCount: 0 }),
      player('p7', 'Katarína Mlynárová', { state: 'none', group: 'rejected', decision: 'rejected', flag: null, people: [], foundCount: 0 }),
    );
    await show();
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter hráčov' }), { target: { value: 'all' } });
    for (const name of ['Potvrdení', 'Zamietnutí', 'Bez zhody', 'Čakajú na overenie']) fireEvent.click(group(name));
    const flags = screen.getAllByText('Nenájdený');
    expect(flags).toHaveLength(1);
    expect(flags[0]!.closest('tr')?.querySelector('strong')?.textContent).toBe('Martin Tomčík');
    expect(flags[0]!.className).toContain('detection-flag-none');
  });

  it('DET-006 AC10: "Spustiť teraz" asks the server once; it is off while the check is off', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Spustiť teraz' }));
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', path: '/api/admin/t/t1/detections/run', body: null }]));
    cleanup();
    data.detectionOn = false;
    await show();
    for (const name of ['Spustiť teraz', 'Skontrolovať všetkých', 'Skontrolovať znova: Ján Vlček']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByText(/Overovanie je pre tento turnaj vypnuté/)).toBeTruthy();
  });
});

describe('DET-011: the switches', () => {
  it('DET-006 AC9: a search and the licence filter open a group the organiser had closed', async () => {
    await show();
    fireEvent.click(group('Na kontrolu'));
    expect(row('Ján Vlček')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'vlcek' } });
    expect(row('Ján Vlček')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter licencie' }), { target: { value: 'inactive' } });
    expect(row('Lucia Sokolová')).toBeTruthy();
  });

  it('DET-006 AC4: says how many more people were found than are shown', async () => {
    data.players[0]!.foundCount = 12;
    await show();
    expect(screen.getByText('Nájdených ešte 10 ďalších.')).toBeTruthy();
  });

  it('DET-011 AC2: no offer when the licence is not known, and the offer stays when a filter would hide the row', async () => {
    await show();
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter licencie' }), { target: { value: 'active' } });
    const toggle = screen.getByRole('group', { name: 'Licencia hráča Mária Kováčová' });
    fireEvent.click(within(toggle).getByRole('button', { name: 'Neaktívna' }));
    data.players[1]!.licence = { status: 'inactive', until: null, byHand: true };
    await screen.findByRole('button', { name: 'Vrátiť medzi bežných' });
    await waitFor(() => expect(row('Mária Kováčová')).toBeTruthy());
  });

  it('DET-011 AC2: the licence toggle sends the value and offers, without doing it, the state that fits', async () => {
    await show();
    const toggle = screen.getByRole('group', { name: 'Licencia hráča Mária Kováčová' });
    fireEvent.click(within(toggle).getByRole('button', { name: 'Neaktívna' }));
    await screen.findByRole('button', { name: 'Vrátiť medzi bežných' });
    expect(sent).toEqual([{ method: 'PUT', path: '/api/admin/t/t1/detections/p2/licence', body: { override: false } }]);
  });

  it('DET-011 AC2: a licence the register does not know offers no move', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL, init?: RequestInit) => {
        const after = { ...data.players[1], memberState: 'sstz', licence: { status: 'none', until: null, byHand: false } };
        if (init?.method === 'PUT') sent.push({ method: 'PUT', path: 'licence', body: null });
        return new Response(JSON.stringify(init?.method === 'PUT' ? { player: after } : data), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    await show();
    const toggle = screen.getByRole('group', { name: 'Licencia hráča Mária Kováčová' });
    fireEvent.click(within(toggle).getByRole('button', { name: 'Aktívna' }));
    await waitFor(() => expect(sent.length).toBe(1));
    await waitFor(() => expect((within(toggle).getByRole('button', { name: 'Aktívna' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('button', { name: /medzi bežných|Presunúť do SSTZ/ })).toBeNull();
  });

  it('DET-011 AC4: "Overovať automaticky" of one player; "Skontrolovať znova" stays usable', async () => {
    data.players[0]!.autoCheck = false;
    await show();
    expect((screen.getByRole('button', { name: 'Skontrolovať znova: Ján Vlček' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('switch', { name: 'Overovať automaticky: Ján Vlček' }));
    await waitFor(() => expect(sent).toEqual([{ method: 'PUT', path: '/api/admin/t/t1/detections/p1/auto-check', body: { on: true } }]));
  });

  it("DET-011 AC5: the tournament's switch turns the check off", async () => {
    await show();
    fireEvent.click(screen.getByRole('switch', { name: 'Overovanie zapnuté' }));
    await waitFor(() => expect(sent).toEqual([{ method: 'PUT', path: '/api/admin/t/t1/detections/switch', body: { on: false } }]));
  });
});

describe('DET-008 and DET-011: the organiser decides', () => {
  const sentDecision = (id: string, body: unknown) => ({ method: 'PUT', path: `/api/admin/t/t1/detections/${id}/decision`, body });
  const controls = (name: string) => within(screen.getByRole('rowheader', { name: new RegExp(name) }).closest('tbody')!);

  it('DET-008 AC1: each found person has a confirm button that says what it does, and sends that number', async () => {
    data.players = [data.players[0]!];
    await show();
    expect(screen.getByRole('button', { name: 'Potvrdiť, ostáva medzi bežnými' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť ako SSTZ' }));
    await waitFor(() => expect(sent).toEqual([sentDecision('p1', { decision: 'confirmed', number: '00001', sstz: true })]));
  });

  it('DET-008 AC1: a "Klub" player is asked first', async () => {
    data.players = [{ ...data.players[0]!, memberState: 'club' }];
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť ako SSTZ' }));
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Áno, zmeniť na SSTZ' }));
    await waitFor(() => expect(sent).toEqual([sentDecision('p1', { decision: 'confirmed', number: '00001', confirmClub: true, sstz: true })]));
  });

  it('DET-008 AC2: "Iná osoba" rejects all of them', async () => {
    data.players = [data.players[0]!];
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Iná osoba' }));
    await waitFor(() => expect(sent).toEqual([sentDecision('p1', { decision: 'rejected' })]));
  });

  it('DET-008 AC3: a decision is shown and can be taken back; no confirm buttons beside it', async () => {
    data.players = [{ ...data.players[0]!, decision: 'confirmed', group: 'confirmed', decidedNumbers: ['00001'], memberState: 'sstz' }];
    await show();
    fireEvent.click(group('Potvrdení'));
    expect(screen.getByText('Potvrdený.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Potvrdiť/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť rozhodnutie' }));
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Áno, zrušiť rozhodnutie' }));
    await waitFor(() => expect(sent).toEqual([sentDecision('p1', { decision: null })]));
  });

  it('DET-011 AC3: confirming by hand, with a typed number or without; a bad number is refused on the screen', async () => {
    data.players = [data.players[2]!];
    await show();
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter hráčov' }), { target: { value: 'to_check' } });
    const row = controls('Peter Novák');
    fireEvent.change(row.getByLabelText('Registračné číslo (nepovinné)'), { target: { value: '12a' } });
    expect((row.getByRole('button', { name: 'Potvrdiť ručne, ostáva medzi bežnými' }) as HTMLButtonElement).disabled).toBe(true);
    expect(row.getByText('Číslo má 1 až 10 číslic.')).toBeTruthy();
    fireEvent.change(row.getByLabelText('Registračné číslo (nepovinné)'), { target: { value: '4242' } });
    fireEvent.click(row.getByRole('button', { name: 'Potvrdiť ručne, ostáva medzi bežnými' }));
    await waitFor(() => expect(sent).toEqual([sentDecision('p3', { decision: 'confirmed', number: '4242', typed: true, sstz: false })]));
  });

  it('DET-011 AC1: the state Off / Klub / SSTZ is set here too', async () => {
    data.players = [data.players[0]!];
    await show();
    fireEvent.click(screen.getByRole('button', { name: /Klub.*Ján Vlček|Ján Vlček.*Klub/ }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ method: 'PUT', path: '/api/admin/t/t1/players/p1/state', body: { state: 'club' } }));
  });
});
