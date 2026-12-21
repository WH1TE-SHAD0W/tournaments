// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { AgeTimeline, type TimelineEditing } from '../AgeTimeline';
import type { AdminDivision } from '../divisions-model';

// Synthetic divisions only. On the default axis (0–100, 101 slots) 0–12 is 12.9 % wide, 13–16 is 4.0 % (under 5.2 %:
// name and count leave the block) and 17–22 is 5.9 % (under 8 %: the split buttons leave it).
const division = (id: string, name: string, minAge: number, maxAge: number): AdminDivision => ({ id, name, minAge, maxAge, sexRule: 'any', stage: 'pool' });
const divisions = [division('wide', 'Mladší', 0, 12), division('tiny', 'Kadeti', 13, 16), division('narrow', 'Juniori', 17, 22), division('rest', 'Dospelí', 23, 120)];

function editing() {
  return {
    busy: false,
    mode: 'linked',
    onMode: vi.fn(),
    onRanges: vi.fn(),
    onGap: vi.fn(),
    onSplitAge: vi.fn<(divisionId: string, axisMax: number) => void>(),
    onSplitSex: vi.fn<(divisionId: string) => void>(),
    onMergeAge: vi.fn(),
    onMergeSex: vi.fn(),
    onCloseGaps: vi.fn(),
  } satisfies TimelineEditing;
}

function renderTimeline(edit = editing(), onSelect = vi.fn()) {
  const counts: Record<string, number> = { wide: 4, tiny: 7, narrow: 5, rest: 9 };
  render(<AgeTimeline divisions={divisions} players={[]} countOf={(id) => counts[id]} activeTotal={25} onSelect={onSelect} edit={edit} />);
  return { edit, onSelect };
}

describe('DIV-001 AC11 (#1317): a narrow block shows its split buttons in a floating bar outside it', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
  });

  it('DIV-001 AC11: a block of at least 8 % keeps its split buttons inside and has no floating bar', () => {
    renderTimeline();
    const block = screen.getByTestId('age-timeline-block-wide');
    expect(within(block).queryByTestId('age-timeline-float-wide')).toBeNull();
    expect(within(block).getByRole('button', { name: 'Rozdeliť kategóriu Mladší na Muži a Ženy' }).closest('.age-timeline-actions')).not.toBeNull();
    expect(within(block).getByRole('button', { name: 'Rozdeliť vek kategórie Mladší na polovicu' }).closest('.age-timeline-actions')).not.toBeNull();
  });

  it('DIV-001 AC11: a block under 8 % has a bar outside its clipped content holding the sex split (M / Ž) and the age split; they call the edits', () => {
    const { edit } = renderTimeline();
    const block = screen.getByTestId('age-timeline-block-narrow');
    const bar = within(block).getByTestId('age-timeline-float-narrow');
    // The bar is a sibling of the clipped content, so it is not cut off by the block's overflow.
    expect(bar.parentElement).toBe(block);
    expect(bar).toHaveClass('age-timeline-float');
    const buttons = within(bar).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    expect(within(bar).getByText('Rozdeliť M/Ž')).toBeInTheDocument();
    expect(within(bar).getByText('Rozdeliť vek')).toBeInTheDocument();
    fireEvent.click(buttons[0]!);
    expect(edit.onSplitSex).toHaveBeenCalledWith('narrow');
    fireEvent.click(buttons[1]!);
    expect(edit.onSplitAge).toHaveBeenCalledWith('narrow', 100);
    // Between 5.2 % and 8 % the name and count stay inside the block, not in the bar.
    expect(within(bar).queryByText('Juniori')).toBeNull();
  });

  it('DIV-001 AC11: under 5.2 % the bar also shows the name and the count', () => {
    renderTimeline();
    const bar = screen.getByTestId('age-timeline-float-tiny');
    expect(within(bar).getByText('Kadeti')).toBeInTheDocument();
    expect(within(bar).getByText('7')).toBeInTheDocument();
  });

  it('DIV-001 AC11: keyboard: the bar\'s buttons come right after the block\'s own button in the tab order, so Tab from the focused block reaches them', () => {
    renderTimeline();
    const block = screen.getByTestId('age-timeline-block-narrow');
    const focusable = Array.from(block.querySelectorAll<HTMLElement>('button, [tabindex="0"]'));
    const main = focusable[0]!;
    expect(main).toHaveClass('age-timeline-block-main');
    main.focus();
    expect(block).toContainElement(document.activeElement as HTMLElement);
    expect(focusable.slice(1, 3).map((el) => el.textContent)).toEqual(['Rozdeliť M/Ž', 'Rozdeliť vek']);
  });

  it('DIV-001 AC11: Escape dismisses a bar shown by focus or a tap, from the block or from the bar, until the focus leaves the block', () => {
    renderTimeline();
    const block = screen.getByTestId('age-timeline-block-tiny');
    const main = block.querySelector<HTMLElement>('.age-timeline-block-main')!;
    const chip = within(screen.getByTestId('age-timeline-float-tiny')).getAllByRole('button')[0]!;
    chip.focus();
    fireEvent.keyDown(chip, { key: 'Escape' });
    expect(block).toHaveAttribute('data-bar-dismissed', 'true');
    fireEvent.blur(chip, { relatedTarget: document.body });
    expect(block).not.toHaveAttribute('data-bar-dismissed');
    fireEvent.pointerDown(main, { pointerType: 'touch' });
    fireEvent.click(main);
    expect(screen.getByTestId('age-timeline-float-tiny')).toHaveAttribute('data-open', 'true');
    fireEvent.keyDown(main, { key: 'Escape' });
    expect(screen.getByTestId('age-timeline-float-tiny')).not.toHaveAttribute('data-open');
    expect(block).toHaveAttribute('data-bar-dismissed', 'true');
  });

  it('DIV-001 AC11: on a touch screen the first tap on a narrow block opens its bar (no hover there); the next tap opens the card', () => {
    const { onSelect } = renderTimeline();
    const block = screen.getByTestId('age-timeline-block-tiny');
    const main = block.querySelector<HTMLElement>('.age-timeline-block-main')!;
    fireEvent.pointerDown(main, { pointerType: 'touch' });
    fireEvent.click(main);
    expect(screen.getByTestId('age-timeline-float-tiny')).toHaveAttribute('data-open', 'true');
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.pointerDown(main, { pointerType: 'touch' });
    fireEvent.click(main);
    expect(onSelect).toHaveBeenCalledWith('tiny');
  });

  it('DIV-001 AC11: a mouse click on a narrow block opens the card at once (the bar shows on hover)', () => {
    const { onSelect } = renderTimeline();
    const main = screen.getByTestId('age-timeline-block-narrow').querySelector<HTMLElement>('.age-timeline-block-main')!;
    fireEvent.pointerDown(main, { pointerType: 'mouse' });
    fireEvent.click(main);
    expect(onSelect).toHaveBeenCalledWith('narrow');
  });
});

