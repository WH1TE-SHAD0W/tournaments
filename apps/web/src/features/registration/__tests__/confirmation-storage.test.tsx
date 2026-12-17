// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { RegistrationConfirmation } from '../RegistrationConfirmation';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('REG-003 AC1: the confirmation page when the browser keeps nothing', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-003 AC1: with a full storage it shows the new player\'s link, not the previous registrant\'s, and says to save it', () => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (key === 'rally_player_link' ? '/player?token=tok_previous_registrant' : null),
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem: () => {},
    });
    render(<RegistrationConfirmation player={{ name: 'Jakub Kováč', token: 'tok_new_player' }} />);
    expect(screen.getByText(`${window.location.origin}/player?token=tok_new_player`)).toBeTruthy();
    expect(document.body.textContent).not.toContain('tok_previous_registrant');
    expect(screen.getByText('linkNotSaved')).toBeTruthy();
  });

  it('REG-003 AC1: with the storage missing the page still shows the link and says to save it', () => {
    vi.stubGlobal('localStorage', undefined);
    render(<RegistrationConfirmation player={{ name: 'Jakub Kováč', token: 'tok_new_player' }} />);
    expect(screen.getByText(`${window.location.origin}/player?token=tok_new_player`)).toBeTruthy();
    expect(screen.getByText('linkNotSaved')).toBeTruthy();
  });

  it('REG-003 AC1: when the link was stored there is no warning', () => {
    render(<RegistrationConfirmation player={{ name: 'Jakub Kováč', token: 'tok_new_player' }} />);
    expect(screen.queryByText('linkNotSaved')).toBeNull();
  });
});
