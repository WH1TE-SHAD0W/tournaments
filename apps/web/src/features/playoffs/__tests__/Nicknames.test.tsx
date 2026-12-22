// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { BracketBoard } from '../BracketBoard';
import { QualifiersPanel } from '../QualifiersPanel';
import { player, previewFor, settledView } from './fixtures';

// REG-008 item 6 on the console's bracket screens (#1414). Synthetic names (docs/05-slovak.md).
afterEach(() => cleanup());

describe('REG-008 AC6: nicknames on the bracket screens', () => {
  it('REG-008 AC6: a bracket box shows the nickname after the real name, and its title holds the whole of a cut name', () => {
    const bracket = previewFor(settledView(4)).brackets!.byes;
    const { container } = render(
      <BracketBoard bracket={bracket} playerOf={(id) => ({ name: player(Number(id.slice(2)) - 1).name, nickname: id === 'p-1' ? 'Jožko' : null })} />,
    );
    const box = screen.getByTitle('Jozef Horváth · Jožko');
    expect(box.querySelector('.player-nickname')).toHaveTextContent('Jožko');
    expect(screen.getByTitle('Mária Kováčová')).toHaveTextContent(/^Mária Kováčová$/);
    expect(container.querySelectorAll('.player-nickname')).toHaveLength(1);
  });

  it('REG-008 AC6: the qualifiers and the skipped players show it too', () => {
    const view = settledView(4);
    view.qualifiers[0]!.nickname = 'Jožko';
    view.skipped = [{ groupId: 'g-a', groupName: 'Skupina A', pairs: [{ skipped: { playerId: 'p-9', name: 'Ján Varga', nickname: 'Janči' }, movedUp: { playerId: 'p-1', name: 'Jozef Horváth', nickname: 'Jožko' } }] }];
    const { container } = render(<QualifiersPanel view={view} />);
    expect(container.querySelectorAll('.player-nickname')).toHaveLength(1);
    expect(container.querySelector('.player-name')).toHaveTextContent(/^Jozef Horváth · Jožko$/);
    expect(screen.getByText('Skupina A: Ján Varga · Janči → Jozef Horváth · Jožko')).toBeInTheDocument();
  });
});
