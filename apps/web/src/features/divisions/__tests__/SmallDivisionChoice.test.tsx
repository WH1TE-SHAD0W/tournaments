// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { SmallDivisionChoice } from '../SmallDivisionChoice';
import type { AdminDivision } from '../divisions-model';
import { isSmallChoiceRefusal } from '../divisions-model';
import { moveFailureOf } from '../stage-model';
import { RpcError } from '@/lib/rpc';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Synthetic division and counts only; no player data.
const division: AdminDivision = { id: 'div-a', name: 'Malá kategória', minAge: 0, maxAge: 120, sexRule: 'any', stage: 'pool', smallDivisionChoice: null };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function fakeFetch(options: { playerCount: number; saved?: string | null; patchAnswer?: () => Response }) {
  const patches: Array<{ body: unknown; requestId: string | null }> = [];
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.split('?')[0];
    if (method === 'GET' && path.endsWith('/api/admin/divisions/div-a/group-sizes')) {
      return json(200, { playerCount: options.playerCount, groupSizes: [options.playerCount], smallDivisionOptions: [], smallDivisionChoice: options.saved ?? null });
    }
    if (method === 'PATCH' && path.endsWith('/api/admin/divisions/div-a')) {
      patches.push({ body: init?.body ? JSON.parse(String(init.body)) : undefined, requestId: new Headers(init?.headers).get('X-Request-ID') });
      return options.patchAnswer ? options.patchAnswer() : json(200, { id: 'div-a', smallDivisionChoice: 'one_group' });
    }
    if (method === 'GET' && path.endsWith('/api/admin/divisions')) return json(200, [division]);
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { patches };
}

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SmallDivisionChoice division={division} />
    </QueryClientProvider>,
  );
}

describe('DIV-005 item 3: small-division choice panel', () => {
  it('DIV-005 AC3: offers both choices under 6 players and marks the saved one', async () => {
    fakeFetch({ playerCount: 5, saved: 'straight_to_bracket' });
    renderPanel();
    const straight = await screen.findByRole('button', { name: 'Rovno do pavúka' });
    expect(straight).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Jedna skupina' })).toHaveAttribute('aria-pressed', 'false');
    expect(straight.className).toContain('small-division-choice-button');
  });

  it('DIV-005 item 4: "Rovno do pavúka" can be chosen, with a hint that the draw follows in the bracket (#893)', async () => {
    const { patches } = fakeFetch({ playerCount: 5, saved: 'one_group' });
    renderPanel();
    const straight = await screen.findByRole('button', { name: 'Rovno do pavúka' });
    expect(straight).toBeEnabled();
    expect(screen.getByText('Rovno do pavúka: bez skupín, nasadenie určí žreb. Po spustení kategórie pokračujete v pavúku.')).toBeInTheDocument();
    fireEvent.click(straight);
    await waitFor(() => expect(patches).toHaveLength(1));
  });

  it('DIV-005 item 3: a 520 answer is retried with the same request id', async () => {
    const { patches } = fakeFetch({
      playerCount: 5,
      patchAnswer: (() => {
        let calls = 0;
        return () => {
          calls += 1;
          return calls === 1 ? json(520, { code: 'INTERNAL_ERROR' }) : json(200, { id: 'div-a', smallDivisionChoice: 'one_group' });
        };
      })(),
    });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Jedna skupina' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Jedna skupina' }));
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1].body).toEqual({ smallDivisionChoice: 'one_group' });
    expect(patches[1].requestId).toBeTruthy();
    expect(patches[1].requestId).toBe(patches[0].requestId);
  });

  it('DIV-005 item 3: the server refusal maps to its own message on the draw and start paths', () => {
    const refusal = new RpcError(409, 'INVALID_STATE', 'smallDivisionChoice');
    expect(isSmallChoiceRefusal(refusal)).toBe(true);
    expect(isSmallChoiceRefusal(new RpcError(409, 'INVALID_STATE', 'playerId'))).toBe(false);
    expect(moveFailureOf('start', refusal).failure).toBe('smallChoice');
  });

  it('DIV-005 AC3: shows nothing at 6 players', async () => {
    fakeFetch({ playerCount: 6 });
    const { container } = renderPanel();
    await waitFor(() => expect(container.querySelector('.small-division-choice')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Jedna skupina' })).toBeNull();
  });

  it('DIV-005 AC3 & PLT-001: saves the chosen layout with a request id', async () => {
    const { patches } = fakeFetch({ playerCount: 5 });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Jedna skupina' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].body).toEqual({ smallDivisionChoice: 'one_group' });
    expect(patches[0].requestId).toBeTruthy();
  });

  it('DIV-005 AC3: a refused save shows the error code and keeps the saved choice', async () => {
    fakeFetch({
      playerCount: 5,
      saved: null,
      patchAnswer: () => json(409, { code: 'INVALID_STATE', field: 'smallDivisionChoice' }),
    });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Jedna skupina' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Túto akciu nie je možné vykonať v aktuálnom stave.');
    expect(screen.getByRole('button', { name: 'Jedna skupina' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Zatiaľ nevybraté.')).toBeInTheDocument();
  });

  it('DIV-005 AC3: a failed load shows an error instead of the choices', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(500, { code: 'INTERNAL_ERROR' })));
    renderPanel();
    expect(await screen.findByText('Voľbu sa nepodarilo načítať. Skúste to znova.')).toBeInTheDocument();
  });
});
