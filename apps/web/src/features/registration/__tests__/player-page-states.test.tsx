// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlayerPlaceholder } from '../PlayerPlaceholder';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { applyStoredTheme } from '@/lib/theme';
import { PERSONAL_LINK_STORAGE_KEY, storePersonalLink } from '@/lib/personal-link';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockNavigate = vi.fn();
const mockPlayerGet = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
// Keys come back as they are, so the tests read the Slovak key names (player.json).
const stableT = (key: string) => key;
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));
vi.mock('@/lib/api', () => ({
  api: { api: { player: { $get: (...args: unknown[]) => mockPlayerGet(...args) } } },
}));

/** The placeholder mounts the player page on a working link, which reads the query client. */
function renderPlaceholder(ui: React.ReactElement) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000 } } })}>{ui}</QueryClientProvider>);
}

const LOADING = 'routes.player.loading';
const TOKEN = 'test-token-not-real-a1';
const OTHER = 'test-token-not-real-b2';

/** A reply the placeholder gets from the typed client: resolves for 200, rejects with the given error otherwise. */
/** A working link: the server's page (synthetic names, no contact data). */
const PAGE = {
  player: { id: 'p-self', name: 'Jakub Kováč', withdrawn: false },
  division: null,
  group: null,
  matches: [],
  nextMatch: null,
  called: null,
};
const ok = () => Promise.resolve({ status: 200, json: () => Promise.resolve(PAGE) });
const notFound = () => Promise.reject(new RpcError(404, 'NOT_FOUND'));
const serverDown = () => Promise.reject(new RpcError(503, 'INTERNAL_ERROR'));
const rateLimited = () => Promise.reject(new RpcError(429, 'RATE_LIMITED', undefined, 30));
const offline = () => Promise.reject(new RpcNetworkError(false));

describe('REG-003 AC4: /player shows the neutral "link not valid" page and only that', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it('REG-003 AC4: a 404 for the address token shows the neutral page, with no hint of who or what was', async () => {
    mockPlayerGet.mockImplementation(notFound);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);

    const heading = await screen.findByRole('heading', { name: 'notValidTitle' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText('notValidText')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(document.body.textContent).not.toMatch(/zmazan|neexist|patr/i);
  });

  it('REG-003 AC4: a 404 with another code (a proxy page, no NOT_FOUND) shows the retry page and keeps the stored link', async () => {
    storePersonalLink(TOKEN);
    mockPlayerGet.mockImplementation(() => Promise.reject(new RpcError(404, 'INTERNAL_ERROR')));
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);

    expect(await screen.findByRole('heading', { name: 'unavailableTitle' })).toBeTruthy();
    expect(screen.queryByText('notValidTitle')).toBeNull();
    expect(screen.getByRole('button', { name: 'retryBtn' })).toBeTruthy();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe(`/player?token=${TOKEN}`);
  });

  it('REG-003 AC4: the heading takes focus again when the notice changes from "not valid" to "link needed"', async () => {
    mockPlayerGet.mockImplementation(notFound);
    const { rerender } = renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);
    const notValid = await screen.findByRole('heading', { name: 'notValidTitle' });
    await waitFor(() => expect(document.activeElement).toBe(notValid));

    notValid.blur();
    rerender(<PlayerPlaceholder />);
    const needLink = await screen.findByRole('heading', { name: 'needLinkTitle' });
    await waitFor(() => expect(document.activeElement).toBe(needLink));
  });

  it('REG-003 AC4: the page asks /api/player once, with the token as its only query value, and never puts it in the title', async () => {
    mockPlayerGet.mockImplementation(notFound);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);
    await screen.findByRole('heading', { name: 'notValidTitle' });

    expect(mockPlayerGet).toHaveBeenCalledTimes(1);
    const [args] = mockPlayerGet.mock.calls[0] as [{ query: unknown }];
    expect(args).toEqual({ query: { token: TOKEN } });
    expect(document.title).not.toContain(TOKEN);
  });

  it('REG-003 AC4: a stored link answered 404 is forgotten, and the page does not loop back to it', async () => {
    storePersonalLink(TOKEN);
    mockPlayerGet.mockImplementation(notFound);

    const { rerender } = renderPlaceholder(<PlayerPlaceholder />);
    // Without an address token the stored link is opened once, by the redirect.
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/player', params: { tournamentId: '' }, search: { token: TOKEN }, replace: true });

    rerender(<PlayerPlaceholder searchToken={TOKEN} />);
    expect(await screen.findByRole('heading', { name: 'notValidTitle' })).toBeTruthy();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBeNull();
    // No second redirect and no second request: the page stays on the neutral answer.
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockPlayerGet).toHaveBeenCalledTimes(1);
  });

  it('REG-003 AC4: a 404 for an address token other than the stored one keeps the stored link', async () => {
    storePersonalLink(OTHER);
    mockPlayerGet.mockImplementation(notFound);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);

    await screen.findByRole('heading', { name: 'notValidTitle' });
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe(`/player?token=${OTHER}`);
  });
});

