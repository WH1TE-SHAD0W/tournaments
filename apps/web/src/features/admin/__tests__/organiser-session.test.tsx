// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/lib/i18n';
import { queryClient as appClient } from '@/queryClient';
import { AdminGuard } from '../AdminGuard';
import { AdminSignIn } from '../AdminSignIn';
import { AdminConsole } from '../console/AdminConsole';
import { organiserSessionOptions, setOrganiserSession } from '../organiser-session';

// DSH-014 item 3 (#1399): every organiser sign-in and sign-out of this tab, the console's included, reaches what the
// headers outside the console know.
const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ history: { push: vi.fn() } }),
  useLocation: () => ({ pathname: '/admin/t/t-1/audit', href: '/admin/t/t-1/audit' }),
  Outlet: () => null,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

const { queryKey } = organiserSessionOptions();
const known = (client: QueryClient) => client.getQueryData(queryKey);
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let user: unknown;

beforeEach(() => {
  vi.clearAllMocks();
  user = null;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/api/auth/get-session')) return reply(user === null ? null : { session: { id: 's' }, user });
    if (url.endsWith('/api/auth/sign-in/email')) {
      user = { id: 'u' };
      return reply({});
    }
    if (url.endsWith('/api/auth/sign-out')) {
      user = null;
      return reply({ success: true });
    }
    return reply({ code: 'NOT_FOUND' }, 404);
  }));
});
afterEach(() => {
  cleanup();
  appClient.clear();
  vi.unstubAllGlobals();
});

/** `node` in a tab whose headers currently know `signedIn`. */
function renderKnowing(signedIn: boolean, node: ReactNode, client = new QueryClient()) {
  setOrganiserSession(client, signedIn);
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  return client;
}
// The console also offers it in the folded "Menu" (ADM-020 item 4; jsdom applies no CSS): the header's own button is last.
const signOutButton = async () => (await screen.findAllByRole('button', { name: 'Odhlásiť sa' })).at(-1)!;

describe('DSH-014 the headers follow the console\'s session', () => {
  it('DSH-014 AC3: a sign-in on the sign-in page updates the headers, before the console has checked it', async () => {
    renderKnowing(false, <AdminSignIn />, appClient);
    fireEvent.change(await screen.findByLabelText('E-MAIL'), { target: { value: 'sprava@example.test' } });
    fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: 'example-not-a-secret' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin' }));
    expect(known(appClient)).toBe(true);
  });

  it('DSH-014 AC3: the sign-in page passes on a session it finds, and its sign-out', async () => {
    user = { id: 'u' };
    renderKnowing(false, <AdminSignIn />, appClient);
    const button = await signOutButton();
    expect(known(appClient)).toBe(true);
    fireEvent.click(button);
    await waitFor(() => expect(known(appClient)).toBe(false));
  });

  it('DSH-014 AC3: the console\'s guard passes on a session it finds and one that has ended', async () => {
    user = { id: 'u' };
    const found = renderKnowing(false, <AdminGuard><p>Obsah správy</p></AdminGuard>);
    await waitFor(() => expect(known(found)).toBe(true));
    cleanup();
    user = null;
    const ended = renderKnowing(true, <AdminGuard><p>Obsah správy</p></AdminGuard>);
    await waitFor(() => expect(known(ended)).toBe(false));
  });

  it('DSH-014 AC3: the console\'s sign-out updates the headers', async () => {
    user = { id: 'u' };
    const client = renderKnowing(true, <AdminConsole />);
    fireEvent.click(await signOutButton());
    await waitFor(() => expect(known(client)).toBe(false));
  });

  it('DSH-014 AC3: the sign-out of an account waiting for approval updates the headers', async () => {
    user = { id: 'u', role: 'organiser', approvalStatus: 'pending' };
    const client = renderKnowing(false, <AdminGuard><p>Obsah správy</p></AdminGuard>);
    const button = await signOutButton();
    await waitFor(() => expect(known(client)).toBe(true));
    fireEvent.click(button);
    await waitFor(() => expect(known(client)).toBe(false));
  });
});
