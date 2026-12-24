// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { DivisionCard, type QuickActions } from '../DivisionCard';
import { deleteBlockReason, type AdminDivision, type DivisionMembers } from '../divisions-model';

// Synthetic data only: made-up division names, no players.
const NO_PARTNER = 'Pre zlúčenie nebola nájdená kategória opačného pohlavia s rovnakým vekovým rozsahom.';
const HAS_PLAYERS = 'Kategóriu s hráčmi nie je možné odstrániť. Najprv ju zlúčte s inou kategóriou.';
const LOADING = 'Počet hráčov sa ešte načítava. Kategóriu bude možné odstrániť, ak je prázdna.';
const FAILED = 'Hráčov sa nepodarilo načítať, preto nie je isté, že je kategória prázdna.';

const women: AdminDivision = { id: 'z36', name: 'Ženy 36+', minAge: 36, maxAge: 120, sexRule: 'female', stage: 'pool' };

function renderCard(options: { members?: DivisionMembers; membersFailed?: boolean; partner?: string; canDelete: boolean }) {
  const quick: QuickActions = {
    onAge: () => false,
    sexPartnerName: options.partner,
    onMergeSex: vi.fn(),
    canDelete: options.canDelete,
    onDelete: vi.fn(),
  };
  render(
    <DivisionCard
      division={women}
      members={options.members}
      membersFailed={options.membersFailed ?? false}
      otherNames={[]}
      targets={[]}
      openKind={null}
      busy={false}
      onOpen={() => {}}
      onClose={() => {}}
      onRename={() => {}}
      onSplit={() => {}}
      onMerge={() => {}}
      onRule={() => {}}
      ruleFailure={null}
      stageBusy={false}
      onOpenStage={() => {}}
      colour="var(--primary)"
      quick={quick}
    />,
  );
  return quick;
}

const merge = () => screen.getByRole('button', { name: /^Zlúčiť M\+Ž/ });
const bin = () => screen.getByRole('button', { name: 'Odstrániť kategóriu Ženy 36+' });

beforeAll(async () => {
  await i18n.changeLanguage('sk');
});
afterEach(cleanup);

describe('#1211 the reason a division quick action is off', () => {
  it('DIV-003 AC1: an off "Zlúčiť M+Ž" and an off delete each carry their reason as a tooltip and do nothing when clicked', () => {
    const quick = renderCard({ members: { active: 3, eligible: 3, movable: [], everyone: 3 }, canDelete: false });
    const tips = screen.getAllByRole('tooltip', { hidden: true });
    expect(tips.map((tip) => tip.textContent)).toEqual([NO_PARTNER, HAS_PLAYERS]);

    expect(merge()).toHaveAttribute('aria-disabled', 'true');
    expect(merge()).toHaveAccessibleDescription(NO_PARTNER);
    expect(bin()).toHaveAttribute('aria-disabled', 'true');
    expect(bin()).toHaveAccessibleDescription(HAS_PLAYERS);
    // Still focusable, so the bubble shows on keyboard focus too.
    expect(merge()).not.toBeDisabled();
    bin().focus();
    expect(bin()).toHaveFocus();

    fireEvent.click(merge());
    fireEvent.click(bin());
    expect(quick.onMergeSex).not.toHaveBeenCalled();
    expect(quick.onDelete).not.toHaveBeenCalled();
  });

  it('DIV-003 AC1: enabled buttons show no tooltip and act on a click', () => {
    const quick = renderCard({ members: { active: 0, eligible: 0, movable: [], everyone: 0 }, partner: 'Muži 36+', canDelete: true });
    expect(screen.queryAllByRole('tooltip', { hidden: true })).toHaveLength(0);
    expect(merge()).not.toHaveAttribute('aria-disabled');
    expect(bin()).not.toHaveAttribute('aria-disabled');
    fireEvent.click(merge());
    fireEvent.click(bin());
    expect(quick.onMergeSex).toHaveBeenCalledOnce();
    expect(quick.onDelete).toHaveBeenCalledOnce();
  });

  it('DIV-003 AC1: while the players load or after they failed, the delete says so', () => {
    renderCard({ members: undefined, partner: 'Muži 36+', canDelete: false });
    expect(bin()).toHaveAccessibleDescription(LOADING);
    cleanup();
    renderCard({ members: undefined, membersFailed: true, partner: 'Muži 36+', canDelete: false });
    expect(bin()).toHaveAccessibleDescription(FAILED);
  });

  it('DIV-003 AC1: the bubble opens on mouse hover, keyboard focus and a tap; Escape, a second tap or a tap outside closes it', () => {
    renderCard({ members: { active: 1, eligible: 1, movable: [], everyone: 1 }, partner: 'Muži 36+', canDelete: false });
    const tip = screen.getByRole('tooltip', { hidden: true });
    const wrapper = bin().parentElement as HTMLElement;
    expect(tip).not.toBeVisible();

    // Mouse hover alone, with focus elsewhere: Escape anywhere on the page still closes it (WCAG 1.4.13).
    fireEvent.pointerEnter(wrapper, { pointerType: 'mouse' });
    expect(tip).toBeVisible();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(tip).not.toBeVisible();
    fireEvent.pointerLeave(wrapper, { pointerType: 'mouse' });

    // Keyboard focus.
    fireEvent.focus(bin());
    expect(tip).toBeVisible();
    fireEvent.blur(bin());
    expect(tip).not.toBeVisible();

    // A tap opens it, a second tap or a tap outside closes it.
    fireEvent.click(bin());
    expect(tip).toBeVisible();
    fireEvent.click(bin());
    expect(tip).not.toBeVisible();
    fireEvent.click(bin());
    fireEvent.pointerDown(document.body);
    expect(tip).not.toBeVisible();
  });

  it('DIV-003 AC1: the delete reason follows the player count', () => {
    expect(deleteBlockReason(undefined, false)).toBe('loading');
    expect(deleteBlockReason(undefined, true)).toBe('failed');
    expect(deleteBlockReason({ active: 0, eligible: 0, movable: [], everyone: 1 }, false)).toBe('players');
    expect(deleteBlockReason({ active: 0, eligible: 0, movable: [], everyone: 0 }, false)).toBeNull();
  });
});
