import { useTranslation } from 'react-i18next';
import type { Side, TvSetColumn } from './scoreboard';

/** A player's row of the score as one line for screen readers (DSH-007 item 2): "Sety 1, 1. set 11, 2. set 0, podáva". */
export function TvRowLabel({ side, sets, columns, serving }: { side: Side; sets: number; columns: TvSetColumn[]; serving: boolean }) {
  const { t } = useTranslation('tv');
  const at = side === 'A' ? 0 : 1;
  const parts = [
    t('table.row.sets', { sets }),
    ...columns.map((c) => t('table.row.set', { index: c.index, points: c.points[at] ?? t('table.row.missing') })),
    ...(serving ? [t('table.row.serving')] : []),
  ];
  return <span className="sr-only tv-row-label">{parts.join(t('table.row.separator'))}</span>;
}
