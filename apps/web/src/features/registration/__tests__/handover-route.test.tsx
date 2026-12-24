// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { lazy, Suspense } from 'react';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlayerRegistration } from '../PlayerRegistration';

const mockNavigate = vi.fn();
const mockRegisterPost = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  // The route file calls createFileRoute(path)(options): keep the options so the page component can be rendered.
  // The build plugin may split the route's component into a lazy chunk; render it the same way.
  lazyRouteComponent: (load: () => Promise<Record<string, React.ComponentType>>, name = 'default') =>
    lazy(async () => ({ default: (await load())[name] })),
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
// `t` must be one stable object: the form's effect depends on it.
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/api', () => ({
  api: { api: { public: { tournament: { $get: async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }) } }, register: { $post: (...a: unknown[]) => mockRegisterPost(...a), $get: async () => ({ json: async () => ({ open: true, fields: {} }) }) } } },
}));

describe('REG-003 AC1: from the form to the link on the confirmation page when the browser keeps nothing', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete (globalThis as Record<string, unknown>).localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: window.localStorage });
  });

  it('REG-003 AC1: with site data blocked the token travels in memory and the route shows the new player\'s link and the warning', async () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    // The site key arrives from the server first; the widget (and its token) is drawn after it.
    let drawn = 0;
    window.turnstile = { render: (_c, o) => { drawn += 1; o.callback('test-turnstile-token'); return 'w'; }, reset: () => {}, remove: () => {} };
    mockRegisterPost.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ personalToken: 'tok_memory_only_1', player: { status: 'pending' } }),
    });

    render(<PlayerRegistration />);
    await waitFor(() => expect(drawn).toBeGreaterThan(0));
    fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Jakub Kováč' } });
    fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: '24' } });
    fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: 'Muž' } });
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    cleanup();

    const { Route } = (await import('@/routes/t.$tournamentId.register.confirmation.index')) as unknown as {
      Route: { options: { component: React.ComponentType } };
    };
    const Page = Route.options.component;
    render(<Suspense fallback={null}><Page /></Suspense>);
    expect(await screen.findByText(`${window.location.origin}/player?token=tok_memory_only_1`)).toBeTruthy();
    expect(screen.getByText('linkNotSaved')).toBeTruthy();
    expect(screen.getByText('status_pending')).toBeTruthy();
  });
});
