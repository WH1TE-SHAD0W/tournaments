import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import type { Bracket } from './playoffs-api';
import { bracketColumns, seedLabel, slotView, type RoundName, type SlotView } from './playoffs-model';

/**
 * One bracket of the preview (BRK-004 item 1), ported from the prototype's `admin-bracket-board`: a column per round,
 * a card per match (`admin-bracket-match`) with its two competitors (`admin-bracket-competitor`), the final marked with
 * the trophy. The prototype draws a fixed first round from a seed list; here every column and slot comes from the
 * bracket the rules package built (byes are not listed as matches, so they are named under the board).
 */
export function BracketBoard({ bracket, nameOf }: { bracket: Bracket; nameOf: (playerId: string) => string }) {
  const { t } = useTranslation('playoffs');
  const { columns, numberOf } = bracketColumns(bracket);

  const roundText = (name: RoundName) => (name.key === 'round' ? t('round.round', { round: name.round }) : t(`round.${name.key}`));
  const slotText = (slot: SlotView) => {
    if (slot.kind === 'seed') return nameOf(slot.playerId);
    return slot.kind === 'winner' ? t('match.winner', { number: slot.number }) : t('match.loser', { number: slot.number });
  };

  return (
    <div>
      <div className="admin-bracket-board" style={{ '--bracket-columns': columns.length } as CSSProperties}>
        {columns.map((column) => (
          <div className={`admin-bracket-round${column.id === 'P' || column.id === 'R1' ? '' : ' admin-later-round'}`} key={column.id}>
            <span className="admin-round-label">{roundText(column.name)}</span>
            {column.matches.map(({ match, number }) => {
              const isFinal = column.name.key === 'final';
              return (
                <article className={`admin-bracket-match${isFinal ? ' admin-final-match' : ''}`} key={match.key} data-testid={`bracket-match-${match.key}`}>
                  <span className="admin-match-number">
                    {isFinal ? t('match.final') : t('match.number', { number })}
                  </span>
                  {[match.slotA, match.slotB].map((source, index) => {
                    const slot = slotView(source, numberOf);
                    return (
                      <div className="admin-bracket-competitor" key={index}>
                        {slot.kind === 'seed' && <b>{seedLabel(slot.seed)}</b>}
                        {slotText(slot)}
                      </div>
                    );
                  })}
                  {isFinal && <Trophy aria-hidden="true" />}
                </article>
              );
            })}
          </div>
        ))}
      </div>
      {bracket.byes.length > 0 && (
        <p className="bracket-byes">{t('mode.byesList', { seeds: bracket.byes.join(', ') })}</p>
      )}
    </div>
  );
}
