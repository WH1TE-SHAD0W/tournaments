// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RefereePinScreen } from '../pin';

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }) }));
vi.mock('../../tournament-site/SignInLinks', () => ({ SignInLinks: () => null }));

function renderPin(status: number) {
  window.history.replaceState(null, '', '/t/t-rozhodca/referee/pin');
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/signin')) return new Response('{}', { status });
    return new Response(JSON.stringify({ name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava' }), { status: 200 });
  }));
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RefereePinScreen />
    </QueryClientProvider>,
  );
  fireEvent.change(view.container.querySelector('#ref-pin')!, { target: { value: '482913' } });
  fireEvent.submit(view.container.querySelector('form')!);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('DSH-012 item 8: the referee sign-in leaves the PIN-session note (#1226)', () => {
  it('DSH-012 AC8: a referee sign-in that succeeds notes this tournament\'s session (the role only, never the PIN)', async () => {
    renderPin(200);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(localStorage.getItem('rally_pin_session:t-rozhodca')).toBe('referee');
    expect(JSON.stringify({ ...localStorage })).not.toContain('482913');
  });

  it('DSH-012 AC8: a refused PIN leaves no note', async () => {
    renderPin(401);
    await new Promise((r) => setTimeout(r, 50));
    expect(localStorage.getItem('rally_pin_session:t-rozhodca')).toBeNull();
  });
});
