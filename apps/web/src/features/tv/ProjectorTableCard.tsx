import type { CSSProperties, ReactNode } from 'react';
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

/** How many of the table's next games the projector's card lists, as in its design. */
export const PROJECTOR_NEXT_GAMES = 2;

/** The design's three card sizes, its larger step from 1600 px so a 1280×720 projector needs no scaling down, by how many cards share the screen (2, 4 or 6). */
export type ProjectorDensity = 2 | 4 | 6;

type Current = NonNullable<PublicTable['current']>;
type Sizes = Record<ProjectorDensity, string>;

const NUMBER_BLOCK: Sizes = { 2: 'w-[128px] min-[1600px]:w-[164px]', 4: 'w-[92px] min-[1600px]:w-[122px]', 6: 'w-[70px] min-[1600px]:w-[88px]' };
const NUMBER_TEXT: Sizes = { 2: '[--number:7.25rem] min-[1600px]:[--number:9.75rem]', 4: '[--number:5.25rem] min-[1600px]:[--number:6.85rem]', 6: '[--number:3.75rem] min-[1600px]:[--number:4.85rem]' };
const TABLE_WORD: Sizes = { 2: 'text-base min-[1600px]:text-lg', 4: 'text-xs min-[1600px]:text-sm', 6: 'text-[10px] min-[1600px]:text-xs' };
const PLAYER_TEXT: Sizes = {
  2: 'text-[clamp(2.25rem,3.4vw,4rem)] leading-[1.02]',
  4: 'text-[clamp(1.65rem,2.35vw,2.85rem)] leading-[1.03]',
  6: 'text-[clamp(1.2rem,1.6vw,1.95rem)] leading-[1.05]',
};
// The figures keep the design's size; the points' columns are wider than its condensed typeface needed.
const SETS_COL: Sizes = { 2: 'w-[4.75rem] min-[1600px]:w-[6.25rem]', 4: 'w-[3.5rem] min-[1600px]:w-[4.75rem]', 6: 'w-[2.6rem] min-[1600px]:w-[3.4rem]' };
const POINTS_COL: Sizes = { 2: 'w-[7.75rem] min-[1600px]:w-[10.5rem]', 4: 'w-[5.75rem] min-[1600px]:w-[7.75rem]', 6: 'w-[4rem] min-[1600px]:w-[5.5rem]' };
const SETS_TEXT: Sizes = { 2: 'text-[4.75rem] min-[1600px]:text-[6.5rem]', 4: 'text-[3.5rem] min-[1600px]:text-[4.85rem]', 6: 'text-[2.45rem] min-[1600px]:text-[3.35rem]' };
const POINTS_TEXT: Sizes = { 2: 'text-[5.5rem] min-[1600px]:text-[7.5rem]', 4: 'text-[4rem] min-[1600px]:text-[5.5rem]', 6: 'text-[2.75rem] min-[1600px]:text-[3.85rem]' };
const SERVE_DOT: Sizes = { 2: 'h-4 w-4 min-[1600px]:h-5 min-[1600px]:w-5', 4: 'h-3 w-3 min-[1600px]:h-4 min-[1600px]:w-4', 6: 'h-2.5 w-2.5 min-[1600px]:h-3 min-[1600px]:w-3' };
const META_TEXT: Sizes = { 2: 'text-base min-[1600px]:text-xl', 4: 'text-xs min-[1600px]:text-base', 6: 'text-[11px] min-[1600px]:text-sm' };
const QUEUE_TEXT: Sizes = { 2: 'text-lg min-[1600px]:text-[1.45rem]', 4: 'text-sm min-[1600px]:text-[1.12rem]', 6: 'text-xs min-[1600px]:text-[0.92rem]' };
const QUEUE_INDEX: Sizes = { 2: 'text-lg min-[1600px]:text-2xl w-9', 4: 'text-sm min-[1600px]:text-lg w-7', 6: 'text-xs min-[1600px]:text-sm w-6' };
const BODY_PADDING: Sizes = { 2: 'px-5 py-2.5 min-[1600px]:px-6 min-[1600px]:py-3', 4: 'px-3.5 py-2 min-[1600px]:px-4 min-[1600px]:py-2.5', 6: 'px-2.5 py-1.5 min-[1600px]:px-3.5 min-[1600px]:py-2' };
const QUEUE_PADDING: Sizes = { 2: 'px-5 py-2.5 min-[1600px]:px-6 min-[1600px]:py-3', 4: 'px-3.5 py-1.5 min-[1600px]:px-4 min-[1600px]:py-2', 6: 'px-2.5 py-1.5 min-[1600px]:px-3.5 min-[1600px]:py-1.5' };

