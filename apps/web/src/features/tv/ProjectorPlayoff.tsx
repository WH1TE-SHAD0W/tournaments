import './tv-playoff.css';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { LiveScore } from '@/lib/live';
import { tableDisplay } from '@/features/player/player-model';
import type { PublicBracketDivision, PublicBracketMatch } from '../dashboard/playoffs/bracket-api';
import { podium } from '../dashboard/playoffs/bracket-podium';
import { roundName, type Slot } from '../dashboard/playoffs/bracket-layout';
import { PlayoffMap } from './PlayoffMap';
import { isDecided, type PlacedPlayoffMatch, type PlayoffPart, type PlayoffParts } from './playoff-parts';

/**
 * How many letters a name needs on a line, for the type that fits its box (tv-playoff.css): all of them on one line, or
 * with two lines at least its longest word.
 */
function nameLength(name: string, lines: 1 | 2): number {
  if (lines === 1) return name.length;
  return Math.max(Math.ceil(name.length * 0.6), ...name.split(/[\s-]+/).map((word) => word.length + 1));
}

function useRoundLabel(lastRound: number): (round: number) => string {
  const { t } = useTranslation('dashboard');
  return (round) => {
    const name = roundName(round, lastRound);
    return name === 'round' ? t('playoffs.round.round', { round }) : t(`playoffs.round.${name}`);
  };
}

