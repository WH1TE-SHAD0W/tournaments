// @vitest-environment jsdom
// REG-002 AC3: the Turnstile widget follows the form: removed when the form is left (#1529), drawn when the script
// arrives after the form was left and reopened (#1530), and a script that does not arrive is said and can be asked
// for again (#1531). Cloudflare's script is a stand-in here.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlayerRegistration } from '../PlayerRegistration';
import { RpcError } from '@/lib/rpc';

const mockRegisterPost = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: { tournament: { $get: async () => ({ json: async () => ({}) }) } },
      register: {
        $post: (...args: unknown[]) => mockRegisterPost(...args),
        $get: async () => ({ json: async () => ({ open: true, fields: {} }) }),
      },
    },
  },
}));

const SCRIPT_ID = 'cloudflare-turnstile-script';
const script = () => document.getElementById(SCRIPT_ID);

// Stand-in for Cloudflare's object: it records what was drawn and removed, and gives each widget its own token.
function fakeTurnstile() {
  const drawn: HTMLElement[] = [];
  const removed: { id: string; onPage: boolean }[] = [];
  const api = {
    render: vi.fn((container: string | HTMLElement, options: { callback: (token: string) => void }) => {
      drawn.push(container as HTMLElement);
      options.callback(`token-${drawn.length}`);
      return `widget-${drawn.length}`;
    }),
    reset: vi.fn(),
    remove: vi.fn((id: string) => {
      removed.push({ id, onPage: drawn[Number(id.split('-')[1]) - 1].isConnected });
    }),
  };
  return { api, drawn, removed };
}

function loadScript(api: Window['turnstile']) {
  window.turnstile = api;
  script()!.dispatchEvent(new Event('load'));
}

function fillAndSend() {
  fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Jakub Kováč' } });
  fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: '24' } });
  fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: 'Muž' } });
  fireEvent.submit(document.querySelector('form')!);
}

const submitButton = () => screen.getByRole('button', { name: /submitBtn/ }) as HTMLButtonElement;
// The button is enabled once the site key has arrived, and with it the widget's container is in use.
const siteKeyArrived = () => waitFor(() => expect(submitButton().disabled).toBe(false));

beforeEach(() => {
  vi.clearAllMocks();
  delete window.turnstile;
  script()?.remove();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('REG-002 AC3: the widget is removed with the form (#1529)', () => {
  it('REG-002 AC3: #1529 leaving the form removes its widget while the element is still on the page', async () => {
    const turnstile = fakeTurnstile();
    window.turnstile = turnstile.api;
    const { unmount } = render(<PlayerRegistration />);
    await waitFor(() => expect(turnstile.drawn).toHaveLength(1));
    unmount();
    expect(turnstile.removed).toEqual([{ id: 'widget-1', onPage: true }]);
  });

  it('REG-002 AC3: #1529 the closed page replacing the form removes the widget', async () => {
    const turnstile = fakeTurnstile();
    window.turnstile = turnstile.api;
    mockRegisterPost.mockRejectedValue(new RpcError(403, 'REGISTRATION_CLOSED'));
    render(<PlayerRegistration />);
    await waitFor(() => expect(turnstile.drawn).toHaveLength(1));
    fillAndSend();
    await screen.findByText('closedTitle');
    expect(turnstile.removed).toEqual([{ id: 'widget-1', onPage: true }]);
  });

  it('REG-002 AC3: #1529 coming back draws exactly one new widget, and its token is the one sent', async () => {
    const turnstile = fakeTurnstile();
    window.turnstile = turnstile.api;
    mockRegisterPost.mockResolvedValue({ json: async () => ({}) });
    const first = render(<PlayerRegistration />);
    await waitFor(() => expect(turnstile.drawn).toHaveLength(1));
    first.unmount();
    render(<PlayerRegistration />);
    await waitFor(() => expect(turnstile.drawn).toHaveLength(2));
    fillAndSend();
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalledTimes(1));
    expect(mockRegisterPost.mock.calls[0][0].json.cfTurnstileToken).toBe('token-2');
    expect(turnstile.drawn).toHaveLength(2);
    expect(turnstile.removed.map((w) => w.id)).toEqual(['widget-1']);
  });
});

describe('REG-002 AC3: the form is reopened while the script loads (#1530)', () => {
  it('REG-002 AC3: #1530 a form opened while the script is loading gets the widget and the token once it loads', async () => {
    const turnstile = fakeTurnstile();
    mockRegisterPost.mockResolvedValue({ json: async () => ({}) });
    const first = render(<PlayerRegistration />);
    await siteKeyArrived();
    first.unmount();
    render(<PlayerRegistration />);
    await siteKeyArrived();
    loadScript(turnstile.api);
    expect(turnstile.drawn).toHaveLength(1);
    expect(turnstile.drawn[0]).toBe(document.getElementById('turnstile-container'));
    fillAndSend();
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalledTimes(1));
    expect(mockRegisterPost.mock.calls[0][0].json.cfTurnstileToken).toBe('token-1');
  });

  it('REG-002 AC3: #1530 a form that has been left draws no widget when the script loads', async () => {
    const turnstile = fakeTurnstile();
    const { unmount } = render(<PlayerRegistration />);
    await siteKeyArrived();
    unmount();
    loadScript(turnstile.api);
    expect(turnstile.api.render).not.toHaveBeenCalled();
  });

  it('REG-002 AC3: #1530 the script tag is added only once', async () => {
    const first = render(<PlayerRegistration />);
    await siteKeyArrived();
    first.unmount();
    render(<PlayerRegistration />);
    await siteKeyArrived();
    expect(document.querySelectorAll(`#${SCRIPT_ID}`)).toHaveLength(1);
  });
});

