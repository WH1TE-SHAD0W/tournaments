import { useTranslation } from 'react-i18next';
import { bracketHref, goesStraight, nextStageMove, STAGES } from './stage-model';
import type { AdminDivision } from './divisions-model';

/**
 * The five stages of a division with its current one marked, and the one button for the next move (DIV-004 AC1). The
 * stages after `started` have no working button yet: the bracket comes first (BRK-001 item 3), so the step is shown
 * disabled with a short line instead of a click that would strand the division.
 */
export function StageControl({ division, busy, triggerId, onOpen }: { division: AdminDivision; busy: boolean; triggerId: string; onOpen: () => void }) {
  const { t } = useTranslation('divisions');
  const move = nextStageMove(division.stage, goesStraight(division));
  const noteId = `${triggerId}-note`;
  return (
    <div className="admin-stage">
      <ol className="admin-stage-strip" aria-label={t('screen.stage.label')}>
        {STAGES.map((stage) => {
          const current = stage === division.stage;
          return (
            <li key={stage} className={current ? 'admin-stage-current' : undefined} aria-current={current ? 'step' : undefined}>
              {t(`screen.stage.names.${stage}`)}
            </li>
          );
        })}
      </ol>
      {move?.kind === 'bracket' && (
        <>
          <button id={triggerId} type="button" className="admin-action-button admin-stage-move" disabled aria-describedby={noteId}>
            {t(`screen.stage.next.${move.next}`)}
          </button>
          <p id={noteId} className="admin-field-hint">
            {t('screen.stage.bracketFirst')}
          </p>
        </>
      )}
      {/* DIV-005 item 4 (#893): the bracket preview of this admin's tournament, next to this screen's own path. */}
      {move?.kind === 'openBracket' && (
        <>
          <a id={triggerId} className="admin-primary-button admin-stage-move" href={bracketHref()} aria-describedby={noteId}>
            {t('screen.stage.openBracket')}
          </a>
          <p id={noteId} className="admin-field-hint">
            {t('screen.stage.straightNext')}
          </p>
        </>
      )}
      {move && (move.kind === 'start' || move.kind === 'lock') && (
        <button id={triggerId} type="button" className="admin-primary-button admin-stage-move" disabled={busy} onClick={onOpen}>
          {t(move.kind === 'start' ? 'screen.stage.start' : 'screen.stage.lock')}
        </button>
      )}
    </div>
  );
}

