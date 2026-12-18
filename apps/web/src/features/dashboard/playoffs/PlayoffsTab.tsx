import './playoffs.css';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Trophy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { liveKeys, type LiveScore } from '@/lib/live';
import { tableDisplay } from '@/features/player/player-model';
import { usePublicLive } from '../usePublicLive';
import { fetchBracket, type PublicBracketDivision, type PublicBracketMatch } from './bracket-api';
import { layoutBracket, roundName, type PlacedMatch, type Slot } from './bracket-layout';
import { finalistPaths } from './bracket-paths';

/** Pixel sizes of the diagram: one layout unit, a card, a column and the gap the connectors run in. */
export const BRACKET_UNIT = 124;
export const BRACKET_CARD = 108;
export const BRACKET_COLUMN = 224;
export const BRACKET_GAP = 44;

const FINAL = new Set(['completed', 'walkover', 'retired']);
const columnX = (column: number) => column * (BRACKET_COLUMN + BRACKET_GAP);
/** Where a connector meets its target card: at the row of the slot it fills. */
const slotOffset = (slot: Slot) => (slot === 'A' ? -1 : 1) * BRACKET_CARD * 0.17;

/**
 * The Playoffs tab (DSH-005 items 1 and 3), from the prototype's `PlayoffsView`: its head, match cards
 * (`bracket-match`, `bracket-player`) and note, laid out as the spec asks instead of the prototype's grid. One
 * diagram per division with a confirmed bracket: rounds as columns, connector lines from each match to the match
 * its winner goes to, and the third-place match under the final. Live (DSH-001 item 2): the bracket query sits under
 * `liveKeys.bracket()`, so a bracket or stage refresh reads it again; score taps move the sets of a match in play,
 * and any other table change reads it again. Public fields only: full names and results, never age or sex.
 *
 * Item 2: the match in play is highlighted as the prototype's `bracket-match-live` with its `NAŽIVO` label and pulse,
 * and each finalist's path to the final (`bracket-paths.ts`) is highlighted on its cards and connector lines. Neither
 * relies on colour alone: the live match carries the `NAŽIVO` text, and each finalist's row on the path carries a
 * trophy icon with a spoken label.
 */
export function PlayoffsTab() {
  const { t } = useTranslation('dashboard');
  const bracket = useQuery({
    queryKey: liveKeys.bracket(),
    queryFn: ({ signal }) => fetchBracket(signal),
  });
  const { refetch } = bracket;
  const live = usePublicLive(() => void refetch({ cancelRefetch: false }));

  if (bracket.isPending) {
    return <p className="tab-state" role="status">{t('playoffs.loading')}</p>;
  }
  if (bracket.isError && !bracket.data) {
    return (
      <div className="tab-state tab-error" role="alert">
        <CircleAlert aria-hidden="true" />
        <strong>{t('playoffs.error')}</strong>
        <button type="button" className="outline-action" onClick={() => void bracket.refetch()}>
          {t('playoffs.retry')}
        </button>
      </div>
    );
  }
  const drawn = bracket.data.divisions.filter((d) => d.rounds.some((r) => r.matches.length > 0));
  if (drawn.length === 0) {
    return (
      <div className="tab-state" role="status">
        <span className="coming-soon-icon" aria-hidden="true"><Trophy /></span>
        <strong>{t('playoffs.empty')}</strong>
        <span>{t('playoffs.emptyText')}</span>
      </div>
    );
  }
  return (
    <div className="playoffs-list">
      {drawn.map((division) => (
        <DivisionBracket key={division.id} division={division} live={live} />
      ))}
      <div className="bracket-note">
        <Trophy aria-hidden="true" />
        {t('playoffs.note')}
      </div>
    </div>
  );
}

