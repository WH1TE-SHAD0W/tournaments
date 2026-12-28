// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { PlayerRegistration } from '../PlayerRegistration';
import registrationSk from '@/locales/sk/registration.json';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const stableT = (key: string) => key;
const translation = { t: stableT };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

const mockRegisterGet = vi.fn();
const tournamentAnswer: { registerCheck?: boolean } = {};
vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: { tournament: { $get: async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [], ...tournamentAnswer }) }) } },
      register: { $post: vi.fn(), $get: (...args: unknown[]) => mockRegisterGet(...args) },
    },
  },
}));

function stubServer(fields: { phone: boolean; email: boolean }) {
  mockRegisterGet.mockImplementation(async () => ({ json: async () => ({ open: true, fields }) }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' }), { status: 200 })),
  );
}

async function renderWith(fields: { phone: boolean; email: boolean }) {
  stubServer(fields);
  const view = render(<PlayerRegistration />);
  if (fields.phone) await screen.findByLabelText(/phoneLabel/);
  else if (fields.email) await screen.findByLabelText(/emailLabel/);
  else await waitFor(() => expect(mockRegisterGet).toHaveBeenCalled());
  return view;
}

describe('REG-002 AC2 and PRV-002 AC1: the data-use notice on the registration form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete tournamentAnswer.registerCheck;
    window.history.pushState({}, '', '/register?t=test-key-not-real');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-002 AC2: the notice states the purpose of name, age and sex, that names and results are kept, and how to ask for deletion', async () => {
    await renderWith({ phone: false, email: false });
    expect(screen.getByText('dataUseTitle')).toBeTruthy();
    expect(screen.getByText('purposeName')).toBeTruthy();
    expect(screen.getByText('purposeAge')).toBeTruthy();
    expect(screen.getByText('purposeSex')).toBeTruthy();
    expect(screen.getByText('retentionNote')).toBeTruthy();
    expect(screen.getByText('deletionPrefix')).toBeTruthy();
  });

  it('REG-002 AC2: the notice sits in the form, after the submit button', async () => {
    await renderWith({ phone: false, email: false });
    const submit = document.querySelector('button[type="submit"]')!;
    const notice = document.querySelector('.registration-data-notice')!;
    expect(notice).toBeTruthy();
    expect(submit.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('REG-002 AC2: the phone and email purpose lines are absent while those fields are off', async () => {
    await renderWith({ phone: false, email: false });
    expect(screen.queryByText('purposePhone')).toBeNull();
    expect(screen.queryByText('purposeEmail')).toBeNull();
  });

  it('REG-002 AC2: only the purpose line of an enabled optional field appears', async () => {
    await renderWith({ phone: true, email: false });
    expect(screen.getByText('purposePhone')).toBeTruthy();
    expect(screen.queryByText('purposeEmail')).toBeNull();
  });

  it('DET-009 AC1, PRV-002 AC2: the notice says the name is looked up in the SSTZ register while the check is on', async () => {
    tournamentAnswer.registerCheck = true;
    await renderWith({ phone: false, email: false });
    expect(screen.getByText('purposeRegister').closest('.registration-data-notice')).toBeTruthy();
    expect(registrationSk.purposeRegister).toContain('registri hráčov');
    expect(registrationSk.purposeRegister).toContain('SSTZ');
  });

  it('PRV-002 AC2: the sentence is shown while the server has not said whether the check is on', async () => {
    await renderWith({ phone: false, email: false });
    expect(screen.getByText('purposeRegister')).toBeTruthy();
  });

  it('DET-009 AC1, PRV-002 AC2: the sentence is gone while the organiser has the check off', async () => {
    tournamentAnswer.registerCheck = false;
    await renderWith({ phone: false, email: false });
    await waitFor(() => expect(screen.queryByText('purposeRegister')).toBeNull());
  });

  it('PRV-002 AC1: the deletion contact is a plain external link to skstvo.sk that opens in a new tab safely', async () => {
    await renderWith({ phone: false, email: false });
    const link = screen.getByText('deletionLink').closest('a') as HTMLAnchorElement;
    expect(link).toBeTruthy();
    expect(link.getAttribute('href')).toBe('https://www.skstvo.sk');
    expect(link.getAttribute('target')).toBe('_blank');
    const rel = (link.getAttribute('rel') ?? '').split(/\s+/);
    expect(rel).toContain('noopener');
    expect(rel).toContain('noreferrer');
  });

  it('PRV-002 AC1: the deletion link is at least 44 px tall to tap on a phone', async () => {
    await renderWith({ phone: false, email: false });
    const link = screen.getByText('deletionLink').closest('a') as HTMLAnchorElement;
    expect(link.className).toContain('min-h-11');
  });
});

describe('REG-002 AC2 and PRV-002 AC1: the retention sentence in the Slovak locale', () => {
  const retention = registrationSk.retentionNote.toLowerCase();

  it('REG-002 AC2: the retention sentence says the name and results are kept until deletion', () => {
    expect(retention).toContain('meno');
    expect(retention).toContain('výsledk');
    expect(retention).toContain('histórii turnajov');
  });

  it('PRV-002 AC1: the retention sentence names the age, sex, phone and e-mail as removed after the event', () => {
    expect(retention).toContain('vek');
    expect(retention).toContain('pohlavie');
    expect(retention).toContain('telefón');
    expect(retention).toContain('e-mail');
    expect(retention).toContain('odstránia');
    expect(retention).toContain('po skončení turnaja');
  });
});
