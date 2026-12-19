import { useTranslation } from 'react-i18next';
import type { FormatChoice, FormatKey } from './setup-model';

/** The label of a row of the match format table (DIV-010 item 1): the group stage, Predkolo, or a playoff row. */
export function useFormatKeyLabel(): (key: FormatKey) => string {
  const { t } = useTranslation('admin');
  return (key) => t(`setup.format.row.${key}`);
}

/** The text of a best-of value: "Najlepší z 3", or for a division without its own value "Ako v turnaji". */
export function useChoiceText(): (choice: FormatChoice) => string {
  const { t } = useTranslation('admin');
  return (choice) => (choice === null ? t('setup.division.asTournamentPlain') : t(`setup.format.short.${choice}`));
}
