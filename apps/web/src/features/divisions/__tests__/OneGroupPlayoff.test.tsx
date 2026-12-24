// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { DivisionsScreen } from '../DivisionsScreen';

// The one-group playoff switch in a category's rules and the start confirmation (DIV-005 items 5 and 6, #1499).
// Synthetic names (docs/05-slovak.md).
const NAMES = ['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová', 'Katarína Molnárová', 'Anna Horváthová', 'Eva Tóthová', 'Jana Nováková'];
const SWITCH = 'Play-off aj pri jednej skupine';
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Options {
  players?: number;
  clubs?: number;
  stage?: string;
  oneGroupPlayoff?: 'on' | 'off' | null;
  groupCount?: number | null;
  /** Drawn groups after the start. */
  groups?: number;
  refuse?: boolean;
  /** Registrants not stored in any category yet: they count where their age and sex fit (DIV-001 item 7). */
  unstored?: boolean;
}

function fakeServer(options: Options = {}) {
  const { players = 5, clubs = 0, stage = 'pool', groupCount = null, groups = 1, refuse = false } = options;
  const division = { id: 'd-zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage, groupSize: 8, groupCount, qualifiersCount: 2, qualifiersMode: 'per_group', oneGroupPlayoff: options.oneGroupPlayoff ?? null, bestOfOverrides: {} };
  const patches: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(raw, 'http://localhost').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET' && path === '/api/admin/divisions') return reply(200, [division]);
    if (method === 'GET' && path === '/api/admin/players') {
      return reply(200, {
        players: NAMES.slice(0, players).map((name, i) => ({ id: `p-${i}`, name, age: 30, sex: 'F', status: 'active', arrivedAt: '2026-12-29T07:30:00.000Z', divisionId: options.unstored ? null : 'd-zeny', clubPlayer: i < clubs })),
      });
    }
    if (method === 'GET' && path.endsWith('/groups')) {
      return reply(200, Array.from({ length: stage === 'pool' ? 0 : groups }, (_, i) => ({ id: `g-${i}`, name: 'Skupina A', locked: true, pinned: false, members: [] })));
    }
    if (method === 'PATCH' && path === '/api/admin/divisions/d-zeny') {
      if (refuse) return reply(409, { code: 'INVALID_STATE', field: 'oneGroupPlayoff' });
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      patches.push(body);
      Object.assign(division, body);
      return reply(200, division);
    }
    return reply(404, { code: 'NOT_FOUND' });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><DivisionsScreen /></QueryClientProvider>);
  return { patches };
}

async function openRules() {
  fireEvent.click(await screen.findByRole('button', { name: 'Upraviť pravidlá' }));
  return screen.findByRole('dialog');
}

