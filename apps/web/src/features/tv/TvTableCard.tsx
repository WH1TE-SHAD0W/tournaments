import { useTranslation } from 'react-i18next';
import { setsNeededToWin } from '@tournaments/rules';
import { TimerReset } from 'lucide-react';
import { formatElapsed } from '../referee/server-clock';
import { panelOrder } from '../referee/sides';
import { timeoutLeftMs } from './tv-clock';
import type { LiveScore } from '@/lib/live';
import type { PublicTable } from './tv-api';
import { PlayerMarks } from '../dashboard/PlayerMarks';
import { marksOf } from '../dashboard/player-marks';
import { useStageText } from './stage-text';
import { tvSetColumns, type Side, type TvSetColumn } from './scoreboard';

/** How many of the table's next games the card lists ("the next few games", DSH-007 item 2; the prototype shows 3). */
export const TV_NEXT_GAMES = 3;

type QueueItem = PublicTable['queue'][number];

/**
 * The next games of this table's own queue (DSH-007 item 2), in queue order, ported from the prototype's
 * "NASLEDUJÚCE ZÁPASY" list (`tv-upnext`, `tv-queue-row`) and placed inside the card, since the spec asks for each
 * table's own queue. The prototype's table and start time are left out: the table is the card's own and the
 * public queue carries no times. An empty queue says so with the referee screen's "Rad je prázdny".
 */
function TvNextGames({ queue }: { queue: QueueItem[] }) {
  const { t } = useTranslation('tv');
  const stageText = useStageText();
  const next = queue.slice(0, TV_NEXT_GAMES);
  return (
    <section className="tv-upnext tv-card-upnext" aria-label={t('table.next.title')}>
      <div className="tv-upnext-head">
        <span>{t('table.next.title')}</span>
        <span>{t('table.next.queue')}</span>
      </div>
      {next.length === 0 ? (
        <div className="tv-queue-row tv-queue-empty">
          <span className="tv-queue-players">{t('table.next.empty')}</span>
        </div>
      ) : (
        next.map((item, index) => (
          <div className="tv-queue-row" key={item.matchId} data-match-id={item.matchId}>
            <span className="tv-queue-position">{String(index + 1).padStart(2, '0')}</span>
            <span className="tv-queue-players">
              {item.playerA ?? t('table.unknownPlayer')} <i>{t('table.next.versus')}</i>{' '}
              {item.playerB ?? t('table.unknownPlayer')}
            </span>
            <TvQueueStage text={stageText(item.stage)} />
          </div>
        ))
      )}
    </section>
  );
}

/** The queued game's stage line in the prototype's `tv-queue-meta` slot (DSH-007 item 2, #1102); nothing when it has none. */
function TvQueueStage({ text }: { text: string | null }) {
  return text ? <span className="tv-queue-meta">{text}</span> : null;
}

/**
 * The timeout countdown on the card (#384), composed from the prototype's `tv-duration` row ("TRVANIE SETU"), which has
 * no timeout state: the same icon, label and mono figure, with the referee screen's "Oddychový čas" as its label.
 */
function TvTimeout({ leftMs }: { leftMs: number }) {
  const { t } = useTranslation('tv');
  const left = formatElapsed(leftMs);
  return (
    <div className="tv-duration tv-card-timeout" role="timer" aria-label={t('table.timeout.label', { left })}>
      <TimerReset aria-hidden="true" />
      <span>{t('table.timeout.title')}</span>
      <strong>{left}</strong>
    </div>
  );
}

/**
 * The timeout view (SCO-009 item 1, DSH-007 item 2, #1086): while a player's timeout runs, the card's body shows who
 * took it, the countdown in large type and the score, as the referee's phone does full screen. Composed (ADR 0015) from
 * the card's own parts: the "ODDYCHOVÝ ČAS" countdown row (`tv-duration`, the TimerReset icon), the name in the
 * player-name type, and the two scoreboard rows (#1308).
 */
function TvTimeoutView({ leftMs, name }: { leftMs: number; name: string }) {
  const { t } = useTranslation('tv');
  const left = formatElapsed(leftMs);
  return (
    <div className="tv-timeout-view" role="timer" aria-label={t('table.timeout.viewLabel', { name, left })}>
      <div className="tv-duration tv-card-timeout">
        <TimerReset aria-hidden="true" />
        <span>{t('table.timeout.title')}</span>
        <strong>{left}</strong>
      </div>
      <span className="tv-player-name tv-timeout-who">{name}</span>
    </div>
  );
}

