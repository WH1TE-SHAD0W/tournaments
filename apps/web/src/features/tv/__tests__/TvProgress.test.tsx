// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TvProgress } from '../TvProgress';
import type { Progress } from '../../dashboard/progress';
import '@/lib/i18n';

const base: Progress = { presentPlayers: 70, playingPlayers: 64, playedMatches: 45, totalMatches: 120, playoffsPending: true };

afterEach(cleanup);

describe('DSH-007 AC7: the progress block on the TV', () => {
  it('DSH-007 AC7: the bar with its percentage, "45 / 120 zápasov", "Prítomní" and "Hrajú", without the playoff note', () => {
    render(<TvProgress progress={base} />);
    const block = screen.getByRole('region', { name: 'Priebeh turnaja' });
    expect(within(block).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('37');
    expect(within(block).getByText('45 / 120 zápasov')).toBeTruthy();
    expect(within(block).getByText('Prítomní').nextElementSibling?.textContent).toBe('70');
    expect(within(block).getByText('Hrajú').nextElementSibling?.textContent).toBe('64');
    expect(block.textContent).not.toContain('Play-off zápasy');
  });

  it('DSH-007 AC7: the count of matches takes the Slovak plural of the total', () => {
    const { rerender } = render(<TvProgress progress={{ ...base, playedMatches: 0, totalMatches: 1 }} />);
    expect(screen.getByText('0 / 1 zápas')).toBeTruthy();
    rerender(<TvProgress progress={{ ...base, playedMatches: 1, totalMatches: 3 }} />);
    expect(screen.getByText('1 / 3 zápasy')).toBeTruthy();
  });

  it('DSH-007 AC7: before the first match it says "Zápasy ešte nezačali" with the player numbers', () => {
    render(<TvProgress progress={{ ...base, playedMatches: 0, totalMatches: 0 }} />);
    expect(screen.getByText('Zápasy ešte nezačali')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('Prítomní')).toBeTruthy();
  });
});
