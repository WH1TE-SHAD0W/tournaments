// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { BracketPreviewScreen } from '../BracketPreviewScreen';
import type { QualifiersView } from '../playoffs-api';
import { previewFor, settledView } from './fixtures';

// BRK-002 item 4 on the admin bracket preview: a division of one group with a bracket (DIV-005 item 5, #1499).
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** One group of seven, one of them a club player: six may advance. */
function oneGroupView(count: number, everyone: boolean): QualifiersView {
  const base = settledView(6);
  return {
    ...base,
    rule: { mode: 'per_group', count },
    everyone,
    cutLine: { total: count, groups: [{ groupId: 'g-a', groupName: 'Skupina A', size: 7, qualifying: count, undecided: 0 }] },
  };
}

function fakeServer(view: QualifiersView) {
  const puts: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Ženy' }]);
    if (url.includes('/api/admin/players')) {
      return json(200, { players: Array.from({ length: 7 }, (_, i) => ({ id: `p-${i}`, divisionId: 'div-a', status: 'active', clubPlayer: i === 0 })) });
    }
    if (url.endsWith('/api/admin/playoffs/div-a/qualifiers')) return json(200, view);
    if (url.endsWith('/api/admin/playoffs/div-a/bracket-preview')) return json(200, previewFor(view));
    if (method === 'PUT' && url.endsWith('/qualifiers-rule')) {
      const body = JSON.parse(String(init!.body));
      puts.push(body);
      return json(200, { divisionId: 'div-a', ...body });
    }
    return json(404, { code: 'NOT_FOUND' });
  }));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BracketPreviewScreen />
    </QueryClientProvider>,
  );
  return { puts };
}

async function panel() {
  const rule = await screen.findByRole('region', { name: 'Koľko hráčov postupuje' });
  const select = within(rule).getByRole('combobox') as HTMLSelectElement;
  // The players are read after the view: the numbers appear with them.
  await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
  return { rule, select };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BRK-002 AC4: one group with a bracket on the admin screen', () => {
  it('BRK-002 AC4: everyone advancing shows "Všetci", offers no number under 4, and draws no cut line', async () => {
    fakeServer(oneGroupView(6, true));
    const { rule, select } = await panel();
    expect([...select.options].map((o) => o.textContent)).toEqual(['Všetci', '4', '5']);
    expect(select.selectedOptions[0]).toHaveTextContent('Všetci');
    expect(within(rule).queryByRole('spinbutton')).toBeNull();
    expect(screen.getByText('Postupujú všetci')).toBeInTheDocument();
    expect(screen.queryByRole('separator')).toBeNull();
  });

  it('BRK-002 AC4: a smaller number is saved', async () => {
    const { puts } = fakeServer(oneGroupView(6, true));
    const { rule, select } = await panel();
    fireEvent.change(select, { target: { value: '4' } });
    fireEvent.click(within(rule).getByRole('button', { name: 'Uložiť pravidlo' }));
    await waitFor(() => expect(puts).toEqual([{ mode: 'total', count: 4 }]));
  });

  it('BRK-002 AC4: back to everyone saves the number of active players, never one under 4', async () => {
    const { puts } = fakeServer(oneGroupView(4, false));
    const { rule, select } = await panel();
    expect(select.value).toBe('4');
    expect(screen.getByRole('separator')).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'all' } });
    fireEvent.click(within(rule).getByRole('button', { name: 'Uložiť pravidlo' }));
    await waitFor(() => expect(puts).toEqual([{ mode: 'total', count: 7 }]));
  });
});