describe('REG-003 AC3: a working link shows the placeholder, and a stored link is kept on every other failure', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it('REG-003 AC3: a 200 answer shows the player page with the name, never the neutral page', async () => {
    mockPlayerGet.mockImplementation(ok);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeTruthy();
    expect(mockPlayerGet).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('notValidTitle')).toBeNull();
  });

  it('REG-003 AC4: while the answer is pending the loading text shows, never "not valid"', () => {
    mockPlayerGet.mockImplementation(() => new Promise(() => {}));
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);

    expect(screen.getByText(LOADING)).toBeTruthy();
    expect(screen.queryByText('notValidTitle')).toBeNull();
  });

  it('REG-003 AC4: a 5xx answer shows the could-not-load page with a retry, keeps the stored link, and never says not valid', async () => {
    storePersonalLink(TOKEN);
    mockPlayerGet.mockImplementation(serverDown);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);

    expect(await screen.findByRole('heading', { name: 'unavailableTitle' })).toBeTruthy();
    expect(screen.queryByText('notValidTitle')).toBeNull();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe(`/player?token=${TOKEN}`);
  });

  it('REG-003 AC4: a lost connection and a 429 both show the could-not-load page and keep the stored link', async () => {
    storePersonalLink(TOKEN);
    mockPlayerGet.mockImplementation(offline);
    const first = renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);
    expect(await screen.findByRole('heading', { name: 'unavailableTitle' })).toBeTruthy();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe(`/player?token=${TOKEN}`);
    first.unmount();

    mockPlayerGet.mockImplementation(rateLimited);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);
    expect(await screen.findByRole('heading', { name: 'unavailableTitle' })).toBeTruthy();
    expect(screen.queryByText('notValidTitle')).toBeNull();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe(`/player?token=${TOKEN}`);
  });

  it('REG-003 AC4: the retry asks the server again, once per press, and then shows the answer', async () => {
    mockPlayerGet.mockImplementationOnce(serverDown).mockImplementationOnce(ok);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);

    fireEvent.click(await screen.findByRole('button', { name: 'retryBtn' }));
    await waitFor(() => expect(mockPlayerGet).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeTruthy();
    expect(screen.queryByText('unavailableTitle')).toBeNull();
  });

  it('REG-003 AC4: the retry button is at least 44 px tall', async () => {
    mockPlayerGet.mockImplementation(serverDown);
    renderPlaceholder(<PlayerPlaceholder searchToken={TOKEN} />);
    const button = await screen.findByRole('button', { name: 'retryBtn' });
    expect(button.className).toContain('min-h-11');
  });
});

describe('REG-003 AC4: no token in the address and none stored', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it('REG-003 AC4: asks for a personal link, makes no request and does not redirect', () => {
    renderPlaceholder(<PlayerPlaceholder />);

    expect(screen.getByRole('heading', { name: 'needLinkTitle' })).toBeTruthy();
    expect(mockPlayerGet).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('PLT-012 AC5: the personal-link notices have the light/dark toggle (#1713)', () => {
  afterEach(() => {
    cleanup();
  });

  it.each([
    ['notValidTitle', TOKEN, notFound],
    ['unavailableTitle', TOKEN, () => Promise.reject(new RpcError(503, 'INTERNAL_ERROR'))],
    ['needLinkTitle', undefined, notFound],
  ])('PLT-012 AC5: %s', async (title, token, answer) => {
    localStorage.clear();
    applyStoredTheme();
    mockPlayerGet.mockImplementation(answer);
    renderPlaceholder(<PlayerPlaceholder searchToken={token} />);
    await screen.findByRole('heading', { name: title });
    const toggles = document.querySelectorAll('header .theme-button');
    expect(toggles).toHaveLength(1);
    fireEvent.click(toggles[0]!);
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  });
});
