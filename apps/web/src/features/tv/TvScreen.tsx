import { useTournamentId } from '@/lib/tournament-path';
import '../dashboard/dashboard.css';
import './tv.css';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { liveKeys, useLiveConnection, type LiveScore } from '@/lib/live';
import { fetchStandings, type PublicStandings } from '../dashboard/public-api';
import { usePublicLive } from '../dashboard/usePublicLive';
import { eventDateLabel, useTournament } from '../dashboard/useTournament';
import { fetchBracket, type PublicBracketDivision } from '../dashboard/playoffs/bracket-api';
import { DivisionBracket } from '../dashboard/playoffs/PlayoffsTab';
import { tvBracketZoom } from './bracket-zoom';
import { tvCycleAt, tvSlideAt, tvTablePages, type TvView } from './rotation';
import { fetchTables, type PublicTable } from './tv-api';
import { TvTableCard } from './TvTableCard';
import { tvClockOffset } from './tv-clock';

/** While a read fails the TV asks again this often: it has no retry button, so nobody can press "retry" (DSH-007 item 1). */
export const TV_RETRY_MS = 3_000;
/** How often the screen looks at the clock to move the rotation on. */
export const TV_TICK_MS = 1_000;

export interface TvScreenProps {
  /** The clock, injected so tests can drive the rotation; `Date.now` by default. */
  now?: () => number;
}

const retryOnError = (query: { state: { status: string } }) => (query.state.status === 'error' ? TV_RETRY_MS : false);

/** The injected clock, read once a second: the time since the screen opened and the latest reading. */
function useClock(now: () => number): { elapsed: number; at: number } {
  const [start] = useState(now);
  const [at, setAt] = useState(start);
  useEffect(() => {
    const id = setInterval(() => setAt(now()), TV_TICK_MS);
    return () => clearInterval(id);
  }, [now]);
  return { elapsed: at - start, at };
}

/**
 * TV mode (DSH-007), ported from the prototype's `LiveTvMode` for a plain browser at 1920×1080: large type, high
 * contrast and no controls (no links, buttons or sound; the prototype's "Späť na turnaj" is not built). One card per
 * table (`TvTableCard`: label, status, full names (item 5), sets won and the points), live through the shared socket
 * (`lib/live`). Every 2 minutes the group standings show for 20 s (item 4). More than 6 tables are split evenly over
 * two pages that alternate every 15 s on the injected clock (item 3, #359), with a "STRANA 1 / 2" pill. When a division
 * has playoffs, the bracket diagram follows the standings for 20 s (item 4, #439), one division per round in turn. While the live
 * connection is down (items 6, LIV-006 item 3, #360) every view keeps its last data (a failed read never clears it)
 * and the header's "NAŽIVO" gives way to a small "BEZ SPOJENIA" badge, the dashboard's offline dot (`sync-state`);
 * the screen reads again every 3 s meanwhile and once on reconnect (`usePublicLive`), and the badge then goes. The
 * card's other parts come with their own issues.
 */
export function TvScreen({ now = Date.now }: TvScreenProps) {
  const { t } = useTranslation('tv');
  const tournamentId = useTournamentId();
  const tournament = useTournament().data;
  const tables = useQuery({
    queryKey: liveKeys.tables(),
    queryFn: ({ signal }) => fetchTables(signal, now),
    refetchInterval: retryOnError,
  });
  const standings = useQuery({
    queryKey: liveKeys.standings(),
    queryFn: ({ signal }) => fetchStandings(signal),
    refetchInterval: retryOnError,
  });
  const bracket = useQuery({
    queryKey: liveKeys.bracket(),
    queryFn: ({ signal }) => fetchBracket(signal),
    refetchInterval: retryOnError,
  });
  const refetchTables = tables.refetch;
  const refetchStandings = standings.refetch;
  const refetchBracket = bracket.refetch;
  const live = usePublicLive(() => {
    void refetchTables({ cancelRefetch: false });
    void refetchStandings({ cancelRefetch: false });
    void refetchBracket({ cancelRefetch: false });
  });

  const groups = (standings.data?.divisions ?? []).flatMap((division) =>
    division.groups.map((group) => ({ division, group })),
  );
  // A division has playoffs once its bracket has matches (the same test as the Playoffs tab, DSH-005).
  const brackets = (bracket.data?.divisions ?? []).filter((d) => d.rounds.some((r) => r.matches.length > 0));
  const pages = tvTablePages(tables.data?.tables ?? []);
  const clock = useClock(now);
  const elapsed = clock.elapsed;
  // The cards' countdowns tick in server time: the injected clock plus the offset from the tables read (tv-clock.ts).
  const serverNow = clock.at + tvClockOffset();
  const rotation = { standings: groups.length > 0, bracket: brackets.length > 0, pages: pages.length };
  const slide = tvSlideAt(elapsed, rotation);
  const view: TvView = slide.view;
  const page = Math.min(slide.page, pages.length - 1);
  const shownBracket = brackets.length > 0 ? brackets[tvCycleAt(elapsed, rotation) % brackets.length] : undefined;

  // DSH-007 item 6, LIV-006 item 3: while the socket is wanted but down, the last data stays and a badge says so.
  const connection = useLiveConnection();
  const offline = connection.wanted && !connection.connected;

  const upper = (text: string) => text.toLocaleUpperCase('sk');
  const year = tournament ? tournament.date.slice(0, 4) : '';

  return (
    <main className="tv-mode" data-view={view}>
      <header className="tv-header">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
          <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
        </span>
        {tournament && (
          <span className="tv-event-name">
            {upper(tournament.name)} <span aria-hidden="true">{t('separator')}</span> {upper(tournament.venue)}
          </span>
        )}
        {offline ? (
          <div className="tv-live sync-state tv-offline" data-state="offline">
            <span className="sync-dot" aria-hidden="true" />
            {t('offline')}
          </div>
        ) : (
          <div className="tv-live"><span className="live-pulse" aria-hidden="true" />{t('live')}</div>
        )}
      </header>
      <section className="tv-title">
        {tournament && (
          <span className="eyebrow">
            {eventDateLabel(tournament.date)} {t('separator')} {upper(tournament.venue)}
          </span>
        )}
        <h1>{t(`title.${view}`)}</h1>
        <p>{t('subtitle')}</p>
        {view === 'tables' && pages.length > 1 && (
          <span className="tv-game-pill tv-page-pill" data-page={page + 1}>
            {t('tables.page', { page: page + 1, pages: pages.length })}
          </span>
        )}
      </section>

      {view === 'standings' ? (
        <TvStandings groups={groups} />
      ) : view === 'bracket' && shownBracket ? (
        <TvBracket division={shownBracket} live={live} />
      ) : (
        <TvTables query={tables} tables={pages[page] ?? []} live={live} now={serverNow} />
      )}

      <footer className="tv-footer">
        <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span> {t('brand.series')}</span>
        {tournament && <span>{upper(tournament.name)} {t('separator')} {year}</span>}
        <Link className="tv-exit" to="/t/$tournamentId/tables" params={{ tournamentId }}>
          <X aria-hidden="true" />
          {t('exit')}
        </Link>
      </footer>
    </main>
  );
}