/** ms from an ISO stamp to `to`, or null when the stamp is missing or unreadable. */
function sinceStamp(stamp: string | null, to: number): number | null {
  if (!stamp) return null;
  const start = Date.parse(stamp);
  return Number.isNaN(start) ? null : to - start;
}

type Marks = ReturnType<typeof marksOf>;

/** From this many set columns (a best of 5 in its deciding set, a best of 7) the rows draw in a smaller type to fit the card. */
const WIDE_FROM = 5;

/** The row's classes: the scoreboard grid, in the smaller type once the sets are many. */
function scoreClass(base: string, columns: TvSetColumn[]): string {
  return columns.length >= WIDE_FROM ? `${base} tv-score-wide` : base;
}

/** The grid columns of the scoreboard: the name, the serve dot, `SETY`, then one per set, the set in play wider. */
function scoreTemplate(columns: TvSetColumn[]): string {
  return ['minmax(0, 1fr)', 'var(--tv-dot)', 'var(--tv-col)', ...columns.map((c) => (c.inPlay ? 'var(--tv-col-live)' : 'var(--tv-col)'))].join(' ');
}

/**
 * DSH-007 item 2 (#1308): the scoreboard's head, the small "SETY" caption over the sets won and each set's number over
 * its column, the set in play's highlighted like its points. Composed from the card's former "SETY / BODY" captions.
 */
function TvScoreHead({ columns }: { columns: TvSetColumn[] }) {
  const { t } = useTranslation('tv');
  return (
    <div className={scoreClass('tv-score-head', columns)} aria-hidden="true" style={{ gridTemplateColumns: scoreTemplate(columns) }}>
      <span />
      <span />
      <span>{t('table.sets')}</span>
      {columns.map((c) => (
        <span key={c.index} className={c.inPlay ? 'tv-head-live' : undefined}>
          {t('table.setColumn', { index: c.index })}
        </span>
      ))}
    </div>
  );
}

/**
 * DSH-007 item 2 (#1308): one player's row of the tennis-style scoreboard: the full name with their marks, the serve dot
 * while they serve, the sets won (accent), then their points in each set. A finished set's winner is in the accent; the
 * set in play is the last column, bigger and highlighted. Screen readers get the row as one line ("Sety 1, 1. set 11,
 * 2. set 0, 3. set 7, podáva"); the drawn figures are hidden from them.
 */
function TvScoreRow({
  side,
  name,
  marks,
  showTimeout,
  sets,
  columns,
  serving,
}: {
  side: Side;
  name: string | null;
  marks: Marks;
  showTimeout: boolean;
  sets: number;
  columns: TvSetColumn[];
  serving: boolean;
}) {
  const { t } = useTranslation('tv');
  const at = side === 'A' ? 0 : 1;
  const missing = t('table.row.missing');
  const parts = [
    t('table.row.sets', { sets }),
    ...columns.map((c) => t('table.row.set', { index: c.index, points: c.points[at] ?? missing })),
    ...(serving ? [t('table.row.serving')] : []),
  ];
  return (
    <div className={scoreClass('tv-player-row tv-score-row', columns)} data-side={side} style={{ gridTemplateColumns: scoreTemplate(columns) }}>
      <span className="tv-player-name">
        {name ?? t('table.unknownPlayer')}
        <PlayerMarks marks={marks} showTimeout={showTimeout} />
      </span>
      <span className="tv-serve-cell" aria-hidden="true">
        {serving && <i className="tv-serve-dot" />}
      </span>
      <strong className="tv-row-sets" aria-hidden="true">
        {sets}
      </strong>
      {columns.map((c) => {
        const value = c.points[at];
        const cls = ['tv-row-set', c.inPlay ? 'tv-row-points tv-row-set-live' : '', c.winner === side ? 'tv-row-set-won' : '']
          .filter(Boolean)
          .join(' ');
        return (
          <strong key={c.index} className={cls} data-set-index={c.index} aria-hidden="true">
            {value ?? missing}
          </strong>
        );
      })}
      <span className="sr-only tv-row-label">{parts.join(t('table.row.separator'))}</span>
    </div>
  );
}

