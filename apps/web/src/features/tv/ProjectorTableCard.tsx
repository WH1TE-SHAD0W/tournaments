import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TimerReset } from 'lucide-react';
import type { LiveScore } from '@/lib/live';
import { formatElapsed } from '../referee/server-clock';
import { PlayerMarks } from '../dashboard/PlayerMarks';
import { marksOf } from '../dashboard/player-marks';
import type { Side, TvSetColumn } from './scoreboard';
import { useStageText } from './stage-text';
import { tvMatchModel, tvTableQueue } from './table-model';
import type { PublicTable } from './tv-api';
import { TvRowLabel } from './TvRowLabel';
import { useFitText } from './useFitText';

/** How many of the table's next games the projector's card lists, as in its design. */
export const PROJECTOR_NEXT_GAMES = 2;

/** How many cards share the screen (2, 4 or 6): the sizes of each, by the card's own size, are in tv-projector.css. */
export type ProjectorDensity = 2 | 4 | 6;

type Current = NonNullable<PublicTable['current']>;

/**
 * How many next games fit under the card at a readable size (#1726): two, one under a score on the smallest cards, and one
 * less while the band of a time-out, which lasts a minute, takes their room.
 */
function projectorGames(density: ProjectorDensity, state: string): number {
  const games = density === 6 && ['in_play', 'timeout', 'finished'].includes(state) ? 1 : PROJECTOR_NEXT_GAMES;
  return state === 'timeout' ? games - 1 : games;
}