function TvTables({
  query,
  tables,
  live,
  now,
}: {
  query: { data?: { tables: PublicTable[] }; isPending: boolean; isError: boolean };
  /** The tables of the page on screen. */
  tables: PublicTable[];
  live: Map<string, LiveScore>;
  /** The TV's clock in server time, for the timeout countdowns. */
  now: number;
}) {
  const { t } = useTranslation('tv');
  // ADM-002 item 1: the used-timeout icon follows the tournament's setting, on until the read says otherwise.
  const showTimeoutIcon = useTournament().data?.tvTimeoutIcon ?? true;
  if (query.isPending) return <p className="tv-state" role="status">{t('tables.loading')}</p>;
  if (query.isError && !query.data) return <p className="tv-state" role="alert">{t('tables.error')}</p>;
  if (tables.length === 0) return <p className="tv-state" role="status">{t('tables.empty')}</p>;
  return (
    <section className="tv-courts" aria-label={t('tables.label')}>
      {tables.map((table) => (
        <TvTableCard key={table.id} table={table} live={table.current ? live.get(table.current.matchId) : undefined} now={now} showTimeoutIcon={showTimeoutIcon} />
      ))}
    </section>
  );
}

/**
 * The bracket at TV scale (DSH-007 item 4): the public Playoffs tab's diagram (DSH-005, `DivisionBracket`) for one
 * division, scaled to fit the screen, with its live results and highlights. Full names only, never age or sex.
 */
function TvBracket({ division, live }: { division: PublicBracketDivision; live: Map<string, LiveScore> }) {
  return (
    <section className="tv-bracket" data-division-id={division.id} style={{ zoom: tvBracketZoom(division) }}>
      <DivisionBracket division={division} live={live} />
    </section>
  );
}

type Division = PublicStandings['divisions'][number];
type Group = Division['groups'][number];

/** The group standings at TV scale, composed from the prototype's TV card and the Groups tab's standings columns. */
function TvStandings({ groups }: { groups: Array<{ division: Division; group: Group }> }) {
  const { t } = useTranslation('tv');
  return (
    <section className="tv-standings" aria-label={t('title.standings')}>
      {groups.map(({ division, group }) => (
        <article className="tv-court-card tv-group-card" key={group.id} data-group-id={group.id}>
          <div className="tv-court-top">
            <span>{division.name.toLocaleUpperCase('sk')} {t('separator')} {group.name.toLocaleUpperCase('sk')}</span>
          </div>
          <div role="table" aria-label={t('standings.label', { division: division.name, name: group.name })}>
            <div className="tv-standings-head" role="row">
              <span role="columnheader">{t('standings.player')}</span>
              <span role="columnheader">{t('standings.won')}</span>
              <span role="columnheader">{t('standings.sets')}</span>
              <span role="columnheader">{t('standings.points')}</span>
            </div>
            {group.standings.map((row) => (
              <div className="tv-standings-row" role="row" key={row.playerId}>
                <span className="tv-standings-player" role="cell"><b>{row.position}</b>{row.name}</span>
                <span role="cell">{row.won}</span>
                <span role="cell">{t('standings.setsValue', { won: row.setsFor, lost: row.setsAgainst })}</span>
                <strong role="cell">{row.points}</strong>
              </div>
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}
