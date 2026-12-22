// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDeviceId } from '@/lib/device';
import { RefereePinScreen } from '../pin';
import { noteDiscarded, peekDiscardedNotice, resetSignOutOutbox } from '../sign-out-outbox';

let listStatus = 401;
/** The session check: the match list, scoped to the tournament of the page. */
const isList = (url: string) => /\/api\/referee\/(t\/[^/]+\/)?matches$/.test(url);
import { readStoredTaps, tapStoreKey, writeStoredTaps } from '../tap-store';

// SCO-013 items 6 and 7 (#1443): the PIN screen is where an ended session's waiting actions are dropped, and where
// the one warning shows after a sign-out from a referee page.
const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('../../tournament-site/SignInLinks', () => ({ SignInLinks: () => null }));

const WARNING = 'Niektoré akcie sa nepodarilo odoslať, preto boli zahodené. Skontroluj skóre zápasu.';
const fetchMock = vi.fn();
const key = (matchId: string) => tapStoreKey(matchId, getDeviceId());
const storeTap = (matchId: string, requestId: string) =>
  writeStoredTaps(localStorage, key(matchId), { version: 2, taps: [{ requestId, seq: 3, side: 'A' }] });

function renderPin() {
  window.history.replaceState(null, '', '/t/t-rozhodca/referee/pin');
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RefereePinScreen />
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  await import('@/lib/i18n');
  localStorage.clear();
  resetSignOutOutbox();
  listStatus = 401;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/signin')) return new Response('{}', { status: 200 });
    // the session check: 401 when the session has ended, 200 while it still holds
    if (isList(url)) return new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: listStatus });
    return new Response(JSON.stringify({ name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava' }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

const tapCalls = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes('/tap'));

describe('SCO-013 item 6: no replay into a later session', () => {
  it('SCO-013 AC6: taps left by a session that ended without a sign-out are dropped on the PIN screen, unsent, with the one warning', async () => {
    storeTap('m1', 'req-stare-1');
    storeTap('m2', 'req-stare-2');
    renderPin();
    expect((await screen.findByRole('alert')).textContent).toBe(WARNING);
    expect(readStoredTaps(localStorage, key('m1'))).toBeNull();
    expect(readStoredTaps(localStorage, key('m2'))).toBeNull();
    expect(tapCalls()).toEqual([]);
  });

  it('SCO-013 AC5, AC6: the PIN screen opened while the session still holds (Back, a bookmark) keeps the taps and warns nothing', async () => {
    listStatus = 200;
    storeTap('m1', 'req-zive-1');
    renderPin();
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => isList(String(call[0])))).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(readStoredTaps(localStorage, key('m1'))?.taps).toHaveLength(1);
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it('SCO-013 AC6: with no answer to the session check nothing is decided: the taps stay until a sign-in', async () => {
    storeTap('m1', 'req-zive-1');
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (isList(String(input))) throw new TypeError('network lost');
      return base(input);
    });
    renderPin();
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => isList(String(call[0])))).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(readStoredTaps(localStorage, key('m1'))?.taps).toHaveLength(1);
  });

  it('SCO-013 AC6: a later sign-in sends nothing from the earlier session, even taps stored after the screen opened', async () => {
    const view = renderPin();
    // a tab closed during a sign-out may leave taps after the screen opened
    storeTap('m1', 'req-stare-1');
    fireEvent.change(view.container.querySelector('#ref-pin')!, { target: { value: '482913' } });
    fireEvent.submit(view.container.querySelector('form')!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith(expect.objectContaining({ to: '/t/$tournamentId/referee', replace: true }));
    expect(readStoredTaps(localStorage, key('m1'))).toBeNull();
    expect(tapCalls()).toEqual([]);
    // SCO-013 AC7: the match list the sign-in opens shows the one warning
    expect(peekDiscardedNotice()).toBe(true);
  });

  it('SCO-013 AC7: nothing waiting shows no warning and asks the server nothing', async () => {
    renderPin();
    await screen.findByLabelText(/PIN/i);
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(fetchMock.mock.calls.some((call) => isList(String(call[0])))).toBe(false);
  });
});

describe('SCO-013 item 7: the warning after a sign-out from a referee page', () => {
  it('SCO-013 AC7: the PIN screen a sign-out opens shows the warning once, announced; the next visit shows nothing', async () => {
    noteDiscarded();
    renderPin();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(WARNING);
    expect(peekDiscardedNotice()).toBe(false);
    cleanup();
    renderPin();
    await screen.findByLabelText(/PIN/i);
    expect(screen.queryByText(WARNING)).toBeNull();
  });
});
