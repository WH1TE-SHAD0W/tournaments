import { useTranslation } from 'react-i18next';
import type { FormatChoice, FormatKey } from './setup-model';

/** The label of a format key: the group stage, the preliminary round (round 0), or "N. kolo" for a playoff round. */
export function useFormatKeyLabel(): (key: FormatKey) => string {
  const { t } = useTranslation('admin');
  return (key) => {
    if (key === 'group') return t('setup.format.group');
    if (key === 0) return t('setup.format.preliminary');
    return t('setup.format.round', { round: key });
  };
}

/** The text of a best-of value: "Najlepší z 3", or for a division without its own value "Ako v turnaji". */
export function useChoiceText(): (choice: FormatChoice) => string {
  const { t } = useTranslation('admin');
  return (choice) => (choice === null ? t('setup.division.asTournamentPlain') : t(`setup.format.short.${choice}`));
}
