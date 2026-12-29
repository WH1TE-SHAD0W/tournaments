import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Clock3, MapPin } from 'lucide-react';
import type { TFunction } from 'i18next';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { liveKeys, useLiveConnection, useLivePlayer, useLiveTables } from '@/lib/live';
import '@/styles/player-page.css';
import {
  calledKey,
  calledView,
  divisionCompleted,
  awaitingTable,
  groupView,
  isIneligible,
  isStale,
  orderMatches,
  ownRowIndex,
  resultOf,
  roundShown,
  setScores,
  tableDisplay,
  type CalledView,
  type GroupView,
  type PlayerPageData,
  type PlayerPageMatch,
  type ResultView,
} from './player-model';
import { PlayerBuffetCard } from './PlayerBuffetCard';
import { recordPlayerServerDate } from './player-clock';
import { usePublicSponsors } from '../sponsors/public-sponsors';
import { SignInLinks } from '../tournament-site/SignInLinks';
import { useTournamentId } from '@/lib/tournament-path';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemeToggle } from '@/components/ThemeToggle';

/** The page asks again every 30 s (a match with no table yet is not on the live feed). */
export const PLAYER_POLL_MS = 30_000;
/** While an open match of the player has no table yet, the page asks every 10 s: it may be dealt and called at once. */
export const PLAYER_UNPLACED_POLL_MS = 10_000;
/** While the socket is down (and the page is watching tables) the page asks every 3 s (LIV rule 7). */
export const PLAYER_DOWN_POLL_MS = 3_000;
/** While the buffet card is on screen and a serving would show a thank-you, the page asks every 5 s (SPN-009 item 4). */
export const PLAYER_BUFFET_POLL_MS = 5_000;
/** How often the page checks whether its data has grown old (the threshold is two minutes). */
const STALE_CHECK_MS = 15_000;
/** A phone that comes back to the front asks again after a random 0 to 1 s: many phones do not ask in step. */
export const PLAYER_VISIBLE_JITTER_MS = 1_000;

/** One request for the page. The token is in this request only: never in a query key, a title or the log. */
async function fetchPlayerPage(token: string, signal: AbortSignal): Promise<PlayerPageData> {
  const sentAt = Date.now();
  const res = await api.api.player.$get({ query: { token } }, { init: { signal } });
  // SPN-010 item 8: the serving's age is counted on the server's clock, taken from this answer's `Date` header.
  recordPlayerServerDate(res.headers?.get('date'), sentAt, Date.now());
  return (await res.json()) as PlayerPageData;
}

/** Whether any part of the element is on screen. A browser that cannot tell counts as yes: the page then only asks more often. */
function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [onScreen, setOnScreen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? false));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return onScreen;
}

function isGone(error: unknown): boolean {
  return error instanceof RpcError && error.status === 404 && error.code === 'NOT_FOUND';
}

/** The tables of the player's open matches: the ones the live feed follows (TAB-005 AC2). */
function openTableIds(page: PlayerPageData): string[] {
  const ids = page.matches
    .filter((m) => m.status === 'scheduled' || m.status === 'called' || m.status === 'in_play')
    .flatMap((m) => (m.tableId ? [m.tableId] : []));
  return [...new Set(ids)];
}

/**
 * The player's page (DSH-006, REG-003 item 3). The first answer comes from the placeholder, which already asked the
 * server for the token; `initialData` is that answer, so the page does not ask twice. The page follows the live feed
 * of its open matches' tables: a refresh event (a call, a start, a queue move) asks the page again, a score tap does
 * not. The timer asks every 30 s (10 s while a match has no table yet, 5 s while a serving would show a thank-you on screen,
 * 3 s while the socket is down). A failed refetch keeps what is shown and
 * says it may be old, and so does data older than two minutes; a NOT_FOUND hands over to the neutral page.
 */