/** One match as a scoreboard: its table on the accent, the two names and the sets, with the points while it is played. */
function PlayoffMatch({
  match,
  bye,
  live,
  round,
  compact,
  final = false,
}: {
  match: PublicBracketMatch;
  bye: Record<Slot, boolean>;
  live: LiveScore | undefined;
  round: string;
  /** Three or more matches in the column: smaller type and no heading of its own. */
  compact: boolean;
  final?: boolean;
}) {
  const { t } = useTranslation('tv');
  const { t: td } = useTranslation('dashboard');
  const inPlay = match.status === 'in_play';
  const decided = isDecided(match);
  const score = inPlay && live?.match === match.id ? live : null;
  // The table matters until the match is over.
  const table = decided ? null : tableDisplay(match.tableLabel);
  const label = table?.text.replace(/^st[oô]l\s+/i, '') ?? '';
  const status = inPlay
    ? t('table.status.inPlay')
    : match.playerA === null && match.playerB === null
      ? t('playoff.waiting')
      : td(`match.status.${match.called && match.status === 'scheduled' ? 'called' : match.status}`);
  const statusColour = inPlay ? 'text-projector-live' : decided ? 'text-projector-muted' : 'text-projector-called';
  const sets = decided ? match.sets.map((s, index) => ({ key: index, a: s.pointsA, b: s.pointsB })) : [];
  const history = sets.length > 0 && (
    <span className="tv-playoff-sets flex flex-wrap justify-end gap-x-3 font-mono font-extrabold tabular-nums">
      {sets.map((s) => <span key={s.key}>{s.a}{t('projector.colon')}{s.b}</span>)}
    </span>
  );
  const row = (slot: Slot) => {
    const player = slot === 'A' ? match.playerA : match.playerB;
    const won = decided && player !== null && player.id === match.winnerId;
    const lost = decided && !won;
    const setsWon = score ? (score.sets[slot === 'A' ? 0 : 1] ?? 0) : slot === 'A' ? match.setsWonA : match.setsWonB;
    const serving = score?.server === slot;
    const name = player?.name ?? td('match.unknownPlayer');
    return (
      <div className="tv-playoff-row flex min-h-0 flex-1 items-center justify-between gap-2" data-slot={slot}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {inPlay && (
            <span className={`tv-playoff-serve shrink-0 rounded-full ${serving ? 'bg-projector-accent' : 'bg-transparent'}`}>
              {serving && <span className="sr-only">{t('table.row.serving')}</span>}
            </span>
          )}
          <span className="tv-playoff-name-box min-w-0 flex-1">
            <span
              className={`tv-playoff-name block font-projector font-extrabold tracking-[0.01em] ${player === null ? 'text-projector-faint' : lost ? 'text-projector-muted' : 'text-projector-text'}`}
              style={{ '--name-length': nameLength(name, compact ? 1 : 2) } as CSSProperties}
            >
              {name}
            </span>
            {bye[slot] && player && <span className="tv-playoff-bye block font-extrabold uppercase text-projector-faint">{td('playoffs.bye')}</span>}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2 font-projector font-extrabold tabular-nums">
          {score ? (
            <>
              <span className="tv-playoff-won text-center text-projector-figure">{setsWon}</span>
              <span className="tv-playoff-points flex items-center justify-center rounded-lg border-2 border-projector-score-line bg-projector-score text-projector-on-score">{score.points[slot === 'A' ? 0 : 1] ?? 0}</span>
            </>
          ) : (
            <span
              className={`tv-playoff-points flex items-center justify-center rounded-lg border-2 ${won ? 'border-projector-accent bg-projector-accent text-projector-on-accent' : 'border-projector-match-line bg-projector-score-idle text-projector-text'}`}
            >
              {setsWon ?? td('match.noScore')}
            </span>
          )}
        </div>
      </div>
    );
  };
  return (
    <article
      className={`tv-playoff-match flex min-w-0 overflow-hidden rounded-xl border-[3px] bg-projector-card ${final ? 'border-projector-accent' : inPlay ? 'border-projector-live' : 'border-projector-match-line'}`}
      data-match-id={match.id}
      data-status={match.status}
      data-compact={compact}
      aria-label={t('playoff.match', { round, a: match.playerA?.name ?? td('match.unknownPlayer'), b: match.playerB?.name ?? td('match.unknownPlayer') })}
    >
      {table && (
        <div className="tv-playoff-table flex shrink-0 flex-col items-center justify-center bg-projector-accent text-projector-on-accent" style={{ '--label-length': Math.max(1, label.length) } as CSSProperties}>
          <span className="font-projector text-sm font-extrabold uppercase leading-none tracking-[0.12em] min-[1600px]:text-lg">{t('projector.table')}</span>
          <span className="tv-playoff-table-number max-w-full text-center font-projector font-extrabold tabular-nums tracking-tight">{label}</span>
          {score && (
            <span className="mt-1 rounded bg-projector-on-accent px-1.5 py-0.5 text-xs font-extrabold leading-none text-projector-set-badge min-[1600px]:text-sm">{t('projector.set', { index: score.setIndex + 1 })}</span>
          )}
        </div>
      )}
      <div className={`flex min-w-0 flex-1 flex-col justify-between ${compact ? 'px-2.5 py-0.5 min-[1600px]:px-3.5 min-[1600px]:py-1' : 'px-3.5 py-1.5 min-[1600px]:px-5 min-[1600px]:py-2'}`}>
        {!compact && (
          <div className="mb-1 flex shrink-0 flex-wrap items-center justify-between gap-x-3 font-projector text-lg font-extrabold uppercase leading-none tracking-[0.05em] min-[1600px]:text-2xl">
            <span className="flex flex-wrap items-center gap-x-2">
              <span className={final ? 'text-projector-accent-text' : 'text-projector-text'}>{round}</span>
              <span aria-hidden="true" className="text-projector-separator">{t('separator')}</span>
              <span className={statusColour}>{status}</span>
            </span>
            {history ? <span className="text-sm tracking-normal text-projector-text min-[1600px]:text-lg">{history}</span> : <span className="ml-auto text-projector-muted">{score ? t('playoff.setsAndPoints') : t('table.sets')}</span>}
          </div>
        )}
        <div className="flex min-h-0 flex-1 flex-col">
          {row('A')}
          <div className="my-0.5 h-[2px] w-full shrink-0 bg-projector-divider" />
          {row('B')}
        </div>
        {compact && (decided || inPlay || match.called) && (
          <div className="flex shrink-0 items-center justify-between gap-3 pt-0.5 text-xs font-extrabold leading-none text-projector-text min-[1600px]:text-base">
            <span className={`font-projector uppercase tracking-wider ${statusColour}`}>{status}</span>
            {history}
          </div>
        )}
      </div>
    </article>
  );
}

