// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MatchEditorDialog } from '../MatchEditorDialog';

// ADM-006 (#427): the admin's match editor. Fetch is faked; the server's tests (admin-edit, knock-on, reset) cover the rules.

const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

const fetchMock = vi.fn();
const match = {
  id: 'm1',
  version: 3,
  stage: 'playoff',
  status: 'completed',
  bestOf: 3,
  playerA: { id: 'a', name: 'Jozef Horváth' },
  playerB: { id: 'b', name: 'Mária Kováčová' },
  winner: 'A',
  sets: [
    { pointsA: 11, pointsB: 7 },
    { pointsA: 11, pointsB: 5 },
  ],
};
const preview = {
  advancesChange: true,
  needsReset: false,
  standings: [],
  qualifiers: { added: [], removed: [], seedsChanged: false },
  bracket: {
    notStarted: [{ matchId: 'f', round: 2, status: 'scheduled', completed: false, changes: [{ slot: 'A', before: { playerId: 'a', name: 'Jozef Horváth' }, after: { playerId: 'b', name: 'Mária Kováčová' } }] }],
    started: [],
  },
};

function json(status: number, body: unknown = null): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
const call = (i: number) => {
  const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit | undefined];
  return { url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body as string) : null, requestId: new Headers(init?.headers).get('X-Request-ID') };
};

function renderEditor(onSaved = vi.fn(), onClose = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MatchEditorDialog matchId="m1" onSaved={onSaved} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onSaved, onClose };
}
const pointsInput = (set: number, name: string) => screen.getByLabelText(`matchEditor.pointsOf${JSON.stringify({ n: set, name })}`) as HTMLInputElement;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-006 AC1: the admin sets any match result from the editor', () => {
  it('ADM-006 AC1: the editor reads the match and fills its stored sets; saving sends the sets, the status and the version', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { match }));
    fetchMock.mockResolvedValueOnce(json(200, { edit: { version: 4, status: 'completed', winner: 'A', sets: [2, 1], games: [] } }));
    const { onSaved } = renderEditor();
    await screen.findByText('Jozef Horváth');
    expect(call(0).url).toContain('/matches/m1');
    expect(pointsInput(1, 'Jozef Horváth').value).toBe('11');
    expect(pointsInput(2, 'Mária Kováčová').value).toBe('5');

    fireEvent.change(pointsInput(2, 'Mária Kováčová'), { target: { value: '13' } });
    fireEvent.change(pointsInput(2, 'Jozef Horváth'), { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.addSet' }));
    fireEvent.change(pointsInput(3, 'Jozef Horváth'), { target: { value: '11' } });
    fireEvent.change(pointsInput(3, 'Mária Kováčová'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith('matchEditor.saved'));
    expect(call(1).url).toMatch(/\/matches\/m1\/edit$/);
    expect(call(1).body).toEqual({ version: 3, status: 'completed', sets: [{ pointsA: 11, pointsB: 7 }, { pointsA: 11, pointsB: 13 }, { pointsA: 11, pointsB: 8 }] });
    expect(call(1).requestId).toBeTruthy();
  });

  it('ADM-006 AC1: a walkover sends no sets and the chosen winner; without a winner nothing is sent', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { match }));
    fetchMock.mockResolvedValueOnce(json(200, { edit: { version: 4, status: 'walkover', winner: 'B', sets: [2, 0], games: [] } }));
    const { onSaved } = renderEditor();
    await screen.findByText('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('matchEditor.status'), { target: { value: 'walkover' } });
    fireEvent.change(screen.getByLabelText('matchEditor.winner'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('matchEditor.winnerRequired');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('matchEditor.winner'), { target: { value: 'B' } });
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(call(1).body).toEqual({ version: 3, status: 'walkover', winner: 'B', sets: [] });
  });

  it('ADM-006 AC1: a stale version is told and the match is read again', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { match }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION' }));
    fetchMock.mockResolvedValueOnce(json(200, { match: { ...match, version: 4 } }));
    renderEditor();
    await screen.findByText('Jozef Horváth');
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(call(2).method).toBe('GET');
  });
});

describe('ADM-006 AC2 / SCO-012 AC3: a change that alters who advances shows its knock-on effect first', () => {
  it('ADM-006 AC2: when only the tie the admin decides changes, the editor says so and names no bracket place', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { match }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    const tieOnly = { ...preview, qualifiers: { ...preview.qualifiers, tieChanged: true }, bracket: { notStarted: [], started: [] } };
    fetchMock.mockResolvedValueOnce(json(200, { preview: tieOnly }));
    renderEditor();
    await screen.findByText('Jozef Horváth');
    fireEvent.change(pointsInput(1, 'Mária Kováčová'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));
    expect(await screen.findByText('matchEditor.tie')).toBeTruthy();
    expect(screen.queryByText('matchEditor.placing')).toBeNull();
  });

  it('ADM-006 AC2: KNOCK_ON_CONFIRM_REQUIRED reads the preview, lists the bracket change, and the confirm button sends confirm', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { match }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    fetchMock.mockResolvedValueOnce(json(200, { preview }));
    fetchMock.mockResolvedValueOnce(json(200, { edit: { version: 4, status: 'completed', winner: 'B', sets: [0, 2], games: [] } }));
    const { onSaved } = renderEditor();
    await screen.findByText('Jozef Horváth');
    fireEvent.change(pointsInput(1, 'Jozef Horváth'), { target: { value: '5' } });
    fireEvent.change(pointsInput(1, 'Mária Kováčová'), { target: { value: '11' } });
    fireEvent.change(pointsInput(2, 'Jozef Horváth'), { target: { value: '7' } });
    fireEvent.change(pointsInput(2, 'Mária Kováčová'), { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));

    expect(await screen.findByText('matchEditor.knockOnTitle')).toBeTruthy();
    expect(screen.getByText(`matchEditor.slotChange${JSON.stringify({ round: 2, before: 'Jozef Horváth', after: 'Mária Kováčová' })}`)).toBeTruthy();
    expect(call(2).url).toMatch(/\/matches\/m1\/edit\/preview$/);
    expect(call(2).body).not.toHaveProperty('confirm');
    expect(onSaved).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.confirm' }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(call(3).body).toMatchObject({ version: 3, confirm: true });
    expect(call(3).requestId).not.toBe(call(1).requestId);
  });

  it('SCO-012 AC3: changing a value after the preview drops the shown effect, and a refused change is told', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { match }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    fetchMock.mockResolvedValueOnce(json(200, { preview: { ...preview, bracket: { notStarted: [], started: preview.bracket.notStarted } } }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'CORRECTION_WINNER_BLOCKED' }));
    renderEditor();
    await screen.findByText('Jozef Horváth');
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));
    expect(await screen.findByText(`matchEditor.slotReplay${JSON.stringify({ round: 2, before: 'Jozef Horváth', after: 'Mária Kováčová' })}`)).toBeTruthy();
    fireEvent.change(pointsInput(1, 'Mária Kováčová'), { target: { value: '9' } });
    expect(screen.queryByText('matchEditor.knockOnTitle')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'matchEditor.save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('matchEditor.blocked');
    expect(call(3).body).not.toHaveProperty('confirm');
  });
});
