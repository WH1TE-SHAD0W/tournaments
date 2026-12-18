// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { BracketPreviewScreen } from '../BracketPreviewScreen';
import type { QualifiersView } from '../playoffs-api';
import { previewFor, settledView } from './fixtures';

/*
 * BRK-002 item 1 on the admin bracket preview: the qualifier rule (per group or a total), saved with
 * `PUT /api/admin/playoffs/:divisionId/qualifiers-rule`. Synthetic names from docs/05-slovak.md.
 */

interface Call {
  method: string;
  url: string;
  body?: unknown;
  requestId: string | null;
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Answer = (body: { mode: string; count: number }) => Response | Promise<Response>;

const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová'];
const GROUPS = [
  { groupId: 'g-a', groupName: 'Skupina A' },
  { groupId: 'g-b', groupName: 'Skupina B' },
  { groupId: 'g-c', groupName: 'Skupina C' },
];

/**
 * 15 players in 3 groups of 5. `qualifying` lists how many of each group go through: [2, 2, 2] for the default
 * "top 2 per group", [3, 3, 2] for a total of 8 (the top 2 of each group and the best 2 third-placed players).
 */
function fifteenView(rule: QualifiersView['rule'], qualifying: [number, number, number]): QualifiersView {
  const qualifiers: QualifiersView['qualifiers'] = [];
  const maxPosition = Math.max(...qualifying);
  for (let position = 1; position <= maxPosition; position += 1) {
    GROUPS.forEach((g, gi) => {
      if (qualifying[gi]! < position) return;
      const seed = qualifiers.length + 1;
      qualifiers.push({ playerId: `p-${seed}`, name: NAMES[seed - 1]!, ...g, withdrawn: false, seed, seedTo: seed, seedFinal: true, position });
    });
  }
  return {
    ...settledView(6),
    rule,
    qualifiers,
    cutLine: {
      total: qualifiers.length,
      groups: GROUPS.map((g, gi) => ({ ...g, size: 5, qualifying: qualifying[gi]!, undecided: 0 })),
    },
  };
}

const perGroup2 = () => fifteenView({ mode: 'per_group', count: 2 }, [2, 2, 2]);
const total8 = () => fifteenView({ mode: 'total', count: 8 }, [3, 3, 2]);

/** A fake of the admin divisions and playoffs routes; the PUT answer can be replaced, and a save may change the view. */
function fakeServer(options: { view?: QualifiersView; save?: Answer; afterSave?: (body: { mode: string; count: number }) => QualifiersView } = {}) {
  const calls: Call[] = [];
  const state = { view: options.view ?? perGroup2() };
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/qualifiers')) return json(200, state.view);
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/bracket-preview')) return json(200, previewFor(state.view));
    if (method === 'PUT' && url.endsWith('/api/admin/playoffs/div-a/qualifiers-rule')) {
      if (options.save) return options.save(body);
      if (options.afterSave) state.view = options.afterSave(body);
      return json(200, { divisionId: 'div-a', ...body });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls, state };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BracketPreviewScreen />
    </QueryClientProvider>,
  );
}

const rulePanel = () => screen.findByRole('region', { name: 'Koľko hráčov postupuje' });
const modeSelect = (panel: HTMLElement) => within(panel).getByRole('combobox', { name: /POSTUPUJÚ/ });
const countInput = (panel: HTMLElement) => within(panel).getByRole('spinbutton', { name: 'POČET POSTUPUJÚCICH' });
const saveButton = (panel: HTMLElement) => within(panel).getByRole('button', { name: 'Uložiť pravidlo' });
const puts = (calls: Call[]) => calls.filter((c) => c.method === 'PUT');