/** The card's frame: the status line, the table's giant number beside the names and the score, the time line and the next games. */
function Card({
  table,
  state,
  density,
  format,
  head,
  foot,
  children,
}: {
  table: PublicTable;
  state: string;
  density: ProjectorDensity;
  format?: string | null;
  head?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation('tv');
  const stageText = useStageText();
  const { next } = tvTableQueue(table);
  const games = next.slice(0, projectorGames(density, state));
  const ref = useRef<HTMLElement>(null);
  useFitText(ref);
  return (
    <article
      ref={ref}
      className="tv-wall-card rounded-xl border-2 border-projector-card-line bg-projector-card text-left"
      data-table-id={table.id}
      data-state={state}
      data-density={density}
      aria-label={t('table.label', { label: table.label })}
    >
      <div className="tv-wall-body font-projector font-extrabold text-projector-text">
        {head && <div className="tv-wall-line tv-wall-head">{head}</div>}
        <div className="tv-wall-main">
          <div
            className="tv-wall-number bg-projector-accent text-projector-on-accent"
            aria-hidden="true"
            style={{ '--label-fit': /^\d{1,2}$/.test(table.label) ? 0.96 : 1.5 / Math.max(1, table.label.length) } as CSSProperties}
          >
            <span className="tv-wall-word uppercase">{t('projector.table')}</span>
            <span className="tv-wall-label font-projector tabular-nums">{table.label}</span>
            {format && <span className="tv-wall-word uppercase">{format}</span>}
          </div>
          <div className="tv-wall-rows">{children}</div>
        </div>
        {foot}
        {table.status !== 'out_of_service' && projectorGames(density, state) > 0 && (
          <section className="tv-wall-queue border-t-2 border-projector-queue-line bg-projector-queue" aria-label={t('table.next.title')}>
            {games.length === 0 && <div>{t('projector.queueEmpty')}</div>}
            {games.map((item, index) => {
              const stage = stageText(item.stage);
              return (
                <div key={item.matchId} className="tv-wall-game" data-match-id={item.matchId}>
                  <span className="shrink-0 tabular-nums text-projector-accent-text">{String(index + 1).padStart(2, '0')}</span>
                  <div className="tv-wall-queue-players min-w-0 break-words">
                    {item.playerA ?? t('table.unknownPlayer')} <span className="text-projector-accent-text">{t('table.next.versus')}</span>{' '}
                    {item.playerB ?? t('table.unknownPlayer')}
                    {stage && <> <Dot /> <span className="whitespace-nowrap">{stage}</span></>}
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </article>
  );
}

function Dot() {
  const { t } = useTranslation('tv');
  return <span aria-hidden="true" className="text-projector-muted">{t('separator')}</span>;
}

/** The two players' rows with the divider between them. */
function Rows({ children: [first, second] }: { children: [ReactNode, ReactNode] }) {
  return (
    <>
      {first}
      <div className="h-[2px] shrink-0 bg-projector-divider" />
      {second}
    </>
  );
}

/** A text as large as its box holds (`useFitText`), between the sizes that tv-projector.css gives its `kind`. */
function FitText({ kind, children }: { kind: 'player' | 'free' | 'timeout'; children: ReactNode }) {
  return (
    <div className="tv-wall-fit" data-fit={kind}>
      <span className={`tv-wall-fit-text tv-wall-${kind}`}>{children}</span>
    </div>
  );
}

/** A finished set's points in the order of the rows, the winner's in the accent ("11:7"). */
function FinishedSet({ column, sides }: { column: TvSetColumn; sides: [Side, Side] }) {
  const { t } = useTranslation('tv');
  const [top, bottom] = sides.map((side) => (
    <span key={side} className={column.winner === side ? 'text-projector-accent-text' : undefined}>
      {column.points[side === 'A' ? 0 : 1] ?? t('table.row.missing')}
    </span>
  ));
  return (
    <span className="tv-wall-set whitespace-nowrap" data-set-index={column.index}>
      {top}{t('projector.colon')}{bottom}
    </span>
  );
}

/** The match on the table: who plays, the sets won and the points of the set in play as large as the design has them. */
function MatchCard({
  table,
  current,
  live,
  now,
  density,
  showTimeoutIcon,
}: {
  table: PublicTable;
  current: Current;
  live: LiveScore | undefined;
  now: number | undefined;
  density: ProjectorDensity;
  showTimeoutIcon: boolean;
}) {
  const { t } = useTranslation('tv');
  const stage = useStageText()(current.stage);
  const { score, sides, format, finished, columns, serving, running, setElapsed, matchElapsed, timeoutLeft, timeoutSide } = tvMatchModel(current, live, now);
  // The large figure is the set in play's points or, once over, the last set's; the sets before it stand in the time line.
  const shown = columns[columns.length - 1];
  const before = columns.slice(0, -1);
  const timeout = timeoutLeft !== null;
  const nameOf = (side: Side) => (side === 'A' ? current.playerA : current.playerB) ?? t('table.unknownPlayer');
  const elapsed = (ms: number | null) => (ms === null ? t('table.duration.unknown') : formatElapsed(ms));
  const [status, statusColour] = timeout
    ? [t('table.timeout.title'), 'text-projector-called']
    : finished
      ? [t('table.status.finished'), 'text-projector-text']
      : [t('table.status.inPlay'), 'text-projector-live'];
  const row = (side: Side) => {
    const sets = score.sets[side === 'A' ? 0 : 1] ?? 0;
    return (
      <div className="tv-wall-row" data-side={side}>
        <FitText kind="player">
          {nameOf(side)}
          <PlayerMarks marks={marksOf(current, side)} showTimeout={showTimeoutIcon} />
        </FitText>
        <div className="tv-wall-sets-cell" aria-hidden="true">
          {serving === side && <span className="tv-wall-serve rounded-full bg-projector-accent" />}
          <span className="tv-wall-sets font-projector tabular-nums text-projector-figure">{sets}</span>
        </div>
        <span
          className={`tv-wall-points font-projector rounded-lg border-2 tabular-nums ${
            finished ? 'border-transparent text-projector-text' : 'border-projector-score-line bg-projector-score text-projector-on-score'
          }`}
          aria-hidden="true"
        >
          {shown?.points[side === 'A' ? 0 : 1] ?? t('table.row.missing')}
        </span>
        <TvRowLabel side={side} sets={sets} columns={columns} serving={serving === side} />
      </div>
    );
  };
  return (
    <Card
      table={table}
      state={timeout ? 'timeout' : finished ? 'finished' : 'in_play'}
      density={density}
      format={format && t(`projector.of${format}`)}
      head={
        <>
          {stage && <><span className="text-projector-accent-text">{stage}</span><Dot /></>}
          {format && <span className="sr-only">{t(`table.bestOf${format}`)}</span>}
          <span className={`whitespace-nowrap ${statusColour}`}>{status}</span>
          <Dot />
          <span className="min-w-0 break-words">{t('projector.referee', { name: current.refereeName ?? t('table.noReferee') })}</span>
        </>
      }
      foot={
        <>
          {timeout && (
            <div
              className="tv-wall-timeout-band rounded-lg border-2 border-projector-accent"
              role="timer"
              aria-label={
                timeoutSide
                  ? t('table.timeout.viewLabel', { name: nameOf(timeoutSide), left: formatElapsed(timeoutLeft) })
                  : t('table.timeout.label', { left: formatElapsed(timeoutLeft) })
              }
            >
              <TimerReset aria-hidden="true" className="shrink-0 text-projector-accent-text" />
              <FitText kind="timeout">{timeoutSide && nameOf(timeoutSide)}</FitText>
              <strong className="tv-wall-countdown shrink-0 tabular-nums text-projector-figure">{formatElapsed(timeoutLeft)}</strong>
            </div>
          )}
          {(running || before.length > 0) && (
            <div className="tv-wall-line tv-wall-times tabular-nums">
              {running && (
                <span className="whitespace-nowrap">
                  {t('projector.set', { index: shown?.index ?? 1 })} <strong className="tv-wall-set-time">{elapsed(setElapsed)}</strong> <Dot />{' '}
                  {t('projector.matchTime')} <strong className="tv-wall-match-time">{elapsed(matchElapsed)}</strong>
                </span>
              )}
              {before.length > 0 && (
                <span className="tv-wall-finished" aria-hidden="true">
                  {before.map((column) => <FinishedSet key={column.index} column={column} sides={sides} />)}
                </span>
              )}
            </div>
          )}
        </>
      }
    >
      <Rows>{[row(sides[0]), row(sides[1])]}</Rows>
    </Card>
  );
}

/**
 * One table in the projector mode (DSH-007 item 18), in the style of the owner's design "Choppa — Práve pri stole": the
 * table's number, the names and the score are what reads from across the hall. The facts are those of `TvTableCard`
 * (item 2, `table-model.ts`): the finished sets' points stand in the time line, and a time-out, which the design does not
 * draw, is a band under the names with who took it and the countdown.
 */
export function ProjectorTableCard({
  table,
  live,
  now,
  density,
  showTimeoutIcon = true,
}: {
  table: PublicTable;
  live: LiveScore | undefined;
  /** The TV's clock in server time (ms); without it no countdown and no running time is shown. */
  now?: number;
  density: ProjectorDensity;
  /** ADM-002 item 1: whether the used-timeout icon shows. */
  showTimeoutIcon?: boolean;
}) {
  const { t } = useTranslation('tv');
  const stageText = useStageText();
  if (table.current) {
    return <MatchCard table={table} current={table.current} live={live} now={now} density={density} showTimeoutIcon={showTimeoutIcon} />;
  }
  const { called } = tvTableQueue(table);
  if (called) {
    const stage = stageText(called.stage);
    const name = (player: string | null) => <div className="tv-wall-row"><FitText kind="player">{player ?? t('table.unknownPlayer')}</FitText></div>;
    return (
      <Card
        table={table}
        state="called"
        density={density}
        head={
          <>
            {stage && <><span className="text-projector-accent-text">{stage}</span><Dot /></>}
            <span className="text-projector-called">{t('table.status.called')}</span>
          </>
        }
      >
        <Rows>{[name(called.playerA), name(called.playerB)]}</Rows>
      </Card>
    );
  }
  return (
    <Card table={table} state={table.status} density={density}>
      <div className="tv-wall-row">
        <FitText kind="free">{table.status === 'out_of_service' ? t('table.outOfService') : t('table.free')}</FitText>
      </div>
    </Card>
  );
}
