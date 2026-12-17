// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { MergeDialog, type RecordView } from '../MergeDialog';

// Synthetic Slovak names (docs/05-slovak.md). The dialog must show the kept record in the kept block and the record that is
// deleted in the removed block; swapping the two arguments makes these expectations fail.
const kept: RecordView = { name: 'Mária Kováčová', when: '1. 12. 2026 8:00', source: 'QR kód', status: 'Aktívny', division: 'Kategória: Muži 18–35' };
const removed: RecordView = { name: 'maria kovacova', when: '5. 12. 2026 8:00', source: 'Pridaný administrátorom', status: 'Aktívny', division: 'Neznáma kategória' };

afterEach(() => {
  cleanup();
});

function open(props: Partial<Parameters<typeof MergeDialog>[0]> = {}) {
  const onSwap = vi.fn();
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(<MergeDialog kept={kept} removed={removed} busy={false} onSwap={onSwap} onCancel={onCancel} onConfirm={onConfirm} {...props} />);
  return { onSwap, onCancel, onConfirm };
}

describe('REG-004 AC2: the confirmation shows the record that stays and the record that is deleted', () => {
  it('REG-004 AC2: the kept block shows the kept record and the removed block shows the removed record, with its own time', () => {
    open();
    const keptBlock = document.querySelector<HTMLElement>('[data-record="kept"]')!;
    const removedBlock = document.querySelector<HTMLElement>('[data-record="removed"]')!;
    expect(keptBlock).toHaveTextContent('Zostane');
    expect(keptBlock).toHaveTextContent('Mária Kováčová');
    expect(keptBlock).toHaveTextContent('1. 12. 2026 8:00');
    expect(removedBlock).toHaveTextContent('Zmaže sa natrvalo');
    expect(removedBlock).toHaveTextContent('maria kovacova');
    expect(removedBlock).toHaveTextContent('5. 12. 2026 8:00');
    expect(removedBlock).not.toHaveTextContent('1. 12. 2026 8:00');
  });

  it('REG-004 AC2: the dialog name carries both records and their times', () => {
    open();
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'Zlúčiť záznam maria kovacova, prihlásený 5. 12. 2026 8:00 do záznamu Mária Kováčová, prihlásený 1. 12. 2026 8:00?',
    );
  });

  it('REG-004 AC2: the swap control calls back and does not merge', () => {
    const { onSwap, onConfirm } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' }));
    expect(onSwap).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('REG-004 AC2: the text says what is lost, including the contact data of the deleted record', () => {
    open();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Telefón a e-mail zmazaného záznamu sa stratia, aj keď ponechaný záznam nemá telefón ani e-mail.');
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
  });

  it('REG-004 AC2: while busy, the buttons are off and Escape does not close the dialog', () => {
    const { onCancel } = open({ busy: true });
    expect(screen.getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });
});