/** The card's frame: the table's giant number on the left, the body beside it and the next games in a band below. */
function Card({
  table,
  state,
  density,
  format,
  children,
}: {
  table: PublicTable;
  state: string;
  density: ProjectorDensity;
  format?: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation('tv');
  const stageText = useStageText();
  const { next } = tvTableQueue(table);
  return (
    <article
      className="tv-wall-card relative flex h-full w-full min-w-0 flex-col overflow-hidden rounded-xl border-2 border-projector-card-line bg-projector-card text-left"
      data-table-id={table.id}
      data-state={state}
      data-density={density}
      aria-label={t('table.label', { label: table.label })}
    >
      <div className="flex min-h-0 flex-1 items-stretch">
        <div
          className={`tv-wall-number flex shrink-0 flex-col items-center justify-center bg-projector-accent text-projector-on-accent ${NUMBER_BLOCK[density]} ${NUMBER_TEXT[density]}`}
          aria-hidden="true"
          style={{ '--label-length': Math.max(1, table.label.length) } as CSSProperties}
        >
          <span className={`font-extrabold uppercase leading-none tracking-[0.14em] ${TABLE_WORD[density]}`}>{t('projector.table')}</span>
          <span className="tv-wall-label mt-1 font-projector max-w-full text-center font-extrabold leading-[0.9] tracking-tight tabular-nums">{table.label}</span>
          {format && <span className="mt-2 font-mono text-[10px] font-extrabold uppercase tracking-wider min-[1600px]:text-xs">{format}</span>}
        </div>
        <div className={`flex min-w-0 flex-1 flex-col justify-between ${BODY_PADDING[density]}`}>{children}</div>
      </div>
      {table.status !== 'out_of_service' && (
        <section
          className={`tv-wall-queue shrink-0 border-t-2 border-projector-queue-line bg-projector-queue ${QUEUE_PADDING[density]} ${QUEUE_TEXT[density]}`}
          aria-label={t('table.next.title')}
        >
          {next.length === 0 ? (
            <div className="font-semibold text-projector-muted">{t('projector.queueEmpty')}</div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {next.slice(0, PROJECTOR_NEXT_GAMES).map((item, index) => {
                const stage = stageText(item.stage);
                return (
                  <div key={item.matchId} className="flex items-baseline gap-2 leading-tight" data-match-id={item.matchId}>
                    <span className={`shrink-0 font-mono font-extrabold tabular-nums text-projector-accent-text ${QUEUE_INDEX[density]}`}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <div className="tv-wall-queue-players min-w-0 flex-1 break-words font-bold text-projector-text">
                      {item.playerA ?? t('table.unknownPlayer')} <span className="mx-1 font-semibold text-projector-muted">{t('table.next.versus')}</span>{' '}
                      {item.playerB ?? t('table.unknownPlayer')}
                    </div>
                    {stage && <span className="shrink-0 whitespace-nowrap font-bold text-projector-muted">{stage}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </article>
  );
}

function Dot() {
  const { t } = useTranslation('tv');
  return <span aria-hidden="true" className="text-projector-separator">{t('separator')}</span>;
}

/** The two players' rows with the divider between them. */
function Rows({ children: [first, second] }: { children: [ReactNode, ReactNode] }) {
  return (
    <div className="my-1 flex flex-1 flex-col justify-center">
      {first}
      <div className="my-1 h-[2px] w-full bg-projector-divider" />
      {second}
    </div>
  );
}

function PlayerName({ density, children }: { density: ProjectorDensity; children: ReactNode }) {
  return (
    <span className={`tv-wall-player min-w-0 break-words font-extrabold tracking-[-0.02em] text-projector-text ${PLAYER_TEXT[density]}`}>{children}</span>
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
      ? [t('table.status.finished'), 'text-projector-muted']
      : [t('table.status.inPlay'), 'text-projector-live'];
  const row = (side: Side) => {
    const sets = score.sets[side === 'A' ? 0 : 1] ?? 0;
    return (
      <div className="tv-wall-row flex flex-1 items-center justify-between gap-2.5 py-0.5" data-side={side}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {!finished && (
            <span
              aria-hidden="true"
              className={`shrink-0 rounded-full ${SERVE_DOT[density]} ${serving === side ? 'tv-wall-serve bg-projector-accent' : 'bg-transparent'}`}
            />
          )}
          <PlayerName density={density}>
            {nameOf(side)}
            <PlayerMarks marks={marksOf(current, side)} showTimeout={showTimeoutIcon} />
          </PlayerName>
        </div>
        <div className="flex shrink-0 items-center gap-2 tabular-nums" aria-hidden="true">
          <span className={`tv-wall-sets text-center font-projector font-extrabold leading-none text-projector-figure ${SETS_COL[density]} ${SETS_TEXT[density]}`}>{sets}</span>
          <span
            className={`tv-wall-points font-projector flex items-center justify-center rounded-lg border-2 py-0.5 font-extrabold leading-[0.9] tracking-[-0.04em] ${POINTS_COL[density]} ${POINTS_TEXT[density]} ${
              finished ? 'border-transparent text-projector-text' : 'border-projector-score-line bg-projector-score text-projector-on-score'
            }`}
          >
            {shown?.points[side === 'A' ? 0 : 1] ?? t('table.row.missing')}
          </span>
        </div>
        <TvRowLabel side={side} sets={sets} columns={columns} serving={serving === side} />
      </div>
    );
  };
  return (
    <Card table={table} state={timeout ? 'timeout' : finished ? 'finished' : 'in_play'} density={density} format={format && t(`projector.of${format}`)}>
      <div className="flex items-end justify-between gap-2 leading-tight">
        <div className={`flex min-w-0 flex-wrap items-center gap-x-2 font-extrabold ${META_TEXT[density]}`}>
          {stage && <><span className="text-projector-accent-text">{stage}</span><Dot /></>}
          {format && <span className="sr-only">{t(`table.bestOf${format}`)}</span>}
          <span className={`mr-2 whitespace-nowrap tracking-wide ${statusColour}`}>{status}</span>
          <span className="min-w-0 break-words font-bold text-projector-faint">{t('projector.referee', { name: current.refereeName ?? t('table.noReferee') })}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] font-extrabold uppercase tracking-wider min-[1600px]:text-xs" aria-hidden="true">
          <span className={`text-center text-projector-faint ${SETS_COL[density]}`}>{t('table.sets')}</span>
          <span className={`text-center text-projector-accent-text ${POINTS_COL[density]}`}>{t('projector.set', { index: shown?.index ?? 1 })}</span>
        </div>
      </div>
      <Rows>{[row(sides[0]), row(sides[1])]}</Rows>
      {timeout && (
        <div
          className="tv-wall-timeout mb-1 flex items-center gap-3 rounded-lg border-2 border-projector-accent px-3 py-1 text-projector-text"
          role="timer"
          aria-label={
            timeoutSide
              ? t('table.timeout.viewLabel', { name: nameOf(timeoutSide), left: formatElapsed(timeoutLeft) })
              : t('table.timeout.label', { left: formatElapsed(timeoutLeft) })
          }
        >
          <TimerReset aria-hidden="true" className="h-6 w-6 shrink-0 text-projector-accent-text" />
          <span className={`min-w-0 flex-1 break-words font-extrabold tracking-[-0.02em] ${PLAYER_TEXT[density]}`}>{timeoutSide && nameOf(timeoutSide)}</span>
          <strong className={`shrink-0 font-projector font-extrabold leading-none tabular-nums text-projector-figure ${SETS_TEXT[density]}`}>{formatElapsed(timeoutLeft)}</strong>
        </div>
      )}
      {(running || before.length > 0) && (
        <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 pt-0.5 leading-none text-projector-muted ${META_TEXT[density]}`}>
          {running && (
            <div className="flex items-center gap-2 whitespace-nowrap font-bold">
              <span>
                {t('projector.setTime')} <strong className="tv-wall-set-time font-mono font-extrabold tabular-nums text-projector-text">{elapsed(setElapsed)}</strong>
              </span>
              <Dot />
              <span>
                {t('projector.matchTime')} <strong className="tv-wall-match-time font-mono font-extrabold tabular-nums text-projector-text">{elapsed(matchElapsed)}</strong>
              </span>
            </div>
          )}
          {before.length > 0 && (
            <div className="tv-wall-finished ml-auto flex flex-wrap justify-end gap-x-3 font-mono font-extrabold tabular-nums text-projector-text" aria-hidden="true">
              {before.map((column) => <FinishedSet key={column.index} column={column} sides={sides} />)}
            </div>
          )}
        </div>
      )}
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
    const name = (player: string | null) => (
      <div className="flex flex-1 items-center py-0.5"><PlayerName density={density}>{player ?? t('table.unknownPlayer')}</PlayerName></div>
    );
    return (
      <Card table={table} state="called" density={density}>
        <div className={`flex flex-wrap items-center gap-x-2 font-extrabold leading-tight ${META_TEXT[density]}`}>
          {stage && <><span className="text-projector-accent-text">{stage}</span><Dot /></>}
          <span className="tracking-wide text-projector-called">{t('table.status.called')}</span>
        </div>
        <Rows>{[name(called.playerA), name(called.playerB)]}</Rows>
      </Card>
    );
  }
  return (
    <Card table={table} state={table.status} density={density}>
      <div className={`flex flex-1 items-center font-extrabold text-projector-muted ${PLAYER_TEXT[density]}`}>
        {table.status === 'out_of_service' ? t('table.outOfService') : t('table.free')}
      </div>
    </Card>
  );
}
