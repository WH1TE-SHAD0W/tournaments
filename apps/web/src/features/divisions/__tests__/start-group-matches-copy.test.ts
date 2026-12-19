import { describe, expect, it } from 'vitest';
import i18n from '@/lib/i18n';

// #1234: the step that locks the groups reads as starting the group matches (DIV-004, DIV-008). Copy only: the real
// Slovak translation files, the real i18next plural rules.

describe('DIV-008 (#1234 AC2): the success toast says the group matches started and how many were created', () => {
  it.each([
    [1, 'Zápasy v skupinách kategórie Ženy sa začali. Vytvoril sa 1 zápas.'],
    [2, 'Zápasy v skupinách kategórie Ženy sa začali. Vytvorili sa 2 zápasy.'],
    [4, 'Zápasy v skupinách kategórie Ženy sa začali. Vytvorili sa 4 zápasy.'],
    [5, 'Zápasy v skupinách kategórie Ženy sa začali. Vytvorilo sa 5 zápasov.'],
    [12, 'Zápasy v skupinách kategórie Ženy sa začali. Vytvorilo sa 12 zápasov.'],
  ])('DIV-008: %i match(es) gives the right Slovak plural', (count, text) => {
    expect(i18n.t('divisions:screen.stage.locked', { name: 'Ženy', count })).toBe(text);
  });
});

describe('DIV-004 (#1234 AC1, AC3): no admin instruction or public empty state tells the organiser to lock the groups', () => {
  it('DIV-004 AC1: the step, the dialog title and its confirm speak of starting the group matches', () => {
    expect(i18n.t('divisions:screen.stage.lock')).toBe('Začať zápasy v skupinách');
    expect(i18n.t('divisions:screen.stage.dialog.lockTitle', { name: 'Ženy' })).toBe('Začať zápasy v skupinách kategórie Ženy?');
    expect(i18n.t('divisions:screen.stage.dialog.lockConfirm')).toBe('Začať zápasy');
  });

  it('DIV-004 AC1: the dialog still says the groups freeze afterwards', () => {
    expect(i18n.t('divisions:screen.stage.dialog.lock.locks')).toMatch(/^Potom sa skupiny zamknú: hráčov už nebude možné vymieňať ani pripínať\./);
  });

  it('DIV-004: the admin help and the instructions to act, and the public empty state, no longer say to lock the groups', () => {
    const texts = [
      i18n.t('admin:console.sections.groups.help'),
      i18n.t('divisions:screen.startedNameOpen'),
      i18n.t('divisions:screen.stage.dialog.start.stillEditable'),
      i18n.t('divisions:screen.stage.dialog.lock.everyPlayer'),
      i18n.t('divisions:screen.stage.dialog.lock.loadError'),
      i18n.t('divisions:screen.stage.error.notDrawn'),
      i18n.t('divisions:screen.stage.error.smallGroup'),
      i18n.t('dashboard:groups.emptyText'),
    ];
    for (const text of texts) expect(text).not.toMatch(/zamkn|uzamkn|zamknúť|zamknutie/i);
  });
});