/** The lines from the matches on the left to those their winners go to; the accent once the winner is known. */
function Lines({ part }: { part: PlayoffPart }) {
  const at = (index: number, count: number) => ((index + 0.5) * 400) / count;
  // On the last page the final has the third-place match under it, so it stands in the upper half.
  const rows = part.finals ? 2 : part.right.length;
  return (
    <svg aria-hidden="true" viewBox="0 0 60 400" preserveAspectRatio="none" className="tv-playoff-lines">
      {part.left.map(({ match }, index) => {
        const target = part.right.findIndex((p) => p.match.id === match.nextMatchId);
        if (target < 0) return null;
        return (
          <path
            key={match.id}
            d={`M0 ${at(index, part.left.length)}H30V${at(target, rows)}H60`}
            fill="none"
            className={isDecided(match) ? 'stroke-projector-figure' : 'stroke-projector-match-line'}
            strokeWidth="5"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
}

function Podium({ division }: { division: PublicBracketDivision }) {
  const { t } = useTranslation('dashboard');
  return (
    <section className="tv-playoff-podium flex flex-col gap-1.5" aria-label={t('playoffs.podium.title')}>
      <h2 className="tv-playoff-heading text-projector-text">{t('playoffs.podium.title')}</h2>
      <ol className="m-0 grid flex-1 list-none gap-2.5 p-0">
        {podium(division).map(({ place, player }) => (
          <li key={place} data-place={place} className={`flex overflow-hidden rounded-xl border-[3px] bg-projector-card ${place === 1 ? 'border-projector-accent' : 'border-projector-match-line'}`}>
            <span aria-hidden="true" className="tv-playoff-place flex shrink-0 items-center justify-center font-projector font-extrabold leading-none tabular-nums">{place}</span>
            <span className="sr-only">{t(`playoffs.podium.place${place}`)}</span>
            <span className="tv-playoff-name-box flex min-w-0 flex-1 items-center px-3">
              <span
                className={`tv-playoff-name font-projector font-extrabold ${player ? 'text-projector-text' : 'text-projector-faint'}`}
                style={{ '--name-length': nameLength(player?.name ?? t('playoffs.podium.open'), 2) } as CSSProperties}
              >
                {player?.name ?? t('playoffs.podium.open')}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * The bracket's page in the projector mode (DSH-007 item 18), in the style of the owner's second design "Choppa TV mode 2
 * — playoff": the matches of the round being played as large scoreboards, the matches their winners go to, a small map of
 * the whole bracket with the part on screen framed, and the podium on the last page. `playoff-parts.ts` says what a page
 * holds. Real, live data, public names only, and nothing on it can be pressed.
 */
export function ProjectorPlayoff({ division, parts, index, live }: { division: PublicBracketDivision; parts: PlayoffParts; index: number; live: Map<string, LiveScore> }) {
  const { t } = useTranslation('tv');
  const { t: td } = useTranslation('dashboard');
  const { layout } = parts;
  const shown = Math.min(index, parts.parts.length - 1);
  const part = parts.parts[shown]!;
  const labelOf = useRoundLabel(Math.max(...layout.columns));
  const third = part.finals ? division.thirdPlace : null;
  const round = part.left[0]?.match.round ?? part.right[0]!.match.round;
  const inRound = layout.matches.filter((p) => p.match.round === round).sort((a, b) => a.centre - b.centre);
  const first = inRound.findIndex((p) => p.match.id === part.left[0]?.match.id);
  const nextRound = part.right[0]?.match.round;
  const card = ({ match, bye }: PlacedPlayoffMatch, compact: boolean, final = false) => (
    <PlayoffMatch key={match.id} match={match} bye={bye} live={live.get(match.id)} round={labelOf(match.round)} compact={compact} final={final} />
  );
  const map = layout.columns.length > 2;
  return (
    <section className="tv-playoff" data-division-id={division.id} data-part={shown} data-finals={part.finals} data-lone={part.left.length === 0}>
      {part.left.length > 0 && (
        <>
          <section className="tv-playoff-column" aria-label={labelOf(round)}>
            <h2 className="tv-playoff-heading">
              {labelOf(round)}
              {part.left.length < inRound.length && !part.ahead && (
                <span className="ml-3 text-projector-text">{t('playoff.range', { from: first + 1, to: first + part.left.length, total: inRound.length })}</span>
              )}
            </h2>
            <div className="tv-playoff-matches" data-count={part.left.length}>{part.left.map((p) => card(p, part.left.length > 2))}</div>
          </section>
          <Lines part={part} />
        </>
      )}
      <section className="tv-playoff-column tv-playoff-next" aria-label={nextRound === undefined ? undefined : labelOf(nextRound)}>
        <h2 className="tv-playoff-heading">
          {nextRound !== undefined && labelOf(nextRound)}
          {third && ` ${t('playoff.and')} ${t('table.stage.thirdPlace').toLocaleLowerCase('sk')}`}
        </h2>
        <div className="tv-playoff-matches" data-count={part.finals ? 2 : part.right.length}>
          {part.right.map((p) => card(p, part.right.length > 2, part.finals))}
          {third && <PlayoffMatch match={third} bye={{ A: false, B: false }} live={live.get(third.id)} round={td('playoffs.thirdPlace')} compact={false} />}
        </div>
      </section>
      {(map || part.finals) && (
        <aside className="tv-playoff-side">
          {map && <PlayoffMap parts={parts} index={shown} label={labelOf(round)} compact={part.finals} />}
          {part.finals && <Podium division={division} />}
        </aside>
      )}
    </section>
  );
}