/**
 * One table on the TV (DSH-007 item 2), ported from the prototype's `LiveTvMode` card: the label and the match
 * format, then the score as a tennis-style overlay (#1308): each player's row reads the full name, the serve dot, the
 * sets won ("SETY") and one points column per set played, the set in play last, bigger and highlighted; a finished
 * set's winner is in the accent. Once the match is over there is no serve dot and no highlighted column, and the status
 * reads "ZÁPAS UKONČENÝ" ("SET PREBIEHA" before). The live score of the table's channel wins over the read when it is
 * for the same match. A table with nothing in play shows its called match (TAB-005 item 1) or that it is free or out of
 * service. Under the rows, the prototype's footer with the referee's typed name once the match has started
 * ("ROZHODCA: …", "—" when none was typed; #358), led by the match's stage line, its group or playoff round (#1102,
 * the prototype's group and round; the division is left out); a called match and each queued game show theirs too.
 * While a timeout runs, its countdown (#384). The prototype's "TRVANIE SETU" row runs the set time beside the status,
 * with a "TRVANIE ZÁPASU" row composed from it for the match time (#409): both tick on the TV's server-corrected clock
 * from the server's stamps (SCO-014 item 2), a dash when a stamp is missing, and stop once the match is over. Below,
 * the next games of the table's own queue (#357). Beside each name, that player's cards and, when the tournament's
 * setting is on, the used-timeout
 * icon (#1076). Only public fields reach it: names, scores, the label, statuses and the referee's typed name (PRV-001,
 * #971).
 */
