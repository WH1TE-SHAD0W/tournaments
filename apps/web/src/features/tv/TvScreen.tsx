import { useTournamentId } from '@/lib/tournament-path';
import '../dashboard/dashboard.css';
import './tv.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { Maximize, Minimize, X } from 'lucide-react';
import { liveKeys, useLiveConnection, type LiveScore } from '@/lib/live';
import { fetchStandings, type PublicStandings } from '../dashboard/public-api';
import { useProgress } from '../dashboard/progress';
import { usePublicLive } from '../dashboard/usePublicLive';
import { eventDateLabel, useTournament } from '../dashboard/useTournament';
import { fetchBracket, type PublicBracketDivision } from '../dashboard/playoffs/bracket-api';
import { DivisionBracket } from '../dashboard/playoffs/PlayoffsTab';
import { tvBracketZoom } from './bracket-zoom';
import { TV_STAGE, tvCycleAt, tvDivisionStandingsPages, tvSlideAt, tvTablePages, type TvView } from './rotation';
import { usePublicSponsors } from '../sponsors/public-sponsors';
import { TvSponsors } from './TvSponsors';
import { TvSupport } from './TvSupport';
import { useFullscreen } from './fullscreen';
import { TvFit } from './TvFit';
import { TvProgress } from './TvProgress';
import { fetchTables, type PublicTable } from './tv-api';
import { TvTableCard } from './TvTableCard';
import { tvClockOffset } from './tv-clock';
import { BrandLogo } from '@/components/BrandLogo';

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
 * contrast and two controls in the footer, the "Späť na turnaj" exit link (#1000) and a fullscreen toggle where the
 * browser supports it (item 1, #1310); no sound. Every view sits in `TvFit`, scaled down when it would not fit the
 * screen; the group standings are split per division into pages of whole groups, in the divisions screen's order,
 * each page headed with its division's name, and every page shows in the same round, 20 s each (item 4, #1310, #1318).
 * One card per table (`TvTableCard`: label, status, full names (item 5), sets won and the points), live through the
 * shared socket (`lib/live`). More than 6 tables are split evenly over two pages that alternate every 15 s on the
 * injected clock (item 3, #359); every view with more than one page has a "STRANA x / y" pill (#1318). When a division
 * has playoffs, its bracket follows the standings for 40 s (item 4, #439, #1503), one division per round in turn, and it has no standings pages; the sponsors, when there are any, follow for 20 s (SPN-008) and the support page, while support is on, ends the round for 20 s (SPN-013). While the live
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
  // SPN-008 item 4: asked again every minute; a failed read keeps the last list.
  const sponsors = usePublicSponsors(tournamentId).data ?? [];
  // SPN-013: the details come with the tournament's own read, asked again every minute; a failed read keeps them.
  const support = tournament?.support ?? null;
  const refetchTables = tables.refetch;
  const refetchStandings = standings.refetch;
  const refetchBracket = bracket.refetch;
  // DSH-007 item 7: the progress on every view (the last numbers stay while offline).
  const { data: progress, refetch: refetchProgress } = useProgress();
  const live = usePublicLive(() => {
    void refetchTables({ cancelRefetch: false });
    void refetchStandings({ cancelRefetch: false });
    void refetchBracket({ cancelRefetch: false });
    void refetchProgress({ cancelRefetch: false });
  });

  // DSH-007 item 4 (#1318): the divisions in the divisions screen's order (DIV-001 item 9), as the server ranks them.
  const divisions = [...(standings.data?.divisions ?? [])].sort((a, b) => a.order - b.order);
  // A division has playoffs once its bracket has matches (the same test as the Playoffs tab, DSH-005).
  const brackets = (bracket.data?.divisions ?? []).filter((d) => d.rounds.some((r) => r.matches.length > 0));
  // DSH-007 item 4: such a division shows its bracket and no longer its group tables; one that finishes without a
  // bracket (DIV-005 item 4) keeps them, as they are its final placings.
  const inPlayoff = new Set(brackets.map((d) => d.id));
  const groupDivisions = divisions.filter((d) => !inPlayoff.has(d.id));
  const groups = groupDivisions.flatMap((division) => division.groups.map((group) => ({ division, group })));
  const pages = tvTablePages(tables.data?.tables ?? []);
  const clock = useClock(now);
  const elapsed = clock.elapsed;
  // The cards' countdowns tick in server time: the injected clock plus the offset from the tables read (tv-clock.ts).
  const serverNow = clock.at + tvClockOffset();
  // DSH-007 item 4 (#1310, #1318): each division's groups split into pages of whole groups that fit the room, one
  // division per page; every page shows in the same round, one after another. Below the TV layout the page scrolls,
  // so all the groups are one page, grouped per division (`null` from TvFit).
  const [area, setArea] = useState<{ width: number; height: number } | null>(TV_STAGE);
  // The support page's title is smaller, so its room is taller (tv.css, SPN-013). That room never counts: it would page
  // the standings differently, change the round's length and move the rotation off the support page.
  const supportShown = useRef(false);
  const onArea = useCallback((next: { width: number; height: number } | null) => {
    if (supportShown.current) return;
    setArea((prev) => (prev === next || (prev && next && prev.width === next.width && prev.height === next.height) ? prev : next));
  }, []);
  const standingsPages = area
    ? tvDivisionStandingsPages(groupDivisions, (d) => d.groups, (g) => g.standings.length, area)
    : [];
  const standingsCount = area ? standingsPages.length : groups.length > 0 ? 1 : 0;
  const rotation = { standings: standingsCount, bracket: brackets.length > 0, sponsors: sponsors.length > 0, support: !!support, pages: pages.length };
  const slide = tvSlideAt(elapsed, rotation);
  const view: TvView = slide.view;
  // Set before the browser reports the room's new size.
  useLayoutEffect(() => {
    supportShown.current = view === 'support';
  }, [view]);
  const page = Math.min(slide.page, pages.length - 1);
  const cycle = tvCycleAt(elapsed, rotation);
  const shownBracket = brackets.length > 0 ? brackets[cycle % brackets.length] : undefined;
  const standingsPage = view === 'standings' ? Math.min(slide.page, Math.max(0, standingsCount - 1)) : 0;
  const shownStandings = area ? standingsPages[standingsPage] : undefined;
  // The page pill (#1318): the tables' pages, or the standings pages counted across the divisions.
  const pill =
    view === 'tables' && pages.length > 1
      ? { page: page + 1, pages: pages.length }
      : view === 'standings' && standingsCount > 1
        ? { page: standingsPage + 1, pages: standingsCount }
        : null;
  const fullscreen = useFullscreen();

  // DSH-007 item 6, LIV-006 item 3: while the socket is wanted but down, the last data stays and a badge says so.
  const connection = useLiveConnection();
  const offline = connection.wanted && !connection.connected;

  const upper = (text: string) => text.toLocaleUpperCase('sk');
  const year = tournament ? tournament.date.slice(0, 4) : '';

  return (
    <main className="tv-mode" data-view={view}>
      <header className="tv-header">
        <span className="brand">
          <BrandLogo className="brand-mark" />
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
        <h1>{view === 'standings' && shownStandings ? t('title.standingsDivision', { division: shownStandings.division.name }) : t(`title.${view}`)}</h1>
        <p>{t('subtitle')}</p>
        {pill ? (
          <span className="tv-game-pill tv-page-pill" data-page={pill.page}>
            {t('page', pill)}
          </span>
        ) : (
          // The pill's room is kept on every view (tv.css), so the room for the cards, and with it the number of
          // standings pages and the length of a round, never changes when the pill comes or goes (#1318).
          <span className="tv-game-pill tv-page-pill-slot" aria-hidden="true">{'\u00a0'}</span>
        )}
        <TvProgress progress={progress} />
      </section>

      <TvFit onArea={onArea}>
        {view === 'standings' ? (
          shownStandings ? (
            <TvStandings division={shownStandings.division} groups={shownStandings.groups} />
          ) : (
            <div className="tv-standings-divisions">
              {groupDivisions.filter((d) => d.groups.length > 0).map((division) => (
                <section key={division.id} className="tv-standings-division" data-division-id={division.id}>
                  <h2 className="tv-standings-division-title">{t('title.standingsDivision', { division: division.name })}</h2>
                  <TvStandings division={division} groups={division.groups} />
                </section>
              ))}
            </div>
          )
        ) : view === 'bracket' && shownBracket ? (
          <TvBracket division={shownBracket} live={live} />
        ) : view === 'sponsors' ? (
          <TvSponsors sponsors={sponsors} />
        ) : view === 'support' && tournament && support ? (
          <TvSupport support={support} tournamentName={tournament.name} />
        ) : (
          <TvTables query={tables} tables={pages[page] ?? []} live={live} now={serverNow} />
        )}
      </TvFit>

      <footer className="tv-footer">
        <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
        {tournament && <span>{upper(tournament.name)} {t('separator')} {year}</span>}
        {fullscreen.supported && (
          <button type="button" className="tv-exit tv-fullscreen" onClick={fullscreen.toggle}>
            {fullscreen.active ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            {fullscreen.active ? t('fullscreen.leave') : t('fullscreen.enter')}
          </button>
        )}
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

/**
 * The group standings of one division at TV scale (#1318: a page never mixes divisions), composed from the prototype's
 * TV card and the Groups tab's standings columns.
 */
function TvStandings({ division, groups }: { division: Division; groups: Group[] }) {
  const { t } = useTranslation('tv');
  return (
    <section className="tv-standings" aria-label={t('title.standingsDivision', { division: division.name })} data-division-id={division.id}>
      {groups.map((group) => (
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