export function PlayerPage({
  token,
  initialData,
  initialUpdatedAt,
  onGone,
}: {
  token: string;
  initialData: PlayerPageData;
  initialUpdatedAt: number;
  onGone: () => void;
}) {
  const { t } = useTranslation('player');
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const connection = useLiveConnection();
  // Per mount, never the token: the cache entry belongs to this page instance only. It sits under liveKeys.player().
  const instance = useId();
  // The interval is read from the cache on each render: the render after an answer sees that answer, so a match that
  // just got its table moves the page back to 30 s (a function given to useQuery is not asked again on its own).
  const shownNow = queryClient.getQueryData<PlayerPageData>([...liveKeys.player(), instance]) ?? initialData;
  const awaiting = awaitingTable(shownNow);
  const sponsors = usePublicSponsors(tournamentId).data;
  const catering = useMemo(() => (sponsors ?? []).filter((sponsor) => sponsor.category === 'catering'), [sponsors]);
  const buffetCard = useRef<HTMLDivElement>(null);
  const pageKey = useMemo(() => [...liveKeys.player(), instance], [instance]);
  // LIV-011: the player's own servings over the socket. An event acts like a new answer's `latestServingAt`
  // (item 4); an answer still on its way was asked before it and is dropped, so it cannot undo the event.
  const subscribed = useLivePlayer(token, {
    onServing: (latestServingAt) => {
      void queryClient.cancelQueries({ queryKey: pageKey, exact: true });
      queryClient.setQueryData<PlayerPageData>(pageKey, (old) => (old ? { ...old, latestServingAt } : old));
    },
    // After each (re)subscription the page reads its answer once, so it misses nothing (LIV-011 item 4): a fresh read,
    // since one already on its way may have read the database before the server listened.
    onSubscribed: () => void queryClient.refetchQueries({ queryKey: pageKey, exact: true }, { cancelRefetch: true }),
  });
  // SPN-009 item 4: with or without a catering sponsor, since the thank-you opens either way (SPN-010 item 5),
  // and only while the socket has no confirmed player subscription (LIV-011 item 5).
  const atBuffet = useOnScreen(buffetCard) && !subscribed;
  const query = useQuery<PlayerPageData, unknown>({
    queryKey: [...liveKeys.player(), instance],
    queryFn: ({ signal }) => fetchPlayerPage(token, signal),
    initialData,
    initialDataUpdatedAt: initialUpdatedAt,
    // 3 s only while the socket is wanted (tables watched, tab visible) and down; otherwise the 30 s timer.
    refetchInterval:
      connection.wanted && !connection.connected ? PLAYER_DOWN_POLL_MS
      : atBuffet ? PLAYER_BUFFET_POLL_MS
      : awaiting ? PLAYER_UNPLACED_POLL_MS
      : PLAYER_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    // Asks even while the browser looks offline: a failed ask is what says the data may be old.
    networkMode: 'always',
    retry: false,
  });

  // The data on the screen: the last good answer, even when the newest refetch failed.
  const data = query.data ?? initialData;
  const liveTableIds = useMemo(() => openTableIds(data), [data]);
  useLiveTables(liveTableIds);

  // The clock is read on a timer, not during render: the staleness changes on its own after two minutes.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), STALE_CHECK_MS);
    return () => clearInterval(id);
  }, []);

  // Coming back to the front asks again, after a random moment; a join to a request already on its way, so a burst
  // of visibility changes makes one request (cancelRefetch false).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      // The staleness is read again at once: a phone that wakes after a long sleep says so without waiting for the tick.
      setNow(Date.now());
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void queryClient.refetchQueries({ queryKey: [...liveKeys.player(), instance], exact: true }, { cancelRefetch: false });
      }, Math.random() * PLAYER_VISIBLE_JITTER_MS);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (timer !== null) clearTimeout(timer);
    };
  }, [queryClient, instance]);

  const gone = query.isError && isGone(query.error);
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone]);

  const failed = query.isError && !gone;
  const stale = isStale(query.dataUpdatedAt, now, failed);

  const called = calledView(data);
  const calledText = called ? announcementOf(called, t) : '';
  const key = called ? calledKey(called) : null;
  const [announcement, setAnnouncement] = useState('');
  const announcedFor = useRef<string | null>(null);
  useEffect(() => {
    // Announced once per call and table: a refetch that finds the same call says nothing again, a move to another
    // table or another match is read out again.
    if (key === announcedFor.current) return;
    announcedFor.current = key;
    setAnnouncement(key === null ? '' : calledText);
  }, [key, calledText]);

  const matches = orderMatches(data.matches);
  const calledMatch = called ? data.matches.find((m) => m.id === called.matchId) ?? null : null;
  const completed = divisionCompleted(data);
  const groupState = groupView(data);
  const ownIndex = ownRowIndex(data);
  const ownRow = ownIndex >= 0 && data.group ? data.group.standings[ownIndex] ?? null : null;

  return (
    <main className="player-flow-shell profile-shell min-h-screen">
      {/* Always mounted, so the change of text is read out; the banner itself is not a live region. */}
      <p role="status" className="sr-only">{announcement}</p>

      <header className="player-flow-header">
        <a className="brand" href="/" aria-label={t('page.brandHome')}>
          <BrandLogo className="brand-mark" />
          <span>{t('page.brandName')}<span className="brand-period">{t('page.brandPeriod')}</span></span>
        </a>
        <div className="flex items-center gap-1">
          <SignInLinks tournamentId={tournamentId} />
          <a className="register-back-link" href={`/t/${encodeURIComponent(tournamentId)}/tables`}>
            <ArrowLeft aria-hidden="true" /> {t('page.back')}
          </a>
          <ThemeToggle />
        </div>
      </header>

      <div className="player-profile-content">
        <section aria-labelledby="player-identity-name" className="player-identity-card">
          <div className="player-identity-main">
            <div className="player-avatar" aria-hidden="true">{initialsOf(data.player.name)}</div>
            <div className="min-w-0">
              <span className="player-eyebrow">{t('page.eyebrow')}</span>
              <h1 id="player-identity-name" className="break-words [overflow-wrap:anywhere]">{data.player.name}</h1>
              <div className="player-identity-meta">
                <span>{data.division ? t('page.division', { name: data.division.name }) : t('page.divisionNone')}</span>
                {data.group && (
                  <>
                    <i aria-hidden="true" />
                    <span>{data.group.name}</span>
                  </>
                )}
              </div>
              {data.player.withdrawn && <p className="mt-2 text-sm font-semibold">{t('page.withdrawn')}</p>}
              {completed && <p className="mt-2 text-sm font-semibold">{t('page.divisionCompleted')}</p>}
              {failed && (
                <p role="status" className="mt-2 text-sm text-muted-foreground">{t('page.stale')}</p>
              )}
            </div>
          </div>
        </section>

        {called && (
          <section
            aria-label={t('called.title')}
            className="called-match-banner sticky top-0 z-20"
          >
            <div className="called-banner-icon" aria-hidden="true"><MapPin /></div>
            <div className="called-banner-copy min-w-0">
              <span>{t('called.title')}</span>
              <strong className="break-words [overflow-wrap:anywhere]">{tableLine(called, t)}</strong>
              <small className="break-words [overflow-wrap:anywhere]">
                {called.tableLabel === null ? t('called.hintNoTable') : t('called.hintTable')}
              </small>
              <small className="break-words font-semibold [overflow-wrap:anywhere]">{opponentLine(called.opponent, t)}</small>
              {stale && <small className="break-words [overflow-wrap:anywhere]">{t('called.stale')}</small>}
            </div>
            {calledMatch && (
              <div className="called-banner-time">
                {roundShown(calledMatch) !== null && <span>{t('matches.round', { round: calledMatch.round })}</span>}
                <span>{t(STAGE_KEY[calledMatch.stage])}</span>
              </div>
            )}
            <span className="called-banner-pulse" aria-hidden="true" />
          </section>
        )}
        <Panel id="player-next" heading={t('next.heading')} className="mt-3.5">
          {data.nextMatch ? (
            <MatchCard match={data.nextMatch} />
          ) : (
            <p className="text-sm text-muted-foreground">{data.player.withdrawn || completed ? t('next.noneFinal') : t('next.none')}</p>
          )}
        </Panel>

        <div className="player-profile-grid">
          <section aria-labelledby="player-group-heading" className="player-profile-panel standing-panel">
            <div className="profile-panel-head">
              <div className="min-w-0">
                {data.group && <span className="registration-step break-words">{data.group.name}</span>}
                <h2 id="player-group-heading" className="break-words">{t('group.heading')}</h2>
              </div>
            </div>
            <GroupBody data={data} state={groupState} ownIndex={ownIndex} ownRow={ownRow} />
          </section>

          <Panel id="player-matches" heading={t('matches.heading')} eyebrow={t('matches.eyebrow')} aside={t('matches.count', { number: String(matches.length).padStart(2, '0') })}>
            {matches.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('matches.none')}</p>
            ) : (
              <>
                <ul className="fixture-list min-w-0">
                  {matches.map((m) => (
                    <li key={m.id}>
                      <MatchCard match={m} />
                    </li>
                  ))}
                </ul>
                <div className="fixture-footer">
                  <Clock3 aria-hidden="true" />
                  <span>{t('matches.footer')}</span>
                </div>
              </>
            )}
          </Panel>
        </div>

        <PlayerBuffetCard cardRef={buffetCard} playerId={data.player.id} latestServingAt={data.latestServingAt} catering={catering} />
      </div>

      <footer className="player-flow-footer">
        <span>{t('footer.series')}</span>
      </footer>
    </main>
  );
}

