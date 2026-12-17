// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { SharedNames } from '../SharedNames';
import type { AdminPlayer } from '../players-api';

// Synthetic Slovak names (docs/05-slovak.md). Age and sex are for the admin only; the warning never blocks anything.
const player = (id: string, name: string, extra: Partial<AdminPlayer> = {}): AdminPlayer => ({
  id,
  name,
  age: 9,
  sex: 'M',
  status: 'active',
  source: 'qr',
  divisionId: 'd1',
  phone: null,
  email: null,
  createdAt: '2026-12-02T08:00:00Z',
  ...extra,
});
const DIVISIONS = new Map([['d1', 'Deti do 18']]);

afterEach(() => cleanup());

describe('REG-004 AC3: the admin sees players who share a name', () => {
  it('REG-004 AC3: a closed summary with the count, and the groups inside it', () => {
    render(<SharedNames players={[player('a', 'Martin Čulák'), player('b', 'martin culak', { age: 41, sex: 'F' })]} divisionNames={DIVISIONS} editDisabled={false} onEdit={() => undefined} />);
    const summary = screen.getByText('Hráči s rovnakým menom: 1 skupina');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    expect(screen.getByText('Rovnaké meno, rozlíšte ich, napríklad „ml.“')).toBeInTheDocument();
  });

  it('REG-004 AC3: each player shows age, sex, division and registration time, and a button opens the edit form', () => {
    const onEdit = vi.fn();
    render(<SharedNames players={[player('a', 'Martin Čulák'), player('b', 'Martin Čulák', { age: 41, sex: 'F', status: 'waitlist' })]} divisionNames={DIVISIONS} editDisabled={false} onEdit={onEdit} />);
    const group = screen.getByRole('region', { name: 'Hráči s rovnakým menom' });
    expect(within(group).getByText('Vek: 41')).toBeInTheDocument();
    expect(within(group).getByText('Pohlavie: Žena')).toBeInTheDocument();
    expect(within(group).getAllByText('Kategória: Deti do 18')).toHaveLength(2);
    expect(within(group).getByText('Na čakacej listine')).toBeInTheDocument();
    fireEvent.click(within(group).getAllByRole('button', { name: 'Upraviť hráča Martin Čulák' })[1]);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), expect.any(HTMLElement));
  });

  it('REG-004 AC3: no warning when the names differ or a withdrawn player is the only match', () => {
    const { container } = render(<SharedNames players={[player('a', 'Martin Čulák'), player('b', 'Martin Čulák ml.'), player('c', 'Peter Novák', { status: 'withdrawn' }), player('d', 'Peter Novák')]} divisionNames={DIVISIONS} editDisabled={false} onEdit={() => undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('REG-004 AC3: the edit buttons are off while another dialog is open', () => {
    render(<SharedNames players={[player('a', 'Martin Čulák'), player('b', 'Martin Čulák')]} divisionNames={DIVISIONS} editDisabled onEdit={() => undefined} />);
    for (const button of screen.getAllByRole('button', { name: /Upraviť hráča/ })) expect(button).toBeDisabled();
  });
});
