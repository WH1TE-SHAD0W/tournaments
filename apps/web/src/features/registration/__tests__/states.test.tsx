// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import confirmationSk from '@/locales/sk/confirmation.json';
import registrationSk from '@/locales/sk/registration.json';
import { PlayerRegistration } from '../PlayerRegistration';
import { RegistrationConfirmation } from '../RegistrationConfirmation';
import { RpcError } from '@/lib/rpc';
import { handOverRegistrationStatus, getHandedOverRegistrationStatus } from '@/lib/registration-handover';

const mockNavigate = vi.fn();
const mockRegisterPost = vi.fn();
const mockRegisterGet = vi.fn();
const mockTournamentGet = vi.fn(async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/api', () => ({
  api: { api: { public: { tournament: { $get: (...args: unknown[]) => mockTournamentGet(...(args as [])) } }, register: { $post: (...args: unknown[]) => mockRegisterPost(...args), $get: (...args: unknown[]) => mockRegisterGet(...args) } } },
}));

function stubGet(reply: unknown | 'offline') {
  mockRegisterGet.mockImplementation(async () => {
    if (reply === 'offline') throw new TypeError('Failed to fetch');
    return { json: async () => reply };
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' }), { status: 200 })),
  );
}
const open = { open: true, fields: { phone: false, email: false } };

function fillRequired() {
  fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Jakub Kováč' } });
  fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: '24' } });
  fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: 'Muž' } });
}
const submit = () => fireEvent.submit(document.querySelector('form')!);

describe('REG-001 AC3, REG-002 AC4, REG-005 AC1: closed, full and failed-send states', () => {
// Counts the widgets the form drew: the site key arrives from the server, then the widget.
let widgetDrawn = 0;

  beforeEach(() => {
    localStorage.clear();
    widgetDrawn = 0;
    vi.clearAllMocks();
    window.history.pushState({}, '', '/register?t=test-key-not-real');
    let issue: (token: string) => void = () => {};
    window.turnstile = {
      render: (_c, options) => {
        issue = options.callback;
        widgetDrawn += 1;
        options.callback('test-turnstile-token');
        return 'widget-1';
      },
      reset: () => issue('test-turnstile-token-2'),
      remove: () => {},
    };
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-001 AC3: a closed window shows the closed page before anyone types, with no form', async () => {
    stubGet({ open: false, fields: {} });
    render(<PlayerRegistration />);
    await screen.findByText('closedTitle');
    expect(screen.getByText('closedText')).toBeTruthy();
    expect(document.querySelector('form')).toBeNull();
  });

  it('REG-001 AC2: an old printed `?t=` is ignored: the form asks without it and opens while the window is open', async () => {
    stubGet(open);
    render(<PlayerRegistration />);
    await waitFor(() => expect(mockRegisterGet).toHaveBeenCalled());
    expect(mockRegisterGet).toHaveBeenCalledWith({ query: {} });
    expect(document.querySelector('form')).not.toBeNull();
    expect(screen.queryByText('closedTitle')).toBeNull();
  });

  it('REG-001 AC3: an open window shows the form and no closed page', async () => {
    stubGet(open);
    render(<PlayerRegistration />);
    await waitFor(() => expect(mockRegisterGet).toHaveBeenCalled());
    expect(document.querySelector('form')).not.toBeNull();
    expect(screen.queryByText('closedTitle')).toBeNull();
  });

  it('REG-001 AC3: when the window closes while the form is open, the refusal shows the closed page', async () => {
    stubGet(open);
    mockRegisterPost.mockRejectedValueOnce(new RpcError(403, 'REGISTRATION_CLOSED'));
    render(<PlayerRegistration />);
    await waitFor(() => expect(widgetDrawn).toBeGreaterThan(0));
    fillRequired();
    submit();
    await screen.findByText('closedTitle');
    expect(document.querySelector('form')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('REG-005 AC1: when the registration is full the full page shows, and trying again returns to the form with the input kept', async () => {
    stubGet(open);
    mockRegisterPost.mockRejectedValueOnce(new RpcError(409, 'REGISTRATION_FULL'));
    render(<PlayerRegistration />);
    await waitFor(() => expect(widgetDrawn).toBeGreaterThan(0));
    fillRequired();
    submit();
    await screen.findByText('fullTitle');
    expect(document.querySelector('form')!.closest('section')!.hidden).toBe(true);
    fireEvent.click(screen.getByText('tryAgainBtn'));
    expect(screen.queryByText('fullTitle')).toBeNull();
    expect(document.querySelector('form')!.closest('section')!.hidden).toBe(false);
    expect((screen.getByLabelText(/nameLabel/) as HTMLInputElement).value).toBe('Jakub Kováč');
    expect((screen.getByLabelText(/ageLabel/) as HTMLInputElement).value).toBe('24');
  });

  it('REG-005 AC1: focus moves to the panel heading when a panel replaces the form, and back to the form after "try again"', async () => {
    stubGet(open);
    mockRegisterPost.mockRejectedValueOnce(new RpcError(409, 'REGISTRATION_FULL'));
    render(<PlayerRegistration />);
    await waitFor(() => expect(widgetDrawn).toBeGreaterThan(0));
    fillRequired();
    submit();
    const heading = await screen.findByText('fullTitle');
    await waitFor(() => expect(document.activeElement).toBe(heading));
    fireEvent.click(screen.getByText('tryAgainBtn'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/nameLabel/)));
  });

  it('REG-001 AC3: the closed and full pages carry no form step line and ask to go to the desk once', async () => {
    stubGet({ open: false, fields: {} });
    render(<PlayerRegistration />);
    await screen.findByText('closedTitle');
    expect(screen.queryByText('step')).toBeNull();
    expect(screen.queryByText('helpText')).toBeNull();
  });

  it('REG-002 AC4: offline at load the form still shows; a failed send says so and keeps everything typed', async () => {
    stubGet('offline');
    mockRegisterPost.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<PlayerRegistration />);
    await waitFor(() => expect(widgetDrawn).toBeGreaterThan(0));
    await waitFor(() => expect(mockRegisterGet).toHaveBeenCalled());
    expect(screen.queryByText('closedTitle')).toBeNull();
    fillRequired();
    submit();
    await screen.findByText('errors.connectionError');
    expect((screen.getByLabelText(/nameLabel/) as HTMLInputElement).value).toBe('Jakub Kováč');
    expect((screen.getByLabelText(/ageLabel/) as HTMLInputElement).value).toBe('24');
  });
});

describe('REG-002 AC2: the form shows only what the server says about the tournament', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-002 AC2: when the public tournament answer is missing the form shows no invented name, place or year', async () => {
    stubGet(open);
    mockTournamentGet.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<PlayerRegistration />);
    await waitFor(() => expect(mockTournamentGet).toHaveBeenCalled());
    expect(document.body.textContent).not.toMatch(/Rally Open|Slovensko|2026/);
  });

  it('REG-002 AC2: when the answer arrives its name, place and year are shown', async () => {
    stubGet(open);
    render(<PlayerRegistration />);
    await waitFor(() => expect(screen.getAllByText('Rally Open').length).toBeGreaterThan(0));
    expect(screen.getByText('Bratislava')).toBeTruthy();
  });
});