describe('REG-002 AC3: the Turnstile script does not arrive (#1531)', () => {
  const failScript = (type: 'error' | 'load' = 'error') => act(() => void script()!.dispatchEvent(new Event(type)));
  const retry = () => fireEvent.click(screen.getByRole('button', { name: 'tryAgainBtn' }));

  it('REG-002 AC3: #1531 a failed load is said, with a button to try again, and nothing can be sent', async () => {
    render(<PlayerRegistration />);
    await siteKeyArrived();
    fillAndSend();
    expect(screen.getByText('errors.turnstileRequired')).toBeTruthy();
    failScript();
    expect(screen.getByRole('alert').textContent).toContain('notReadyText');
    expect(screen.queryByText('errors.turnstileRequired')).toBeNull();
    expect(submitButton().disabled).toBe(true);
    expect(script()).toBeNull();
    expect(mockRegisterPost).not.toHaveBeenCalled();
  });

  it('REG-002 AC3: #1531 trying again loads the script afresh and keeps what was typed', async () => {
    const turnstile = fakeTurnstile();
    mockRegisterPost.mockResolvedValue({ json: async () => ({}) });
    render(<PlayerRegistration />);
    await siteKeyArrived();
    fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Zuzana Horváthová' } });
    const failed = script();
    failScript();
    retry();
    expect(script()).not.toBeNull();
    expect(script()).not.toBe(failed);
    expect(screen.queryByText('notReadyText')).toBeNull();
    expect((screen.getByLabelText(/nameLabel/) as HTMLInputElement).value).toBe('Zuzana Horváthová');
    act(() => loadScript(turnstile.api));
    expect(turnstile.drawn).toHaveLength(1);
    fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: '31' } });
    fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: 'Žena' } });
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalledTimes(1));
    expect(mockRegisterPost.mock.calls[0][0].json).toMatchObject({ name: 'Zuzana Horváthová', cfTurnstileToken: 'token-1' });
  });

  it('REG-002 AC3: #1531 a script that fails after the form was left is loaded again on return', async () => {
    const first = render(<PlayerRegistration />);
    await siteKeyArrived();
    first.unmount();
    failScript();
    expect(script()).toBeNull();
    render(<PlayerRegistration />);
    await siteKeyArrived();
    expect(script()).not.toBeNull();
    expect(screen.queryByText('notReadyText')).toBeNull();
  });

  it('REG-002 AC3: #1531 a script that loads without Turnstile (a content blocker) counts as failed', async () => {
    render(<PlayerRegistration />);
    await siteKeyArrived();
    failScript('load');
    expect(screen.getByText('notReadyText')).toBeTruthy();
    expect(script()).toBeNull();
  });
});
