// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { PlayerRegistration } from '../PlayerRegistration';
import { RegistrationConfirmation } from '../RegistrationConfirmation';

// PLT-010 item 3 (#1021): every tappable element of the registration form and the confirmation is at least 44x44 CSS
// px. jsdom does no layout, so these check the classes that give the size; e2e/tap-targets.spec.ts measures it in WebKit.

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to, className, 'aria-label': ariaLabel }: { children: React.ReactNode; to: string; className?: string; 'aria-label'?: string }) => (
    <a href={to} className={className} aria-label={ariaLabel}>{children}</a>
  ),
}));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

const mockRegisterGet = vi.fn();
vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: { tournament: { $get: async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }) } },
      register: { $post: vi.fn(), $get: (...args: unknown[]) => mockRegisterGet(...args) },
    },
  },
}));

function classesOf(el: Element | null): string[] {
  expect(el).not.toBeNull();
  return (el!.getAttribute('class') ?? '').split(/\s+/);
}

/** A 44 px high target whose negative vertical margin keeps the header's layout as the prototype draws it. */
function expectTallTarget(el: Element | null) {
  const classes = classesOf(el);
  expect(classes).toContain('min-h-11');
  expect(classes.some((c) => /^-my-\d/.test(c))).toBe(true);
}

describe('PLT-010 AC3: tap targets on the registration form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.pushState({}, '', '/register?t=test-key-not-real');
    mockRegisterGet.mockImplementation(async () => ({ json: async () => ({ open: true, valid: true, fields: { phone: true, email: true } }) }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' }), { status: 200 })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('PLT-010 AC3: the brand link and the back link in the header are 44 px high', async () => {
    const { container } = render(<PlayerRegistration />);
    await waitFor(() => expect(mockRegisterGet).toHaveBeenCalled());
    expectTallTarget(container.querySelector('header a.brand'));
    expectTallTarget(container.querySelector('header a.register-back-link'));
  });

  it('PLT-010 AC3: the name, age, sex, phone and email fields are at least 44 px high', async () => {
    render(<PlayerRegistration />);
    await screen.findByLabelText(/phoneLabel/);
    for (const id of ['player-name', 'player-age', 'player-sex', 'player-phone', 'player-email']) {
      expect(classesOf(document.getElementById(id)), id).toContain('min-h-11');
    }
  });
});

describe('PLT-010 AC3: tap targets on the registration confirmation', () => {
  afterEach(() => cleanup());

  it('PLT-010 AC3: the brand link and the back link in the header are 44 px high', () => {
    const { container } = render(<RegistrationConfirmation player={{ name: 'Jakub Kováč', token: 'tok_new_player' }} />);
    expectTallTarget(container.querySelector('header a.brand'));
    expectTallTarget(container.querySelector('header a.register-back-link'));
  });

  it('PLT-010 AC3: the copy-link button is a 44x44 target around the 32 px chip, without growing the link row', () => {
    render(<RegistrationConfirmation player={{ name: 'Jakub Kováč', token: 'tok_new_player' }} />);
    const button = screen.getByRole('button', { name: 'copyAria' });
    const classes = classesOf(button);
    expect(classes).toContain('size-11');
    expect(classes).toContain('-m-1.5');
    expect(classesOf(button.firstElementChild)).toEqual(expect.arrayContaining(['p-2', 'rounded-md', 'bg-muted']));
  });
});
