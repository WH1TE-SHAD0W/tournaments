// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { WORDS_CS } from '../../../../../../packages/rules/src/nicknameWordList';
import { PlayerRegistration } from '../PlayerRegistration';
import { RegistrationConfirmation } from '../RegistrationConfirmation';
import { getHandedOverPublicName, handOverPublicName } from '@/lib/registration-handover';
import { RpcError } from '@/lib/rpc';

const mockPost = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/api', () => ({
  api: { api: {
    public: { tournament: { $get: async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }) } },
    register: { $post: (...args: unknown[]) => mockPost(...args), $get: async () => ({ json: async () => ({ open: true, fields: { phone: false, email: false } }) }) },
  } },
}));

const box = () => screen.getByLabelText('showNameLabel') as HTMLInputElement;
const nicknameInput = () => screen.queryByLabelText(/nickname\.label/) as HTMLInputElement | null;
const type = (value: string) => fireEvent.change(nicknameInput()!, { target: { value } });
const submit = () => fireEvent.submit(document.querySelector('form')!);
const sent = () => mockPost.mock.calls.map((c) => c[0].json);

let widgetShown = vi.fn();
async function fill(age = '24') {
  render(<PlayerRegistration />);
  // The robot check (and its token) comes after the settings have loaded.
  await waitFor(() => expect(widgetShown).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Jakub Kováč' } });
  fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: age } });
  fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: 'Muž' } });
}

describe('REG-008: the public name on the registration form', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    handOverPublicName(null, false);
    widgetShown = vi.fn();
    let issue: (token: string) => void = () => {};
    window.turnstile = {
      render: (_container, options) => {
        issue = options.callback;
        widgetShown();
        options.callback('test-turnstile-token');
        return 'widget-1';
      },
      reset: () => issue('test-turnstile-token-2'),
      remove: () => {},
    };
    mockPost.mockResolvedValue({ ok: true, json: async () => ({ player: { name: 'Kubo', status: 'active' }, personalToken: 'example-not-a-secret' }) });
  });
  afterEach(cleanup);

  it('REG-008 AC1: the box is ticked by default with no nickname box, and the form sends a shown name', async () => {
    await fill();
    expect(box().checked).toBe(true);
    expect(nicknameInput()).toBeNull();
    submit();
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(sent()[0]).toMatchObject({ name: 'Jakub Kováč', showName: true });
    expect(sent()[0].nickname).toBeUndefined();
  });

  it('REG-008 AC1: unticking shows a required nickname box; an empty one is refused before sending', async () => {
    await fill();
    fireEvent.click(box());
    submit();
    expect(await screen.findByText('errors.nicknameLength')).toBeTruthy();
    expect(nicknameInput()!.getAttribute('aria-invalid')).toBe('true');
    expect(mockPost).not.toHaveBeenCalled();
    type('Kubo');
    expect(screen.queryByText('errors.nicknameLength')).toBeNull();
    submit();
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(sent()[0]).toMatchObject({ name: 'Jakub Kováč', showName: false, nickname: 'Kubo' });
  });

  it('REG-008 AC1, AC14: ticking the box again hides the nickname box and sends no nickname', async () => {
    await fill();
    fireEvent.click(box());
    type('K');
    submit();
    expect(await screen.findByText('errors.nicknameLength')).toBeTruthy();
    fireEvent.click(box());
    expect(nicknameInput()).toBeNull();
    submit();
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(sent()[0].showName).toBe(true);
    expect(sent()[0].nickname).toBeUndefined();
  });

  it('REG-008 AC2, AC15: one character, 31 characters and an entry of the prohibited-word list are refused before sending', async () => {
    await fill();
    fireEvent.click(box());
    for (const [value, message] of [['K', 'errors.nicknameLength'], ['k'.repeat(31), 'errors.nicknameLength'], [WORDS_CS[0]!, 'errors.nicknameNotAllowed']] as const) {
      type(value);
      submit();
      expect(screen.getByText(message)).toBeTruthy();
    }
    expect(mockPost).not.toHaveBeenCalled();
  });

  it.each([
    [409, 'NICKNAME_TAKEN', 'errors.nicknameTaken'],
    [400, 'VALIDATION_ERROR', 'errors.nicknameNotAllowed'],
  ] as const)('REG-008 AC2: the server\'s %i %s shows at the nickname box, and the input stays for another try', async (status, code, message) => {
    mockPost.mockRejectedValueOnce(new RpcError(status, code, 'nickname'));
    await fill();
    fireEvent.click(box());
    type('Kubo');
    submit();
    const error = await screen.findByText(message);
    expect(nicknameInput()!.getAttribute('aria-describedby')).toBe(error.id);
    expect(nicknameInput()!.value).toBe('Kubo');
    type('Kubo 7');
    submit();
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2));
    expect(sent()[1]).toMatchObject({ showName: false, nickname: 'Kubo 7' });
  });

  it('REG-008 AC1: under 16 the choice is the same and the parent checkbox is still required', async () => {
    await fill('12');
    expect(box().checked).toBe(true);
    fireEvent.click(box());
    type('Kubo');
    submit();
    expect(screen.getByText('errors.parentConsentRequired')).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('PRV-002 AC1, REG-008 AC5: the data-use notice says what is public for the choice made', async () => {
    await fill();
    expect(screen.getByText('purposeName')).toBeTruthy();
    expect(screen.queryByText('purposeNickname')).toBeNull();
    fireEvent.click(box());
    expect(screen.queryByText('purposeName')).toBeNull();
    expect(screen.getByText('purposeNameHidden')).toBeTruthy();
    expect(screen.getByText('purposeNickname')).toBeTruthy();
  });

  it('REG-008 AC1: the confirmation page shows the public name the server answered, and nothing once it is unknown', async () => {
    await fill();
    fireEvent.click(box());
    type('  Kubo ');
    submit();
    await waitFor(() => expect(getHandedOverPublicName()).toEqual({ name: 'Kubo', isNickname: true }));
    cleanup();
    const view = render(<RegistrationConfirmation player={{ name: 'Hráč', publicName: getHandedOverPublicName() }} />);
    expect(screen.getByText('Kubo')).toBeTruthy();
    expect(screen.getByText('publicName_nickname')).toBeTruthy();
    view.rerender(<RegistrationConfirmation player={{ name: 'Hráč', publicName: { name: 'Jakub Kováč', isNickname: false } }} />);
    expect(screen.getByText('publicName_shown')).toBeTruthy();
    view.rerender(<RegistrationConfirmation player={{ name: 'Hráč', publicName: null }} />);
    expect(screen.queryByText('publicNameLabel')).toBeNull();
  });
});
