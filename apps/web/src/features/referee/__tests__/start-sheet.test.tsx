// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StartSheet } from '../StartSheet';
import type { RefereeMatch } from '../matches-query';

const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

const match = {
  id: 'm1', version: 3, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null,
} as unknown as RefereeMatch;

function Harness({ onStart, onClose }: { onStart: () => Promise<string | null>; onClose: () => void }) {
  return (
    <>
      <button type="button" id="row" onClick={() => undefined}>row</button>
      <StartSheet match={match} tableLabel="1" onStart={onStart} onClose={onClose} />
    </>
  );
}

describe('SCO-003: the start sheet keeps focus and ignores closing while a start is on its way', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => cleanup());

  it('SCO-003 AC2: while a start is in flight close, Escape, the backdrop and Cancel do nothing', async () => {
    let release: (v: string | null) => void = () => undefined;
    const onStart = vi.fn(() => new Promise<string | null>((resolve) => { release = resolve; }));
    const onClose = vi.fn();
    render(<Harness onStart={onStart} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(screen.getByRole('button', { name: 'Jozef Horváth' }));
    fireEvent.click(screen.getByText('start.button'));
    await screen.findByText('start.starting');

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByText('start.cancel'));
    fireEvent.click(screen.getByLabelText('start.close'));
    fireEvent.mouseDown(document.querySelector('.ref-sheet-backdrop')!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();

    release(null);
    await screen.findByText('start.button');
  });

  it('SCO-003 AC1: Escape closes the sheet from anywhere on the page, not only from inside it', () => {
    const onClose = vi.fn();
    render(<Harness onStart={vi.fn(async () => null)} onClose={onClose} />);
    (document.getElementById('row') as HTMLButtonElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('SCO-003 AC1: Tab stays inside the sheet, forwards and backwards', () => {
    render(<Harness onStart={vi.fn(async () => null)} onClose={vi.fn()} />);
    const close = screen.getByLabelText('start.close');
    const cancel = screen.getByText('start.cancel');
    // From the last control, Tab goes to the first one of the sheet.
    cancel.focus();
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    // From the first control, Shift+Tab goes to the last one.
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    // From outside the sheet, Tab comes back in.
    (document.getElementById('row') as HTMLButtonElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('SCO-003 AC1: focus goes into the sheet when it opens and back to the row that opened it when it closes', async () => {
    function Toggle() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" id="row" onClick={() => setOpen(true)}>row</button>
          {open && <StartSheet match={match} tableLabel="1" onStart={vi.fn(async () => null)} onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Toggle />);
    const row = document.getElementById("row") as HTMLButtonElement;
    row.focus();
    fireEvent.click(row);
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(row);
  });
});
