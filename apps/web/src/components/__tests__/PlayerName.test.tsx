// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { playerNameText } from '@/lib/player-name';
import { PlayerName } from '../PlayerName';

afterEach(() => cleanup());

// Synthetic names (docs/05-slovak.md).
describe('REG-008 AC6: a player on a signed-in screen', () => {
  it('REG-008 AC6: the real name comes first, then the nickname in its own muted, smaller element', () => {
    const { container } = render(<PlayerName player={{ name: 'Jakub Kováč', nickname: 'Kubo' }} />);
    expect(container).toHaveTextContent(/^Jakub Kováč · Kubo$/);
    const small = container.querySelector('small.player-nickname')!;
    expect(small).toHaveTextContent(/^· Kubo$/);
    expect(small.querySelector('em')).toHaveTextContent(/^Kubo$/);
  });

  it.each([null, undefined, ''])('REG-008 AC6: a player without a nickname (%s) shows the name alone, with no separator', (nickname) => {
    const { container } = render(<PlayerName player={{ name: 'Jakub Kováč', nickname }} />);
    expect(container.innerHTML).toBe('Jakub Kováč');
    expect(playerNameText({ name: 'Jakub Kováč', nickname })).toBe('Jakub Kováč');
  });

  it('REG-008 AC6: a select option holds the same name as plain text', () => {
    expect(playerNameText({ name: 'Jakub Kováč', nickname: 'Kubo' })).toBe('Jakub Kováč · Kubo');
  });
});