/** One division's bracket diagram; the Playoffs tab draws one per division and the TV shows one at a time (DSH-007 item 4). */
export function DivisionBracket({ division, live }: { division: PublicBracketDivision; live: Map<string, LiveScore> }) {
  const { t } = useTranslation('dashboard');
  const rounds = division.rounds.filter((r) => r.matches.length > 0);
  const layout = layoutBracket(rounds);
  const paths = finalistPaths(rounds);
  const lastRound = Math.max(...layout.columns);
  const headingId = `bracket-${division.id}`;
  const width = columnX(layout.columns.length - 1) + BRACKET_COLUMN;
  const height = layout.height * BRACKET_UNIT;
  const label = (round: number) => {
    const name = roundName(round, lastRound);
    return name === 'round' ? t('playoffs.round.round', { round }) : t(`playoffs.round.${name}`);
  };
  return (
    <section className="playoffs-view" aria-labelledby={headingId} data-division-id={division.id}>
      <div className="bracket-head">
        <div>
          <span className="division-tag">{division.name}</span>
          <h3 id={headingId}>{t('playoffs.title')}</h3>
        </div>
        <span className="eyebrow">{t('playoffs.eyebrow')}</span>
      </div>
      <div className="bracket-scroll">
        <div className="bracket-board" style={{ width }}>
          <div className="bracket-columns">
            {layout.columns.map((round, column) => (
              <div
                key={round}
                className="bracket-column"
                role="group"
                aria-label={label(round)}
                data-round={round}
                style={{ left: columnX(column), width: BRACKET_COLUMN }}
              >
                <span className="bracket-round-name" aria-hidden="true">{label(round)}</span>
              </div>
            ))}
          </div>
          <div className="bracket-canvas" style={{ height }}>
            <svg className="bracket-lines" width={width} height={height} aria-hidden="true">
              {layout.connectors.map((c) => {
                const x1 = columnX(c.fromColumn) + BRACKET_COLUMN;
                const x2 = columnX(c.toColumn);
                const xm = x2 - BRACKET_GAP / 2;
                const y1 = c.fromCentre * BRACKET_UNIT;
                const y2 = c.toCentre * BRACKET_UNIT + slotOffset(c.slot);
                const onPath = paths.connectors.has(`${c.from}>${c.to}`);
                return (
                  <path
                    key={`${c.from}-${c.to}`}
                    className={onPath ? 'bracket-path' : undefined}
                    data-from={c.from}
                    data-to={c.to}
                    data-slot={c.slot}
                    d={`M${x1} ${y1}H${xm}V${y2}H${x2}`}
                  />
                );
              })}
            </svg>
            {layout.matches.map((placed) => (
              <BracketMatch
                key={placed.match.id}
                placed={placed}
                live={live.get(placed.match.id)}
                round={label(placed.match.round)}
                path={paths.rows.get(placed.match.id)}
                style={{
                  left: columnX(placed.column),
                  top: placed.centre * BRACKET_UNIT - BRACKET_CARD / 2,
                  width: BRACKET_COLUMN,
                  height: BRACKET_CARD,
                }}
              />
            ))}
          </div>
          {division.thirdPlace && (
            <div className="bracket-third" style={{ marginLeft: columnX(layout.columns.length - 1), width: BRACKET_COLUMN }}>
              <span className="bracket-round-name">{t('playoffs.thirdPlace')}</span>
              <BracketMatch
                placed={{ match: division.thirdPlace, column: layout.columns.length - 1, centre: 0, bye: { A: false, B: false } }}
                live={live.get(division.thirdPlace.id)}
                round={t('playoffs.thirdPlace')}
                third
                style={{ height: BRACKET_CARD }}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function BracketMatch({
  placed,
  live,
  round,
  third = false,
  path,
  style,
}: {
  placed: PlacedMatch;
  live: LiveScore | undefined;
  round: string;
  third?: boolean;
  /** The slots of this match that hold a finalist on their path to the final. */
  path?: ReadonlySet<Slot>;
  style: React.CSSProperties;
}) {
  const { t } = useTranslation('dashboard');
  const { match, bye } = placed;
  const table = tableDisplay(match.tableLabel);
  const inPlay = match.status === 'in_play';
  const liveSets = inPlay && live?.match === match.id ? live.sets : null;
  const score = (slot: Slot) => {
    if (liveSets) return liveSets[slot === 'A' ? 0 : 1];
    const won = slot === 'A' ? match.setsWonA : match.setsWonB;
    return won ?? t('match.noScore');
  };
  const winner = (player: PublicBracketMatch['playerA']) =>
    FINAL.has(match.status) && player !== null && player.id === match.winnerId;
  const row = (slot: Slot) => {
    const player = slot === 'A' ? match.playerA : match.playerB;
    const finalist = path?.has(slot) === true && player !== null;
    return (
      <div
        className={`bracket-player${winner(player) ? ' bracket-winner' : ''}${finalist ? ' bracket-finalist' : ''}`}
        data-slot={slot}
      >
        <span>
          {finalist && (
            <span className="bracket-path-mark" title={t('playoffs.finalistPath')}>
              <Trophy aria-hidden="true" />
              <span className="sr-only">{t('playoffs.finalistPath')}</span>
            </span>
          )}
          {player?.name ?? t('match.unknownPlayer')}
          {bye[slot] && player && <em className="bracket-bye">{t('playoffs.bye')}</em>}
        </span>
        <strong>{score(slot)}</strong>
      </div>
    );
  };
  return (
    <article
      className={`bracket-match${third ? ' bracket-match-third' : ''}${inPlay ? ' bracket-match-live' : ''}${path?.size ? ' bracket-match-path' : ''}`}
      data-match-id={match.id}
      data-status={match.status}
      data-live={inPlay || undefined}
      data-path={path?.size ? true : undefined}
      aria-label={round}
      style={style}
    >
      <div className="bracket-match-head">
        <span>
          {table ? (table.hasWord ? table.text.toUpperCase() : t('match.table', { label: table.text })) : ''}
        </span>
        {inPlay ? (
          <span className="bracket-live-label">
            <span className="live-pulse" aria-hidden="true" />
            {t('header.live')}
          </span>
        ) : (
          match.status !== 'scheduled' && <span>{t(`match.status.${match.status}`)}</span>
        )}
      </div>
      {row('A')}
      {row('B')}
    </article>
  );
}