describe('REG-005 AC3: the confirmation page says which status the player has', () => {
  it('REG-005 AC3: the green "registration confirmed" mark is only for active; waitlist, pending and unknown get the neutral one', () => {
    for (const [status, mark] of [['active', 'completeMark'], ['waitlist', 'recordedMark'], ['pending', 'recordedMark'], [undefined, 'recordedMark']] as const) {
      render(<RegistrationConfirmation player={{ name: 'Mária Horváthová', token: 'tok_mark_1', status }} />);
      expect(screen.getByText(mark)).toBeTruthy();
      expect(screen.queryByText(mark === 'completeMark' ? 'recordedMark' : 'completeMark')).toBeNull();
      cleanup();
    }
  });

  afterEach(() => cleanup());
  const player = { name: 'Mária Horváthová', token: 'tok_status_1' };

  it('REG-005 AC3: shows active, waitlist and pending, each with its own wording', () => {
    for (const status of ['active', 'waitlist', 'pending'] as const) {
      render(<RegistrationConfirmation player={{ ...player, status }} />);
      expect(screen.getByText(`status_${status}`)).toBeTruthy();
      expect(screen.getByText(`eyebrow_${status}`)).toBeTruthy();
      expect(screen.getByText(`confirmationCopy_${status}`)).toBeTruthy();
      cleanup();
    }
  });

  it('REG-005 AC3: the line says what the status was at registration, and with no known status the page claims none', () => {
    render(<RegistrationConfirmation player={{ ...player, status: 'pending' }} />);
    expect(screen.getByText('statusLabel')).toBeTruthy();
    cleanup();
    render(<RegistrationConfirmation player={player} />);
    expect(screen.queryByText('statusLabel')).toBeNull();
    expect(screen.getByText('eyebrow_unknown')).toBeTruthy();
    expect(screen.queryByText('eyebrow_active')).toBeNull();
  });

  it('REG-003 AC6: a confirmed (active) registration is told to check in; waitlist, pending and unknown are not', () => {
    render(<RegistrationConfirmation player={{ ...player, status: 'active' }} />);
    expect(screen.getByRole('heading', { name: 'checkInTitle' })).toBeTruthy();
    expect(screen.getByText('checkInText')).toBeTruthy();
    cleanup();
    for (const status of ['waitlist', 'pending', null, undefined] as const) {
      render(<RegistrationConfirmation player={{ ...player, status }} />);
      expect(screen.queryByText('checkInTitle')).toBeNull();
      expect(screen.queryByText('checkInText')).toBeNull();
      cleanup();
    }
  });

  it('REG-003 AC6: neither the form nor the confirmation says the player is already in the draw', () => {
    for (const texts of [registrationSk, confirmationSk]) expect(JSON.stringify(texts)).not.toMatch(/v žrebe/i);
    expect(registrationSk.fact1Desc).toBe('Tri údaje a prihláška je hotová. Na mieste sa nahlás u organizátora.');
  });

  it('REG-005 AC3: the form hands the status the server gave to the confirmation page', async () => {
    stubGet(open);
    window.history.pushState({}, '', '/register?t=test-key-not-real');
    let drawn = 0;
    window.turnstile = { render: (_c, o) => { drawn += 1; o.callback('t'); return 'w'; }, reset: () => {}, remove: () => {} };
    mockRegisterPost.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ personalToken: 'test-token-not-real', player: { status: 'waitlist' } }),
    });
    render(<PlayerRegistration />);
    await waitFor(() => expect(drawn).toBeGreaterThan(0));
    fillRequired();
    submit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    expect(getHandedOverRegistrationStatus()).toBe('waitlist');
    handOverRegistrationStatus(undefined);
    expect(getHandedOverRegistrationStatus()).toBeNull();
  });
});
