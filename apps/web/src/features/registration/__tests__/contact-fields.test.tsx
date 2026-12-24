// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlayerRegistration } from '../PlayerRegistration';
import { RpcError } from '@/lib/rpc';

const mockNavigate = vi.fn();
const mockRegisterPost = vi.fn();
const mockRegisterGet = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const stableT = (key: string) => key;
const translation = { t: stableT };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/api', () => ({
  api: { api: { public: { tournament: { $get: async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }) } }, register: { $post: (...args: unknown[]) => mockRegisterPost(...args), $get: (...args: unknown[]) => mockRegisterGet(...args) } } },
}));

// Synthetic contact details only (docs/05-slovak.md names, example.test addresses).
const PHONE = '+421 900 123 456';
const EMAIL = 'jakub.kovac@example.test';

function stubServer(fields: unknown) {
  mockRegisterGet.mockImplementation(async () => ({ json: async () => ({ open: true, fields }) }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' }), { status: 200 })),
  );
}

async function renderForm(fields: unknown) {
  stubServer(fields);
  const view = render(<PlayerRegistration />);
  // The fields arrive after the form's first paint.
  const on = fields as { phone?: unknown; email?: unknown };
  if (on.phone === true) await screen.findByLabelText(/phoneLabel/);
  else if (on.email === true) await screen.findByLabelText(/emailLabel/);
  else await waitFor(() => expect(mockRegisterGet).toHaveBeenCalled());
  return view;
}

function fillRequired() {
  fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Jakub Kováč' } });
  fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: '24' } });
  fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: 'Muž' } });
}
const submit = () => fireEvent.submit(document.querySelector('form')!);

