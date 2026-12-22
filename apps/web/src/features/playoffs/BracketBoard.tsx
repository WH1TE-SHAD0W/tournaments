import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { BracketSheet, type SheetMatchFrame } from '../dashboard/playoffs/BracketSheet';
import { sheetGeometry, standaloneFrame } from '../dashboard/playoffs/bracket-sheet';
import type { Slot } from '../dashboard/playoffs/bracket-layout';
import type { Bracket } from './playoffs-api';
import { bracketColumns, roundName, seedLabel, sheetRounds, slotView, type RoundName, type SlotView } from './playoffs-model';
import { PlayerName } from '@/components/PlayerName';
import { playerNameText, type NamedPlayer } from '@/lib/player-name';

type BracketMatch = Bracket['matches'][number];

/**
 * One bracket of the preview (BRK-004 item 1), drawn as the same tournament sheet as the public Playoffs tab and the TV
 * (#1054): the shared `BracketSheet` geometry, boxes and connectors, with the prototype's `admin-bracket-*` labels on
 * top: each pair is tagged with its match number (the final with the trophy), each box shows the seed and the player
 * or "winner of match N", the draw positions run down the left, and the third-place match sits under the final.
 * Byes are not matches, so they are named under the board.
 */
export function BracketBoard({ bracket, playerOf }: { bracket: Bracket; playerOf: (playerId: string) => NamedPlayer }) {
  const { t } = useTranslation('playoffs');
  const { numberOf } = bracketColumns(bracket);
  const rounds = sheetRounds(bracket, numberOf);
  const geometry = sheetGeometry(rounds);
  const third = bracket.matches.find((m) => m.stage === 'third_place');

  const roundText = (name: RoundName) => (name.key === 'round' ? t('round.round', { round: name.round }) : t(`round.${name.key}`));
  const columnLabel = (round: number) => {
    const first = rounds.find((r) => r.round === round)?.matches[0];
    return first ? roundText(roundName(bracket, first.source)) : '';
  };
  const slotText = (slot: SlotView) => {
    if (slot.kind === 'seed') return <PlayerName player={playerOf(slot.playerId)} />;
    return slot.kind === 'winner' ? t('match.winner', { number: slot.number }) : t('match.loser', { number: slot.number });
  };
  const isFinal = (match: BracketMatch) => match.stage === 'main' && match.round === bracket.rounds;

  const renderMatch = (match: BracketMatch, number: number, frame: SheetMatchFrame) => {
    const final = isFinal(match);
    return (
      <article
        className={`admin-bracket-match sheet-pair${final ? ' admin-final-match' : ''}`}
        style={frame.style}
        data-testid={`bracket-match-${match.key}`}
      >
        <span className="admin-match-number">
          {final && <Trophy aria-hidden="true" />}
          {final ? t('match.final') : t('match.number', { number })}
        </span>
        {(['A', 'B'] as Slot[]).map((name) => {
          const slot = slotView(name === 'A' ? match.slotA : match.slotB, numberOf);
          return (
            <div className="admin-bracket-competitor sheet-box" key={name} style={{ top: frame.slotTop[name] }}>
              {slot.kind === 'seed' && <b>{seedLabel(slot.seed)}</b>}
              {/* The box has a fixed height, so a long name is cut; the title still tells all of it. */}
              <span title={slot.kind === 'seed' ? playerNameText(playerOf(slot.playerId)) : undefined}>{slotText(slot)}</span>
            </div>
          );
        })}
      </article>
    );
  };

  return (
    <div>
      <div className="admin-bracket-board">
        <BracketSheet
          geometry={geometry}
          columnLabel={columnLabel}
          renderMatch={(pair, frame) => renderMatch(pair.placed.match.source, pair.placed.match.number, frame)}
          footer={(style) =>
            third && (
              <div className="admin-bracket-third" style={style}>
                <span className="bracket-round-name">{t('round.thirdPlace')}</span>
                <div className="admin-bracket-third-pair">{renderMatch(third, numberOf.get(third.key) ?? 0, standaloneFrame())}</div>
              </div>
            )
          }
        />
      </div>
      {bracket.byes.length > 0 && (
        <p className="bracket-byes">{t('mode.byesList', { seeds: bracket.byes.join(', ') })}</p>
      )}
    </div>
  );
}
