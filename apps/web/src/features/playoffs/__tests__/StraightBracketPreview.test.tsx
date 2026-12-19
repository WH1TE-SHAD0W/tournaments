// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { previewBracket } from '@tournaments/rules';
import { BracketPreviewScreen } from '../BracketPreviewScreen';
import type { BracketPreviewView } from '../playoffs-api';

/** Four synthetic players (docs/05-slovak.md) of a division straight to its bracket. */
const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová'];
const VERSION = '0123456789abcdef0123456789abcdef';

function straightPreview(over: { drawn?: boolean; confirmed?: boolean; locked?: boolean } = {}): BracketPreviewView {
  const drawn = over.drawn ?? true;
  const confirmed = over.confirmed ?? false;
  const qualifiers = drawn ? NAMES.map((name, i) => ({ seed: i + 1, playerId: `p-${i + 1}`, name, groupId: '', groupName: '' })) : [];
  const built = drawn && !confirmed ? previewBracket(qualifiers.map((q) => ({ seed: q.seed, playerId: q.playerId, groupId: null }))) : null;
  return {
    divisionId: 'div-a',
    status: confirmed ? 'confirmed' : 'settled',
    canConfirm: drawn && !confirmed,
    blocker: confirmed ? 'confirmed' : drawn ? null : 'not_drawn',
    defaultMode: 'byes',
    version: drawn ? VERSION : null,
    qualifiers,
    countsSameInBothModes: built?.ok ? built.preview.countsSameInBothModes : null,
    players: built?.ok ? [...built.preview.players] : [],
    brackets: built?.ok ? { byes: built.preview.brackets.byes, play_in: built.preview.brackets.play_in } : null,
    straight: { drawn, confirmed, locked: over.locked ?? false },
  };
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function fakeServer(preview: BracketPreviewView, answers: { swap?: () => Response } = {}) {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (method === 'GET' && url.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Ženy' }]);
      if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/qualifiers')) {
        return json(200, {
          divisionId: 'div-a', rule: { mode: 'per_group', count: 2 }, status: 'no_groups', complete: false, unfinishedMatches: 0,
          qualifiersFinal: false, seedsFinal: false, qualifiers: [], cutLine: { total: 0, groups: [] }, seedTies: [], groupTies: [], lastSpotTie: null,
        });
      }
      if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/bracket-preview')) return json(200, preview);
      if (method === 'POST' && url.endsWith('/bracket-draw')) return json(200, { divisionId: 'div-a', order: ['p-2', 'p-1', 'p-4', 'p-3'] });
      if (method === 'POST' && url.endsWith('/bracket-swap')) return answers.swap ? answers.swap() : json(200, { divisionId: 'div-a', order: [], matchIds: [] });
      if (method === 'POST' && url.endsWith('/bracket')) return json(201, { divisionId: 'div-a', mode: body.mode, stage: 'playoffs', matchIds: ['m-1'], readyMatchIds: [], dealtMatchIds: [] });
      if (method === 'GET' && url.includes('/api/admin/')) return json(200, {});
      throw new Error(`unexpected ${method} ${url}`);
    }),
  );
  return calls;
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BracketPreviewScreen />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BRK-004 item 4 (#893): a division straight to its bracket draws its seed order', () => {
  it('BRK-004 item 4: before the draw the screen offers the draw and Confirm is off with the reason', async () => {
    const calls = fakeServer(straightPreview({ drawn: false }));
    renderScreen();
    const drawButton = await screen.findByRole('button', { name: 'Vylosovať nasadenie' });
    expect(screen.getByText('Najprv vylosujte nasadenie.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Potvrdiť pavúk' })).toBeDisabled();
    // No group-stage panels: no qualifier rule, no cut line, no "no locked groups" empty state.
    expect(screen.queryByText('Kategória nemá zamknuté skupiny.')).toBeNull();
    fireEvent.click(drawButton);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/admin/playoffs/div-a/bracket-draw'))).toBe(true));
    expect(await screen.findByText('Nasadenie je vylosované. Skontrolujte pavúk a potvrďte ho.')).toBeInTheDocument();
  });

  it('BRK-004 item 4: once drawn, the seed order, a re-draw, the two modes and Confirm in the chosen mode', async () => {
    const calls = fakeServer(straightPreview());
    renderScreen();
    const list = await screen.findByRole('list', { name: 'Poradie nasadenia' });
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('strong')?.textContent)).toEqual(NAMES);
    expect(screen.getByRole('button', { name: 'Vylosovať znova' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Predkolo/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť pavúk' }));
    // The dialog says the seeds can still be swapped until a bracket match starts (item 5).
    expect(await screen.findByText('Režim potom už nemožno zmeniť. Nasadenie možno vymeniť, kým sa nezačne žiadny zápas pavúka.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/div-a/bracket'))?.body).toEqual({ mode: 'play_in', version: VERSION }),
    );
  });
});

describe('BRK-004 items 5 and 6 (#893): the seed swap of the drawn bracket', () => {
  it('BRK-004 item 5: the prototype swap bar sends the two seed positions with the preview version', async () => {
    const calls = fakeServer(straightPreview());
    renderScreen();
    const first = await screen.findByRole('combobox', { name: 'Prvé nasadenie' });
    const second = screen.getByRole('combobox', { name: 'Druhé nasadenie' });
    const swap = screen.getByRole('button', { name: 'Vymeniť nasadenie' });
    expect(within(first).getAllByRole('option').map((o) => o.textContent)).toEqual(NAMES.map((n, i) => `Nasadenie ${i + 1} · ${n}`));
    fireEvent.change(first, { target: { value: '1' } });
    fireEvent.change(second, { target: { value: '1' } });
    expect(swap).toBeDisabled(); // the same position twice
    fireEvent.change(second, { target: { value: '4' } });
    fireEvent.click(swap);
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/bracket-swap'))?.body).toEqual({ seedA: 1, seedB: 4, version: VERSION }),
    );
    expect(await screen.findByText('Nasadenie je vymenené. Zmena sa zapísala do záznamu zmien.')).toBeInTheDocument();
  });

  it('BRK-004 item 6: a 409 MATCH_LOCKED answer says the bracket is locked', async () => {
    fakeServer(straightPreview(), { swap: () => json(409, { code: 'MATCH_LOCKED' }) });
    renderScreen();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Druhé nasadenie' }), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vymeniť nasadenie' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Pavúk je zamknutý');
  });

  it('BRK-004 item 6: after the confirmation a started bracket shows the lock instead of the swap bar', async () => {
    fakeServer(straightPreview({ confirmed: true, locked: true }));
    renderScreen();
    expect(await screen.findByText('Pavúk je zamknutý: niektorý jeho zápas sa už začal alebo skončil. Nasadenie už nemožno meniť.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vymeniť nasadenie' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Vylosovať znova' })).toBeNull();
  });

  it('BRK-004 item 5: after the confirmation, before any match starts, the swap bar stays', async () => {
    fakeServer(straightPreview({ confirmed: true }));
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Vymeniť nasadenie' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potvrdiť pavúk' })).toBeNull();
  });
});