describe('REG-002 AC1: optional phone and email fields', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    window.history.pushState({}, '', '/register?t=test-key-not-real');
    let issue: (token: string) => void = () => {};
    window.turnstile = {
      render: (_container, options) => {
        issue = options.callback;
        options.callback('test-turnstile-token');
        return 'widget-1';
      },
      // A real widget hands out a fresh token on reset (a refused attempt used the first one up).
      reset: () => issue('test-turnstile-token-2'),
      remove: () => {},
    };
    mockRegisterPost.mockResolvedValue({ ok: true, json: async () => ({ personalToken: 'test-token-not-real' }) });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-002 AC1: with both fields off the form shows neither and sends neither', async () => {
    await renderForm({ phone: false, email: false });
    expect(screen.queryByLabelText(/phoneLabel/)).toBeNull();
    expect(screen.queryByLabelText(/emailLabel/)).toBeNull();
    expect(screen.queryByText('purposePhone')).toBeNull();
    expect(screen.queryByText('purposeEmail')).toBeNull();
    fillRequired();
    submit();
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalled());
    const body = mockRegisterPost.mock.calls[0][0].json;
    expect(body).not.toHaveProperty('phone', expect.anything());
    expect(body).not.toHaveProperty('email', expect.anything());
  });

  it('REG-002 AC1: an unreadable or unexpected answer keeps both fields off', async () => {
    await renderForm({ phone: 'yes', email: 1 });
    expect(screen.queryByLabelText(/phoneLabel/)).toBeNull();
    expect(screen.queryByLabelText(/emailLabel/)).toBeNull();
  });

  it('REG-002 AC1: only the enabled field appears, marked optional, with the right keyboard and autocomplete', async () => {
    await renderForm({ phone: true, email: false });
    const phone = screen.getByLabelText(/phoneLabel/) as HTMLInputElement;
    expect(phone.type).toBe('tel');
    expect(phone.getAttribute('inputmode')).toBe('tel');
    expect(phone.getAttribute('autocomplete')).toBe('tel');
    expect(phone.required).toBe(false);
    expect(screen.getByText('optionalBadge')).toBeTruthy();
    expect(screen.queryByLabelText(/emailLabel/)).toBeNull();
    cleanup();

    await renderForm({ phone: false, email: true });
    const email = screen.getByLabelText(/emailLabel/) as HTMLInputElement;
    expect(email.type).toBe('email');
    expect(email.getAttribute('inputmode')).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(screen.queryByLabelText(/phoneLabel/)).toBeNull();
  });

  it('REG-002 AC2: with a contact field on, the purpose text says who sees it and that it is removed', async () => {
    await renderForm({ phone: true, email: true });
    expect(screen.getByText('purposePhone')).toBeTruthy();
    expect(screen.getByText('purposeEmail')).toBeTruthy();
  });

  it('REG-002 AC1: blank fields are optional and are sent as absent; filled ones are sent trimmed', async () => {
    await renderForm({ phone: true, email: true });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: '   ' } });
    submit();
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalledTimes(1));
    let body = mockRegisterPost.mock.calls[0][0].json;
    expect(body.phone).toBeUndefined();
    expect(body.email).toBeUndefined();

    cleanup();
    await renderForm({ phone: true, email: true });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: ` ${PHONE} ` } });
    fireEvent.change(screen.getByLabelText(/emailLabel/), { target: { value: EMAIL } });
    submit();
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalledTimes(2));
    body = mockRegisterPost.mock.calls[1][0].json;
    expect(body.phone).toBe(PHONE);
    expect(body.email).toBe(EMAIL);
  });

  it('REG-002 AC1: an invalid phone or email is refused next to its field and what was typed stays', async () => {
    await renderForm({ phone: true, email: true });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: 'abc' } });
    fireEvent.change(screen.getByLabelText(/emailLabel/), { target: { value: 'nie-je-email' } });
    submit();
    const phoneError = await screen.findByText('errors.phoneInvalid');
    const emailError = screen.getByText('errors.emailInvalid');
    expect(screen.getByLabelText(/phoneLabel/).getAttribute('aria-describedby')).toBe(phoneError.id);
    expect(screen.getByLabelText(/emailLabel/).getAttribute('aria-describedby')).toBe(emailError.id);
    expect((screen.getByLabelText(/phoneLabel/) as HTMLInputElement).value).toBe('abc');
    expect((screen.getByLabelText(/emailLabel/) as HTMLInputElement).value).toBe('nie-je-email');
    expect((screen.getByLabelText(/nameLabel/) as HTMLInputElement).value).toBe('Jakub Kováč');
    expect(mockRegisterPost).not.toHaveBeenCalled();

    // Typing in a field clears only its own error.
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: PHONE } });
    expect(screen.queryByText('errors.phoneInvalid')).toBeNull();
    expect(screen.getByText('errors.emailInvalid')).toBeTruthy();
  });

  it('REG-002 AC1: an email over 254 characters is refused before sending', async () => {
    await renderForm({ phone: false, email: true });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/emailLabel/), { target: { value: `${'a'.repeat(250)}@example.test` } });
    submit();
    await screen.findByText('errors.emailInvalid');
    expect(mockRegisterPost).not.toHaveBeenCalled();
  });

  it('REG-002 AC1: a field the server names is shown next to that field and the input stays', async () => {
    mockRegisterPost.mockRejectedValueOnce(new RpcError(400, 'VALIDATION_ERROR', 'email'));
    await renderForm({ phone: true, email: true });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: PHONE } });
    fireEvent.change(screen.getByLabelText(/emailLabel/), { target: { value: EMAIL } });
    submit();
    const error = await screen.findByText('errors.invalidEmail');
    expect(screen.getByLabelText(/emailLabel/).getAttribute('aria-describedby')).toBe(error.id);
    expect((screen.getByLabelText(/emailLabel/) as HTMLInputElement).value).toBe(EMAIL);
    expect((screen.getByLabelText(/phoneLabel/) as HTMLInputElement).value).toBe(PHONE);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('REG-002 AC1: if the admin turned a field off meanwhile, the server refusal reloads the fields and asks to try again', async () => {
    mockRegisterPost.mockRejectedValueOnce(new RpcError(400, 'VALIDATION_ERROR', 'phone'));
    await renderForm({ phone: true, email: false });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: PHONE } });
    // The server now answers "off" and the form follows.
    stubServer({ phone: false, email: false });
    submit();
    // The error cannot sit next to a field that is gone: it is shown for the form.
    await waitFor(() => expect(screen.queryByLabelText(/phoneLabel/)).toBeNull());
    expect(screen.getByText('errors.contactFieldOff')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Jakub Kováč' } });
    submit();
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalledTimes(2));
    expect(mockRegisterPost.mock.calls[1][0].json.phone).toBeUndefined();
  });

  it('REG-002 AC1: if there is no answer when the fields are asked again after a refusal, the fields stay and what was typed is sent on the next try', async () => {
    mockRegisterPost.mockRejectedValueOnce(new RpcError(400, 'VALIDATION_ERROR', 'email'));
    await renderForm({ phone: true, email: true });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: PHONE } });
    fireEvent.change(screen.getByLabelText(/emailLabel/), { target: { value: EMAIL } });
    mockRegisterGet.mockRejectedValue(new TypeError('Failed to fetch'));
    submit();
    await screen.findByText('errors.invalidEmail');
    await waitFor(() => expect(mockRegisterGet).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText(/phoneLabel/)).toBeTruthy();
    expect(screen.getByLabelText(/emailLabel/)).toBeTruthy();
    // The new error is announced to a screen reader.
    expect(screen.getByText('errors.invalidEmail').getAttribute('role')).toBe('alert');
    submit();
    await waitFor(() => expect(mockRegisterPost).toHaveBeenCalledTimes(2));
    const body = mockRegisterPost.mock.calls[1][0].json;
    expect(body.phone).toBe(PHONE);
    expect(body.email).toBe(EMAIL);
  });

  it('REG-002 AC1: contact details are never written to the browser storage', async () => {
    await renderForm({ phone: true, email: true });
    fillRequired();
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: PHONE } });
    fireEvent.change(screen.getByLabelText(/emailLabel/), { target: { value: EMAIL } });
    submit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    const stored = JSON.stringify([...Object.entries(localStorage), ...Object.entries(sessionStorage)]);
    expect(stored).not.toContain('421');
    expect(stored).not.toContain('example.test');
  });
});