/** Sets the rule in the form and saves it. */
async function setRule(mode: 'per_group' | 'total', count: string) {
  const panel = await rulePanel();
  fireEvent.change(modeSelect(panel), { target: { value: mode } });
  fireEvent.change(countInput(panel), { target: { value: count } });
  fireEvent.click(saveButton(panel));
  return panel;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BRK-002 item 1: the admin sets the qualifier rule on the bracket preview', () => {
  it('BRK-002 AC1: shows the division\'s rule, per group 2 by default', async () => {
    fakeServer();
    renderScreen();
    const panel = await rulePanel();
    expect(modeSelect(panel)).toHaveValue('per_group');
    expect(countInput(panel)).toHaveValue(2);
    expect(within(panel).getByText('Celé číslo od 1 do 5 (najväčšia skupina).')).toBeInTheDocument();
    // Nothing changed yet: nothing to save.
    expect(saveButton(panel)).toBeDisabled();
  });

  it('BRK-002 AC1: switching the mode and the count sends exactly { mode, count } with a request id', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await setRule('total', '8');
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    const [put] = puts(calls);
    expect(put!.url).toMatch(/\/api\/admin\/playoffs\/div-a\/qualifiers-rule$/);
    expect(put!.body).toEqual({ mode: 'total', count: 8 });
    expect(put!.requestId).toBeTruthy();
    expect(await screen.findByText('Pravidlo postupu je uložené.')).toBeInTheDocument();
  });

  it('BRK-002 AC1: per group back from a total sends the per-group rule', async () => {
    const { calls } = fakeServer({ view: total8() });
    renderScreen();
    await setRule('per_group', '3');
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]!.body).toEqual({ mode: 'per_group', count: 3 });
  });

  it('BRK-002 AC1, RUL-009 AC1: 15 players in 3 groups of 5 set to a total of 8 refetch the qualifiers: 3, 3, 2 and the cut line at 8', async () => {
    const { calls } = fakeServer({ afterSave: (body) => (body.mode === 'total' && body.count === 8 ? total8() : perGroup2()) });
    renderScreen();
    expect(await screen.findByRole('separator', { name: 'Hranica postupu · postupujúci: 6' })).toBeInTheDocument();
    const qualifierGets = () => calls.filter((c) => c.method === 'GET' && c.url.endsWith('/qualifiers')).length;
    const before = qualifierGets();

    await setRule('total', '8');

    expect(await screen.findByRole('separator', { name: 'Hranica postupu · postupujúci: 8' })).toBeInTheDocument();
    expect(qualifierGets()).toBeGreaterThan(before);
    expect(screen.getByText('Postupujúci za kategóriu spolu: 8')).toBeInTheDocument();
    expect(screen.getByText('Skupina A: postupujúci 3 z 5')).toBeInTheDocument();
    expect(screen.getByText('Skupina B: postupujúci 3 z 5')).toBeInTheDocument();
    expect(screen.getByText('Skupina C: postupujúci 2 z 5')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Postupujúci a hranica postupu' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(8);
    // The bracket preview is built again for 8 qualifiers.
    expect(screen.getByText(/MUŽI · 8 POSTUPUJÚCICH/)).toBeInTheDocument();
    // The form starts again from the saved rule.
    const panel = await rulePanel();
    expect(modeSelect(panel)).toHaveValue('total');
    expect(countInput(panel)).toHaveValue(8);
  });

  it('BRK-002 AC1: the limits mirror the server: a whole number from 1, per group up to the largest group, a total up to the players', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const panel = await rulePanel();

    fireEvent.change(countInput(panel), { target: { value: '6' } });
    expect(within(panel).getByText('Najviac 5.')).toBeInTheDocument();
    expect(countInput(panel)).toHaveAttribute('aria-invalid', 'true');
    expect(saveButton(panel)).toBeDisabled();

    fireEvent.change(countInput(panel), { target: { value: '0' } });
    expect(within(panel).getByText('Zadajte celé číslo od 1.')).toBeInTheDocument();
    expect(saveButton(panel)).toBeDisabled();

    fireEvent.change(modeSelect(panel), { target: { value: 'total' } });
    fireEvent.change(countInput(panel), { target: { value: '16' } });
    expect(within(panel).getByText('Najviac 15.')).toBeInTheDocument();
    expect(saveButton(panel)).toBeDisabled();

    fireEvent.change(countInput(panel), { target: { value: '15' } });
    expect(within(panel).queryByText('Najviac 15.')).not.toBeInTheDocument();
    expect(saveButton(panel)).toBeEnabled();
    fireEvent.submit(countInput(panel).closest('form')!);
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]!.body).toEqual({ mode: 'total', count: 15 });
  });

  it('BRK-002 AC1: a 400 on count shows its own text and keeps the typed value', async () => {
    fakeServer({ save: () => json(400, { code: 'VALIDATION_ERROR', field: 'count' }) });
    renderScreen();
    const panel = await setRule('total', '14');
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent('Server počet neprijal: je väčší ako najväčšia skupina alebo počet aktívnych hráčov kategórie. Zmenšite ho.');
    expect(modeSelect(panel)).toHaveValue('total');
    expect(countInput(panel)).toHaveValue(14);
    expect(screen.queryByText('Pravidlo postupu je uložené.')).not.toBeInTheDocument();
  });

  it('BRK-002 AC1: a 409 stage (the playoff has begun) shows its own text and keeps the typed value', async () => {
    fakeServer({ save: () => json(409, { code: 'INVALID_STATE', field: 'stage' }) });
    renderScreen();
    const panel = await setRule('total', '8');
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent('Vyraďovacia časť sa už začala, pravidlo postupu už nemožno zmeniť.');
    expect(modeSelect(panel)).toHaveValue('total');
    expect(countInput(panel)).toHaveValue(8);
  });

  it('BRK-002 AC1: a network error shows its own text, keeps the typed value and can be sent again', async () => {
    let attempts = 0;
    const { calls } = fakeServer({
      save: (body) => {
        attempts += 1;
        if (attempts === 1) throw new TypeError('Failed to fetch');
        return json(200, { divisionId: 'div-a', ...body });
      },
    });
    renderScreen();
    const panel = await setRule('total', '8');
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent('Server neodpovedal. Pravidlo sa možno neuložilo, skúste to znova.');
    expect(modeSelect(panel)).toHaveValue('total');
    expect(countInput(panel)).toHaveValue(8);

    fireEvent.click(saveButton(panel));
    expect(await screen.findByText('Pravidlo postupu je uložené.')).toBeInTheDocument();
    // The same save after no answer keeps its request id (PLT-001), so the server does it once.
    const [first, second] = puts(calls);
    expect(second!.requestId).toBe(first!.requestId);
  });

  it('BRK-002 AC1: once the bracket is confirmed the rule is shown read-only, with no save', async () => {
    const confirmed = { ...total8(), status: 'confirmed' as const };
    fakeServer({ view: confirmed });
    renderScreen();
    const panel = await rulePanel();
    expect(modeSelect(panel)).toBeDisabled();
    expect(modeSelect(panel)).toHaveValue('total');
    expect(countInput(panel)).toBeDisabled();
    expect(countInput(panel)).toHaveValue(8);
    expect(within(panel).queryByRole('button', { name: 'Uložiť pravidlo' })).not.toBeInTheDocument();
    expect(within(panel).getByText('Pavúk je potvrdený, pravidlo postupu už nemožno zmeniť.')).toBeInTheDocument();
  });

  it('BRK-002 AC1: while the qualifiers load the screen says so, and a failed load offers a retry', async () => {
    let fail = true;
    const mock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (url.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
      if (url.endsWith('/qualifiers')) return fail ? json(500, { code: 'INTERNAL_ERROR' }) : json(200, perGroup2());
      if (url.endsWith('/bracket-preview')) return json(200, previewFor(perGroup2()));
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal('fetch', mock);
    renderScreen();
    expect(screen.getByRole('status')).toHaveTextContent('Načítavam náhľad pavúka…');
    expect(screen.queryByRole('region', { name: 'Koľko hráčov postupuje' })).not.toBeInTheDocument();
    expect(await screen.findByText('Náhľad pavúka sa nepodarilo načítať')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Koľko hráčov postupuje' })).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    const panel = await rulePanel();
    expect(countInput(panel)).toHaveValue(2);
  });
});

