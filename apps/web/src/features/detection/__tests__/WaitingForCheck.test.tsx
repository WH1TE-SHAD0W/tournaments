// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WaitingForCheck } from '../WaitingForCheck';
import '@/lib/i18n';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params }: { children: React.ReactNode; to: string; params: { tournamentId: string } }) => (
    <a href={to.replace('$tournamentId', params.tournamentId)}>{children}</a>
  ),
}));

const answer = (players: { flag: string | null; memberState: string }[]) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ players }), { status: 200, headers: { 'content-type': 'application/json' } })));

const show = () => {
  window.history.pushState({}, '', '/admin/t/t1/divisions?pool=sstz');
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <WaitingForCheck />
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DIV-015: players waiting for a check, on the SSTZ pool of "Kategórie"', () => {
  it('DIV-015 AC2: says how many flagged players are not verified and links to "Detekcie"', async () => {
    answer([{ flag: 'clear', memberState: 'off' }, { flag: 'unclear', memberState: 'club' }, { flag: null, memberState: 'off' }, { flag: null, memberState: 'sstz' }]);
    show();
    expect(await screen.findByText('2 označení hráči čakajú na kontrolu.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Detekcie' }).getAttribute('href')).toBe('/admin/t/t1/detections');
  });

  it('DIV-015 AC2: shows nothing when nobody waits', async () => {
    answer([{ flag: null, memberState: 'off' }]);
    const view = show();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(view.container.textContent).toBe('');
  });
});
