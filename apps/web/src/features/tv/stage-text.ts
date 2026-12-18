import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { PublicTable } from './tv-api';

/** The stage line of a table match as the public read gives it (codes only, DSH-007 item 2). */
export type MatchStage = NonNullable<PublicTable['current']>['stage'];

/**
 * The Slovak stage line of a match (DSH-007 item 2, #1102): the group's name ("Skupina B") for a group match; the playoff round named from
 * the bracket size ("Štvrťfinále", "Semifinále", "Finále", "O 3. miesto", "Osemfinále", "Predkolo", a bigger bracket's
 * early round "Kolo <n>"); "Rozhodujúci zápas" for a tie decider. Null when the read carries none (an older server).
 */
export function useStageText(): (stage: MatchStage | undefined) => string | null {
  const { t } = useTranslation('tv');
  return useCallback(
    (stage) => {
      if (!stage) return null;
      // The group's stored name is already its Slovak name ("Skupina A", the name the draw gives it), shown as it is.
      if (stage.kind === 'group') return stage.groupName;
      if (stage.kind === 'decider') return t('table.stage.decider');
      if (stage.round === 'round') return t('table.stage.round', { number: stage.number });
      return t(`table.stage.${stage.round}`);
    },
    [t],
  );
}