describe('BRK-002 item 1 Default (#899): a power-of-two total is suggested, not required', () => {
  const suggestion = (panel: HTMLElement) =>
    within(panel).queryByText('Odporúčané: 8 (mocnina dvoch, pavúk bez voľných žrebov a predkola). Uložiť môžete aj iný počet.');
  const useButton = (panel: HTMLElement) => within(panel).queryByRole('button', { name: 'Použiť 8' });

  it('BRK-002 AC1, RUL-009 AC1: switching 3 groups of 5 to a total prefills 8 and says it is the suggestion', async () => {
    fakeServer();
    renderScreen();
    const panel = await rulePanel();
    // Per group shows no suggestion.
    expect(suggestion(panel)).not.toBeInTheDocument();
    fireEvent.change(modeSelect(panel), { target: { value: 'total' } });
    expect(countInput(panel)).toHaveValue(8);
    expect(suggestion(panel)).toBeInTheDocument();
    // The prefilled count already is the suggestion: nothing to apply.
    expect(useButton(panel)).not.toBeInTheDocument();
    expect(saveButton(panel)).toBeEnabled();
  });

  it('BRK-002 AC1: the suggestion is offered again while another total is typed, and applies with one tap', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const panel = await rulePanel();
    fireEvent.change(modeSelect(panel), { target: { value: 'total' } });
    fireEvent.change(countInput(panel), { target: { value: '10' } });
    expect(suggestion(panel)).toBeInTheDocument();
    fireEvent.click(useButton(panel)!);
    expect(countInput(panel)).toHaveValue(8);
    expect(useButton(panel)).not.toBeInTheDocument();
    fireEvent.click(saveButton(panel));
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]!.body).toEqual({ mode: 'total', count: 8 });
  });

  it('BRK-002 AC1, BRK-004 AC1, RUL-011 AC2: a total that is not a power of two (6) saves as typed, with no warning, and the bracket takes byes', async () => {
    const { calls } = fakeServer({ afterSave: (body) => fifteenView({ mode: 'total', count: body.count }, [2, 2, 2]) });
    renderScreen();
    await setRule('total', '6');
    await waitFor(() => expect(puts(calls)).toHaveLength(1));
    expect(puts(calls)[0]!.body).toEqual({ mode: 'total', count: 6 });
    expect(await screen.findByText('Pravidlo postupu je uložené.')).toBeInTheDocument();
    const panel = await rulePanel();
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
    expect(countInput(panel)).toHaveValue(6);
    expect(countInput(panel)).not.toHaveAttribute('aria-invalid', 'true');
    // The bracket preview handles 6 as usual: the top seeds get the byes (RUL-011 item 2).
    expect(await screen.findByText(/MUŽI · 6 POSTUPUJÚCICH/)).toBeInTheDocument();
    expect(screen.getByText(/Voľný žreb: nasadenie/)).toBeInTheDocument();
  });

  it('BRK-002 AC1: an already saved total is not overwritten by the suggestion', async () => {
    fakeServer({ view: fifteenView({ mode: 'total', count: 6 }, [2, 2, 2]) });
    renderScreen();
    const panel = await rulePanel();
    expect(modeSelect(panel)).toHaveValue('total');
    expect(countInput(panel)).toHaveValue(6);
    expect(suggestion(panel)).toBeInTheDocument();
    expect(useButton(panel)).toBeInTheDocument();
    // Per group and back starts again from the saved total, not the suggestion.
    fireEvent.change(modeSelect(panel), { target: { value: 'per_group' } });
    fireEvent.change(countInput(panel), { target: { value: '3' } });
    expect(suggestion(panel)).not.toBeInTheDocument();
    fireEvent.change(modeSelect(panel), { target: { value: 'total' } });
    expect(countInput(panel)).toHaveValue(6);
    expect(saveButton(panel)).toBeDisabled();
  });

  it('BRK-002 AC1: a confirmed bracket shows no suggestion', async () => {
    fakeServer({ view: { ...fifteenView({ mode: 'total', count: 6 }, [2, 2, 2]), status: 'confirmed' as const } });
    renderScreen();
    const panel = await rulePanel();
    expect(suggestion(panel)).not.toBeInTheDocument();
    expect(useButton(panel)).not.toBeInTheDocument();
  });
});
