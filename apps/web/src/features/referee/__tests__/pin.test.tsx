import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { RefereePinScreen } from '../features/referee/pin';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback,
  }),
}));

describe('SCO-001 AC1 & SCO-001 AC4 & ADM-004 AC1: Referee PIN Screen', () => {
  it('SCO-001 AC4: asks for PIN only with no referee name input', () => {
    render(<RefereePinScreen />);
    expect(screen.getByLabelText(/spoločný pin/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/meno rozhodcu/i)).not.toBeInTheDocument();
  });

  it('ADM-004 AC1: supports 4 to 8 digits PIN entry', () => {
    render(<RefereePinScreen />);
    const input = screen.getByLabelText(/spoločný pin/i) as HTMLInputElement;
    expect(input.maxLength).toBe(8);

    fireEvent.change(input, { target: { value: '12345678' } });
    expect(input.value).toBe('12345678');
  });
});