const theSwitch = (dialog: HTMLElement) => within(dialog).getByRole('switch', { name: SWITCH }) as HTMLInputElement;
const described = (dialog: HTMLElement) => document.getElementById(theSwitch(dialog).getAttribute('aria-describedby')!)!.textContent;
const save = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Uložiť pravidlá' }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DIV-005 AC5: the one-group playoff switch', () => {
  it('DIV-005 AC5: untouched it is off under 6 players, says it is automatic, and a save sends nothing for it', async () => {
    const { patches } = fakeServer({ players: 5 });
    const dialog = await openRules();
    await waitFor(() => expect(theSwitch(dialog)).toBeEnabled());
    expect(theSwitch(dialog)).not.toBeChecked();
    expect(described(dialog)).toBe('Play-off sa nehrá: konečné poradie bude poradie skupiny. Nastavené automaticky: pri menej ako 6 hráčoch vypnuté, od 6 zapnuté.');
    save(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches).toEqual([]);
  });

  it('DIV-005 AC5: before the start it counts the players the start will take, also those not stored in the category yet', async () => {
    fakeServer({ players: 7, unstored: true });
    const dialog = await openRules();
    await waitFor(() => expect(theSwitch(dialog)).toBeChecked());
    expect(theSwitch(dialog)).toBeEnabled();
  });

  it('DIV-005 AC5: untouched it is on from 6 players', async () => {
    fakeServer({ players: 6 });
    const dialog = await openRules();
    await waitFor(() => expect(theSwitch(dialog)).toBeChecked());
    expect(described(dialog)).toContain('Po skupine sa bude hrať play-off. Nastavené automaticky');
  });

  it('DIV-005 AC5: switched on, the choice is saved', async () => {
    const { patches } = fakeServer({ players: 5 });
    const dialog = await openRules();
    await waitFor(() => expect(theSwitch(dialog)).toBeEnabled());
    fireEvent.click(theSwitch(dialog));
    expect(theSwitch(dialog)).toBeChecked();
    expect(described(dialog)).toBe('Po skupine sa bude hrať play-off.');
    save(dialog);
    await waitFor(() => expect(patches).toEqual([{ oneGroupPlayoff: 'on' }]));
  });

  it('DIV-005 AC6: with fewer than 4 players who may advance the switch is off and says why, whatever is stored', async () => {
    fakeServer({ players: 6, clubs: 3, oneGroupPlayoff: 'on' });
    const dialog = await openRules();
    await waitFor(() => expect(described(dialog)).toContain('aspoň 4 hráčov'));
    expect(theSwitch(dialog)).toBeDisabled();
    expect(theSwitch(dialog)).not.toBeChecked();
  });

  it('DIV-005 AC5: for a category planned with two or more groups it says it applies to one group only', async () => {
    fakeServer({ players: 7, groupCount: 2 });
    const dialog = await openRules();
    await waitFor(() => expect(described(dialog)).toBe('Prepínač platí len pre jednu skupinu. Pri dvoch a viacerých skupinách sa play-off hrá vždy.'));
    expect(theSwitch(dialog)).toBeDisabled();
  });

  it.each(['started', 'group_stage'])('DIV-005 AC5: in stage %s the window opens with only this switch editable, and saves only it', async (stage) => {
    const { patches } = fakeServer({ players: 6, stage });
    const dialog = await openRules();
    await waitFor(() => expect(theSwitch(dialog)).toBeEnabled());
    expect(within(dialog).getByText('Kategória už začala. Zmeniť možno len play-off pri jednej skupine.')).toBeInTheDocument();
    const others = [...within(dialog).queryAllByRole('spinbutton'), ...within(dialog).queryAllByRole('combobox'), within(dialog).getByRole('button', { name: 'Počet skupín' })];
    expect(others.length).toBeGreaterThan(2);
    for (const field of others) expect(field).toBeDisabled();
    await waitFor(() => expect(theSwitch(dialog)).toHaveFocus());
    fireEvent.click(theSwitch(dialog));
    save(dialog);
    await waitFor(() => expect(patches).toEqual([{ oneGroupPlayoff: 'off' }]));
  });

  it.each(['playoffs', 'completed'])('DIV-005 AC5: in stage %s there is no way to the rules', async (stage) => {
    fakeServer({ stage });
    await screen.findByRole('region', { name: 'Ženy' });
    expect(screen.queryByRole('button', { name: 'Upraviť pravidlá' })).toBeNull();
  });

  it('DIV-005 AC5: a refusal because the bracket was confirmed meanwhile closes the window and says so', async () => {
    fakeServer({ players: 6, stage: 'group_stage', refuse: true });
    const dialog = await openRules();
    await waitFor(() => expect(theSwitch(dialog)).toBeEnabled());
    fireEvent.click(theSwitch(dialog));
    save(dialog);
    expect(await screen.findByText(/Play-off už nemožno zmeniť/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('DIV-005 AC5: the start confirmation', () => {
  async function openStart() {
    fireEvent.click(await screen.findByRole('button', { name: 'Spustiť kategóriu' }));
    const dialog = await screen.findByRole('dialog');
    return within(dialog).findByTestId('start-preview');
  }

  it('DIV-005 AC5: under 6 players it says no playoff follows and counts nobody as advancing', async () => {
    fakeServer({ players: 5 });
    const preview = await openStart();
    expect(within(preview).getByText('Play-off sa nehrá: konečné poradie bude poradie skupiny.')).toBeInTheDocument();
    expect(within(preview).getByText('Postupujúci').previousElementSibling).toHaveTextContent('0');
  });

  it('DIV-005 AC5: the stored choice decides: on under 6 players, off from 6', async () => {
    fakeServer({ players: 5, oneGroupPlayoff: 'on' });
    expect(within(await openStart()).getByText('Po skupinovej fáze nasleduje play-off. Postupujúci: 5.')).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();
    fakeServer({ players: 7, oneGroupPlayoff: 'off' });
    expect(within(await openStart()).getByText('Play-off sa nehrá: konečné poradie bude poradie skupiny.')).toBeInTheDocument();
  });

  it('DIV-005 AC6: club players do not advance, and with fewer than 4 others no playoff follows', async () => {
    fakeServer({ players: 7, clubs: 2 });
    expect(within(await openStart()).getByText('Po skupinovej fáze nasleduje play-off. Postupujúci: 5.')).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();
    fakeServer({ players: 7, clubs: 4 });
    expect(within(await openStart()).getByText('Play-off sa nehrá: konečné poradie bude poradie skupiny.')).toBeInTheDocument();
  });

  it('DIV-005 AC5, BRK-002 AC4: with a playoff after one group it says so and counts everyone, not the usual 2', async () => {
    fakeServer({ players: 7 });
    const preview = await openStart();
    expect(within(preview).getByText('Po skupinovej fáze nasleduje play-off. Postupujúci: 7.')).toBeInTheDocument();
    expect(within(preview).getByText('Postupujúci').previousElementSibling).toHaveTextContent('7');
  });
});