describe('DIV-001 AC11 (#1317): a bar opened by a tap closes on a tap elsewhere', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
  });

  it('DIV-001 AC11: a tap outside the block closes the bar it opened', () => {
    renderTimeline();
    const main = screen.getByTestId('age-timeline-block-tiny').querySelector<HTMLElement>('.age-timeline-block-main')!;
    fireEvent.pointerDown(main, { pointerType: 'touch' });
    fireEvent.click(main);
    expect(screen.getByTestId('age-timeline-float-tiny')).toHaveAttribute('data-open', 'true');
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    expect(screen.getByTestId('age-timeline-float-tiny')).not.toHaveAttribute('data-open');
  });
});

describe('DIV-001 AC11 (#1317): on a touch screen the edge handles cover a narrow block', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
  });

  it('DIV-001 AC11: a tap on a narrow block\'s edge handle that does not move opens its bar and saves nothing', () => {
    const { edit } = renderTimeline();
    const handle = screen.getByTestId('age-timeline-edge-tiny-left');
    fireEvent.pointerDown(handle, { pointerType: 'touch', pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(handle, { pointerType: 'touch', pointerId: 1, clientX: 100 });
    expect(screen.getByTestId('age-timeline-float-tiny')).toHaveAttribute('data-open', 'true');
    expect(edit.onRanges).not.toHaveBeenCalled();
  });

  it('DIV-001 AC11: the same tap with a mouse opens no bar (the bar shows on hover)', () => {
    renderTimeline();
    const handle = screen.getByTestId('age-timeline-edge-tiny-left');
    fireEvent.pointerDown(handle, { pointerType: 'mouse', pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(handle, { pointerType: 'mouse', pointerId: 1, clientX: 100 });
    expect(screen.getByTestId('age-timeline-float-tiny')).not.toHaveAttribute('data-open');
  });
});