export function TvTableCard({
  table,
  live,
  now,
  showTimeoutIcon = true,
}: {
  table: PublicTable;
  live: LiveScore | undefined;
  /** The TV's clock in server time (ms), ticked by the screen; without it no countdown and no running time is shown. */
  now?: number;
  /** ADM-002 item 1: the tournament's TV timeout-icon setting; the used-timeout icon shows only when it is on. */
  showTimeoutIcon?: boolean;
}) {
  const { t } = useTranslation('tv');
  const stageText = useStageText();
  const current = table.current;
  const label = t('table.label', { label: table.label });
  const queue = [...table.queue].sort((a, b) => a.position - b.position);
  const called = !current && table.status !== 'out_of_service' && queue[0]?.called ? queue[0] : null;
  // DSH-007 item 2 (#1102): the stage line of the card's own match (in play, or else the called one).
  const stage = stageText(current ? current.stage : called?.stage);
  // The called head is the card's own match, so the next games start after it.
  const nextGames = table.status === 'out_of_service' ? null : <TvNextGames queue={called ? queue.slice(1) : queue} />;

  if (!current) {
    return (
      <article className="tv-court-card" data-table-id={table.id} data-state={called ? 'called' : table.status} aria-label={label}>
        <div className="tv-court-top">
          <span>{label}</span>
        </div>
        {called ? (
          <>
            <div className="tv-player-row">
              <span className="tv-player-name">{called.playerA ?? t('table.unknownPlayer')}</span>
            </div>
            <div className="tv-player-row">
              <span className="tv-player-name">{called.playerB ?? t('table.unknownPlayer')}</span>
            </div>
            {stage && (
              <div className="tv-court-footer">
                <span className="tv-court-stage">{stage}</span>
              </div>
            )}
            <div className="tv-duration tv-card-status">
              <small>{t('table.status.called')}</small>
            </div>
          </>
        ) : (
          <div className="tv-player-row tv-table-idle">
            <span>{table.status === 'out_of_service' ? t('table.outOfService') : t('table.free')}</span>
          </div>
        )}
        {nextGames}
      </article>
    );
  }

  const score = live && live.match === current.matchId ? live : current;
  // SCO-015 AC6: the rows follow the sides of the set in play, the referee's left player first, as on the scoring screen;
  // the ends change after each set and at 5 points in the deciding set. A read without a side (an older server) keeps
  // player A first.
  const leftIsB = panelOrder(current.startLeft, score.setIndex + 1, { bestOf: current.bestOf, points: score.points })[0] === 'B';
  const sides: [Side, Side] = leftIsB ? ['B', 'A'] : ['A', 'B'];
  const format = current.bestOf === 3 || current.bestOf === 5 || current.bestOf === 7 ? current.bestOf : null;
  const finished = format !== null && Math.max(score.sets[0] ?? 0, score.sets[1] ?? 0) >= setsNeededToWin(format);
  const timeoutLeft = finished ? null : timeoutLeftMs(score.timeoutEndsAt, now);
  // DSH-007 item 2 (#1308): the set columns, the finished sets from the read (none from an older server) and the set in
  // play last; once over, the sets played only. The serve dot follows the live score's server, gone once over.
  const columns = tvSetColumns({ games: current.games, sets: score.sets, points: score.points, setIndex: score.setIndex, finished });
  const serving = finished ? null : (score.server ?? null);
  // DSH-007 item 2: each player's row, with their cards and used timeout (SCO-015 AC6 sides).
  const rows = sides.map((side) => (
    <TvScoreRow
      key={side}
      side={side}
      name={side === 'A' ? current.playerA : current.playerB}
      marks={marksOf(current, side)}
      showTimeout={showTimeoutIcon}
      sets={score.sets[side === 'A' ? 0 : 1] ?? 0}
      columns={columns}
      serving={serving === side}
    />
  ));
  // The running times (SCO-014 item 2): only while the match runs and the screen has a clock. A live score already in
  // a later set than the read means the read's set stamp is an earlier set's, so it shows a dash until the re-read.
  const running = !finished && now !== undefined;
  const setStamp = score.setIndex === current.setIndex ? (current.setStartedAt ?? null) : null;
  const setElapsed = running ? sinceStamp(setStamp, now) : null;
  const matchElapsed = running ? sinceStamp(current.matchStartedAt ?? null, now) : null;
  const unknown = t('table.duration.unknown');
  // DSH-007 item 2 (#1086): whose timeout runs. A read without it (an older server) keeps the countdown row in the card.
  const timeoutSide = timeoutLeft !== null && (current.timeoutPlayer === 'A' || current.timeoutPlayer === 'B') ? current.timeoutPlayer : null;
  const pill =
    current.bestOf === 3
      ? t('table.bestOf3')
      : current.bestOf === 5
        ? t('table.bestOf5')
        : current.bestOf === 7
          ? t('table.bestOf7')
          : null;
  if (timeoutSide !== null && timeoutLeft !== null) {
    const who = (timeoutSide === 'A' ? current.playerA : current.playerB) ?? t('table.unknownPlayer');
    return (
      <article className="tv-court-card tv-active-session tv-court-timeout" data-table-id={table.id} data-state="timeout" aria-label={label}>
        <div className="tv-court-top">
          <span>{label}</span>
          {pill && <span className="tv-game-pill">{pill}</span>}
        </div>
        <TvTimeoutView leftMs={timeoutLeft} name={who} />
        <TvScoreHead columns={columns} />
        {rows}
        {nextGames}
      </article>
    );
  }

  return (
    <article
      className={`tv-court-card ${finished ? '' : 'tv-active-session'}`}
      data-table-id={table.id}
      data-state={finished ? 'finished' : 'in_play'}
      aria-label={label}
    >
      <div className="tv-court-top">
        <span>{label}</span>
        {pill && <span className="tv-game-pill">{pill}</span>}
      </div>
      <TvScoreHead columns={columns} />
      {rows}
      <div className="tv-court-footer">
        {stage && <span className="tv-court-stage">{stage}</span>}
        <span>{t('table.referee', { name: current.refereeName ?? t('table.noReferee') })}</span>
      </div>
      {timeoutLeft !== null && <TvTimeout leftMs={timeoutLeft} />}
      <div className="tv-duration tv-card-status">
        {running && (
          <>
            <TimerReset aria-hidden="true" />
            <span>{t('table.duration.set')}</span>
            <strong className="tv-set-time">{setElapsed === null ? unknown : formatElapsed(setElapsed)}</strong>
          </>
        )}
        <small>{finished ? t('table.status.finished') : t('table.status.inPlay')}</small>
      </div>
      {running && (
        <div className="tv-duration tv-card-match-time">
          <span>{t('table.duration.match')}</span>
          <strong className="tv-match-time">{matchElapsed === null ? unknown : formatElapsed(matchElapsed)}</strong>
        </div>
      )}
      {nextGames}
    </article>
  );
}