/** A panel in the prototype's card style: an eyebrow, a heading and the count, then the body. */
function Panel({
  id,
  heading,
  eyebrow,
  aside,
  className,
  children,
}: {
  id: string;
  heading: string;
  eyebrow?: string;
  aside?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-heading`} className={`player-profile-panel min-w-0 ${className ?? ''}`}>
      <div className="profile-panel-head">
        <div className="min-w-0">
          {eyebrow && <span className="registration-step">{eyebrow}</span>}
          <h2 id={`${id}-heading`} className="break-words">{heading}</h2>
        </div>
        {aside && <span className="fixture-count">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

type StandingRow = NonNullable<PlayerPageData['group']>['standings'][number];

function GroupBody({
  data,
  state,
  ownIndex,
  ownRow,
}: {
  data: PlayerPageData;
  state: GroupView;
  ownIndex: number;
  ownRow: StandingRow | null;
}) {
  const { t } = useTranslation('player');
  if (state.kind === 'none') {
    return <p className="text-sm text-muted-foreground">{data.player.withdrawn ? t('group.withdrawn') : t('group.none')}</p>;
  }
  if (state.kind === 'hidden' || !data.group) return <p className="text-sm text-muted-foreground">{t('group.hidden')}</p>;
  const group = data.group;
  const place = state.kind === 'placed' || state.kind === 'tied' ? String(state.position).padStart(2, '0') : '–';
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {state.kind === 'placed' && <p className="text-xl font-bold">{t('group.position', { position: state.position })}</p>}
      {state.kind === 'tied' && <p className="text-xl font-bold">{t('group.tied', { position: state.position })}</p>}
      {state.kind === 'unknown' && <p className="text-base">{t('group.unknown')}</p>}
      {/* ADM-019 item 5 (DSH-006 item 4): the club player's own card says they play outside the qualification; it
          sits with the group position and is on this card only. */}
      {isIneligible(data) && <p className="player-ineligible-note">{t('group.ineligible')}</p>}
      {ownRow && (
        <div className="personal-standing-summary">
          <div className="standing-rank">{place}<small>{t('group.rankLabel')}</small></div>
          <div className="standing-record"><strong>{t('group.recordValue', { won: ownRow.won, lost: ownRow.lost })}</strong><span>{t('group.recordLabel')}</span></div>
          <div className="standing-points"><strong>{ownRow.points}</strong><span>{t('group.pointsLabel')}</span></div>
        </div>
      )}
      {group.standings.length > 0 && (
        <div role="table" aria-label={t('group.table')} className="profile-standings-table">
          <div role="row" className="profile-standing-header">
            <span role="columnheader">{t('group.player')}</span>
            <span role="columnheader">{t('group.record')}</span>
            <span role="columnheader">{t('group.points')}</span>
          </div>
          {group.standings.map((row, index) => {
            const mine = index === ownIndex;
            return (
              <div role="row" key={row.playerId} className={mine ? 'profile-standing-row you-standing' : 'profile-standing-row'}>
                <span role="cell" className="profile-standing-name">
                  <b>{String(row.position).padStart(2, '0')}</b>
                  <span className="break-words [overflow-wrap:anywhere]">
                    {row.name}
                    {mine && <em>{t('group.you')}</em>}
                  </span>
                </span>
                <span role="cell">{t('group.recordValue', { won: row.won, lost: row.lost })}</span>
                <strong role="cell">{row.points}</strong>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const STAGE_KEY = {
  group: 'stage.group',
  playoff: 'stage.playoff',
  decider: 'stage.decider',
} as const satisfies Record<PlayerPageMatch['stage'], string>;

const STATUS_KEY = {
  scheduled: 'status.scheduled',
  called: 'status.called',
  in_play: 'status.in_play',
  completed: 'status.completed',
  walkover: 'status.walkover',
  retired: 'status.retired',
  cancelled: 'status.cancelled',
} as const satisfies Record<PlayerPageMatch['status'], string>;

function MatchCard({ match }: { match: PlayerPageMatch }) {
  const { t } = useTranslation('player');
  const table = tableDisplay(match.tableLabel);
  const result = resultOf(match);
  const round = roundShown(match);
  const called = match.status === 'called';
  return (
    <article className={called ? 'fixture-item fixture-called' : 'fixture-item'}>
      <div className="fixture-details min-w-0">
        <span className="fixture-phase break-words">
          {round !== null && `${t('matches.round', { round })} · `}
          {t(STAGE_KEY[match.stage])}
        </span>
        <strong className="break-words [overflow-wrap:anywhere]">
          {match.opponent ? t('matches.opponent', { name: match.opponent.name }) : t('matches.opponentNone')}
        </strong>
        <span className="fixture-table">{table ? (table.hasWord ? table.text : t('matches.table', { label: table.text })) : t('matches.tableNone')}</span>
        {result && <span className="text-sm font-semibold">{resultLine(result, match, t)}</span>}
      </div>
      <span className={called ? 'fixture-status fixture-status-called uppercase' : 'fixture-status uppercase'}>
        {t(STATUS_KEY[match.status])}
      </span>
    </article>
  );
}

type Translate = TFunction<'player'>;

function resultLine(result: ResultView, match: PlayerPageMatch, t: Translate): string {
  switch (result.kind) {
    case 'won':
      return `${t('result.won', { setsWon: result.setsWon, setsLost: result.setsLost })} · ${t('matches.scores', { scores: setScores(match) })}`;
    case 'lost':
      return `${t('result.lost', { setsWon: result.setsWon, setsLost: result.setsLost })} · ${t('matches.scores', { scores: setScores(match) })}`;
    case 'walkover-for':
      return t('result.walkoverFor');
    case 'walkover-against':
      return t('result.walkoverAgainst');
    case 'retired-for':
      return t('result.retiredFor');
    case 'retired-against':
      return t('result.retiredAgainst');
    case 'no-winner':
      return t('result.noWinner');
  }
}

function tableLine(called: CalledView, t: Translate): string {
  const table = tableDisplay(called.tableLabel);
  if (table === null) return t('called.tableNone');
  return table.hasWord ? table.text : t('called.table', { label: table.text });
}

function opponentLine(opponent: string | null, t: Translate): string {
  return opponent ? t('called.opponent', { name: opponent }) : t('called.opponentNone');
}

function announcementOf(called: CalledView, t: Translate): string {
  return t('page.sr.called', { table: tableLine(called, t), opponent: opponentLine(called.opponent, t) });
}

/** The initials on the avatar: the first letter of the first two words. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter((part) => part !== '')
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? '')
    .join('')
    .toUpperCase();
}
