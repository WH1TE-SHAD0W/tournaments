// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { QualifiersPanel } from '../QualifiersPanel';
import type { QualifiersView } from '../playoffs-api';
import { settledView } from './fixtures';

/** The settled view with the skipped club players the server reports per group (BRK-004 item 7, ADM-019 item 4). */
function withSkipped(skipped: QualifiersView['skipped']): QualifiersView {
  return { ...settledView(4), skipped };
}

const panel = (view: QualifiersView) => render(<QualifiersPanel view={view} />);

afterEach(() => cleanup());

describe('ADM-019 AC4: the bracket preview lists the skipped club players per group', () => {
  it('ADM-019 AC4: each group\'s row pairs the skipped player with the eligible player who moved up', () => {
    panel(withSkipped([
      {
        groupId: 'g-a',
        groupName: 'Skupina A',
        pairs: [{ skipped: { playerId: 'p-9', name: 'Zuzana Balážová' }, movedUp: { playerId: 'p-3', name: 'Lucia Szabová' } }],
      },
    ]));
    expect(screen.getByText('Preskočení')).toBeInTheDocument();
    expect(screen.getByText('Skupina A: Zuzana Balážová → Lucia Szabová')).toBeInTheDocument();
  });

  it('ADM-019 AC4: a spot that stays empty says that nobody moved up', () => {
    panel(withSkipped([
      {
        groupId: 'g-b',
        groupName: 'Skupina B',
        pairs: [{ skipped: { playerId: 'p-7', name: 'Ján Varga' }, movedUp: null }],
      },
    ]));
    expect(screen.getByText('Skupina B: Ján Varga → miesto zostáva prázdne')).toBeInTheDocument();
  });

  it('ADM-019 AC4: a group with no skipped club player has no row, and an answer without the field shows none', () => {
    const { unmount } = panel(withSkipped([]));
    expect(screen.queryByText('Preskočení')).toBeNull();
    unmount();
    panel(withSkipped(undefined));
    expect(screen.queryByText('Preskočení')).toBeNull();
  });
});
