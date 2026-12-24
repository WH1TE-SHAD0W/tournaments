// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/lib/i18n';
import { MatchEditorDialog } from '../../match-editor/MatchEditorDialog';
import { CorrectionSheet } from '../CorrectionSheet';
import type { RefereeCompletedMatch } from '../matches-query';

// The server refuses a correction with one code, CORRECTION_WINNER_BLOCKED, for several reasons: the bracket is drawn, or a
// decider that rests on the result has begun, also when the winner stays the same. The real Slovak text must hold for all.

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

const fetchMock = vi.fn();
const match = {
  id: 'm1', version: 3, stage: 'decider', status: 'completed', bestOf: 3,
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' },
  winner: 'A', sets: [{ index: 1, pointsA: 11, pointsB: 7 }, { index: 2, pointsA: 11, pointsB: 5 }],
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const show = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  localStorage.setItem('rally_referee_name', 'Dušan Hudák');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('a refused correction names a reason that holds with and without a bracket', () => {
  it('ADM-006 AC5: the match editor says that other matches rest on the result, not that the bracket must be drawn again', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { match }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'CORRECTION_WINNER_BLOCKED' }));
    show(<MatchEditorDialog matchId="m1" onSaved={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Uložiť výsledok' }));
    const text = (await screen.findByRole('alert')).textContent;
    expect(text).toContain('závisia ďalšie zápasy');
    expect(text).not.toContain('vyžrebovať');
  });

  it('SCO-012 AC3: the referee is told that other matches rest on the result, not that the winner cannot be changed', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'CORRECTION_WINNER_BLOCKED' }));
    show(<CorrectionSheet match={match as unknown as RefereeCompletedMatch} onDone={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť opravu' }));
    const text = (await screen.findByRole('alert')).textContent;
    expect(text).toContain('závisia ďalšie zápasy');
    expect(text).not.toMatch(/víťaz/i);
  });
});
