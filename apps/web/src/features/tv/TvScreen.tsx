import { useTournamentId } from '@/lib/tournament-path';
import '../dashboard/dashboard.css';
import './tv.css';
import './tv-projector.css';
import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { Maximize, Minimize, X } from 'lucide-react';
import { liveKeys, useLiveConnection, type LiveScore } from '@/lib/live';
import { fetchStandings, type PublicStandings } from '../dashboard/public-api';
import { useProgress } from '../dashboard/progress';
import { useTheme } from '../dashboard/theme';
import { usePublicLive } from '../dashboard/usePublicLive';
import { eventDateLabel, useTournament } from '../dashboard/useTournament';
import { fetchBracket, type PublicBracketDivision } from '../dashboard/playoffs/bracket-api';
import { DivisionBracket } from '../dashboard/playoffs/PlayoffsTab';
import { tvBracketZoom } from './bracket-zoom';
import { playoffParts } from './playoff-parts';
import { ProjectorPlayoff } from './ProjectorPlayoff';
import { TV_PROJECTOR_STANDINGS, TV_STAGE, tvDivisionStandingsPages, tvSlide, tvTablePages, type TvSlide } from './rotation';
import { useTvRotation } from './useTvRotation';
import { useTvAwake } from './useTvAwake';
import { TvControls } from './TvControls';
import { TvLookToggle } from './TvLookToggle';
import { ProjectorHeader } from './ProjectorHeader';
import { ProjectorTableCard } from './ProjectorTableCard';
import { readTvLook, writeTvLook, type TvLook } from './tv-prefs';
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
export { TV_TICK_MS } from './useTvRotation';

export interface TvScreenProps {
  /** The clock, injected so tests can drive the rotation; `Date.now` by default. */
  now?: () => number;
}

const retryOnError = (query: { state: { status: string } }) => (query.state.status === 'error' ? TV_RETRY_MS : false);

/**
 * A button pressed with the mouse or a finger gives the focus back, so Space pauses the TV and does not press that button
 * again (DSH-007 item 15). A press from the keyboard has no click count and keeps its focus.
 */
function releaseFocus(event: MouseEvent) {
  if (event.detail > 0 && event.target instanceof Element) event.target.closest('button')?.blur();
}

/**
 * TV mode (DSH-007), ported from the prototype's `LiveTvMode` for a plain browser at 1920×1080: large type, high
 * contrast and its controls in the footer: the "Späť na turnaj" exit link (#1000), a fullscreen toggle where the browser
 * supports it (item 1, #1310) and the rotation controls (`TvControls`, items 8 to 16, #1626); no sound. Every view sits
 * in `TvFit`, scaled down when it would not fit the screen; the group standings are split per division into pages of whole groups, in the divisions screen's order,
 * each page headed with its division's name, and every page shows in the same round, 20 s each (item 4, #1310, #1318).
 * One card per table (`TvTableCard`: label, status, full names (item 5), sets won and the points), live through the
 * shared socket (`lib/live`). More than 6 tables are split evenly over two pages that alternate every 15 s on the
 * injected clock (item 3, #359); every view with more than one page has a "STRANA x / y" pill (#1318). When a division
 * has playoffs, its bracket follows the standings for 40 s (item 4, #439, #1503), one division per round in turn, and it has no standings pages; the sponsors, when there are any, follow for 20 s (SPN-008) and the support page, while support is on, ends the round for 20 s (SPN-013). While the live
 * connection is down (items 6, LIV-006 item 3, #360) every view keeps its last data (a failed read never clears it)
 * and the header's "NAŽIVO" gives way to a small "BEZ SPOJENIA" badge, the dashboard's offline dot (`sync-state`);
 * the screen reads again every 3 s meanwhile and once on reconnect (`usePublicLive`), and the badge then goes. The
 * card's other parts come with their own issues. The toggle in the header switches this TV to the projector mode and back
 * (item 18, #1698): the same pages, data and controls, drawn by tv-projector.css, `ProjectorHeader` and `ProjectorTableCard`.
 */
export function TvScreen({ now = Date.now }: TvScreenProps) {
  const { t } = useTranslation('tv');
  // PLT-012 items 1 and 4 (#1691): the TV follows the light or dark theme chosen on the public pages. It is outside
  // PublicShell, whose theme class goes when it unmounts, so it sets the stored theme itself; it shows no toggle.
  useTheme();
  const tournamentId = useTournamentId();
  const tournament = useTournament().data;
  // DSH-007 item 18: this TV's look, kept in its browser.
  const [look, setLook] = useState<TvLook>(() => readTvLook(tournamentId));
  const projector = look === 'projector';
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
    ? tvDivisionStandingsPages(groupDivisions, (d) => d.groups, (g) => g.standings.length, area, projector ? TV_PROJECTOR_STANDINGS : undefined)
    : [];
  const standingsCount = area ? standingsPages.length : groups.length > 0 ? 1 : 0;
  // Each page is named by its division and its place among that division's pages, so the rotation finds it again when
  // another division's pages appear or go (item 8).
  const standingsKeys = area
    ? standingsPages.map((p, i) => `${p.division.id}:${i - standingsPages.findIndex((first) => first.division.id === p.division.id)}`)
    : groups.length > 0 ? ['all'] : [];
  // DSH-007 item 18: in the projector mode a bracket is shown in parts, each a step of the round.
  const playoffs = new Map(projector ? brackets.map((d) => [d.id, playoffParts(d)] as const) : []);
  const rotation = useTvRotation(
    {
      standings: standingsKeys,
      brackets: brackets.map((d) => d.id),
      bracketParts: Object.fromEntries([...playoffs].map(([id, { parts }]) => [id, parts.length])),
      sponsors: sponsors.length > 0,
      support: !!support,
      pages: pages.length,
    },
    tournamentId,
    now,
  );
  // The cards' countdowns tick in server time: the injected clock plus the offset from the tables read (tv-clock.ts).
  const serverNow = rotation.at + tvClockOffset();
  const slide = tvSlide(rotation.position, rotation.plan);
  const { view, page } = slide;
  const changeLook = (next: TvLook) => {
    setLook(next);
    // Today's support page never reports its room (below), so the projector's larger one must not stay for the standings.
    if (next === 'standard' && view === 'support') setArea((prev) => prev && TV_STAGE);
    writeTvLook(tournamentId, next);
  };
  // Set before the browser reports the room's new size. In the projector mode every page has the same room.
  useLayoutEffect(() => {
    supportShown.current = view === 'support' && !projector;
  }, [view, projector]);
  const shownBracket = brackets.find((d) => d.id === rotation.position.turn);
  // The tables' read has the score of each match in play too, for the moments before or without the live feed.
  const scores = new Map<string, LiveScore>();
  for (const { current } of tables.data?.tables ?? []) {
    if (!current) continue;
    const { sets, points, setIndex, server, timeoutEndsAt } = current;
    scores.set(current.matchId, { match: current.matchId, sets: [sets[0] ?? 0, sets[1] ?? 0], points: [points[0] ?? 0, points[1] ?? 0], setIndex, server, timeoutEndsAt });
  }
  live.forEach((score, matchId) => scores.set(matchId, score));
  const shownParts = shownBracket && playoffs.get(shownBracket.id);
  const partsCount = shownParts?.parts.length ?? 1;
  // The page pill (#1318): the tables' pages, the standings pages counted across the divisions, or a bracket's parts.
  const pill =
    view === 'tables' && pages.length > 1
      ? { page: page + 1, pages: pages.length }
      : view === 'standings' && standingsCount > 1
        ? { page: page + 1, pages: standingsCount }
        : view === 'bracket' && partsCount > 1
          ? { page: page + 1, pages: partsCount }
          : null;
  const fullscreen = useFullscreen();
  const { awake, bar: controlsRef, toggle: toggleRef, guard } = useTvAwake(area !== null);

  // DSH-007 item 6, LIV-006 item 3: while the socket is wanted but down, the last data stays and a badge says so.
  const connection = useLiveConnection();
  const offline = connection.wanted && !connection.connected;

  const upper = (text: string) => text.toLocaleUpperCase('sk');
  /** A page's heading; a standings page is headed with its division (item 4). */
  const titleOf = (s: TvSlide) => {
    const division = s.view === 'standings' ? standingsPages[s.page]?.division : undefined;
    return division ? t('title.standingsDivision', { division: division.name }) : t(`title.${s.view}`);
  };
  /** A page's name on the controls (item 9). */
  const nameOf = (s: TvSlide) => {
    if (s.view === 'tables') return t('controls.names.tables');
    if (s.view === 'bracket' && shownBracket) {
      const names = { title: titleOf(s), division: shownBracket.name };
      return partsCount > 1 ? t('controls.names.bracketPart', { ...names, page: s.page + 1, pages: partsCount }) : t('controls.names.bracket', names);
    }
    if (s.view === 'standings' && standingsCount > 1) return t('controls.names.standings', { title: titleOf(s), page: s.page + 1, pages: standingsCount });
    return titleOf(s);
  };
  /** A page's content, for the screen and for the controls' previews (item 9). */
  const contentOf = (s: TvSlide) => {
    if (s.view === 'standings') {
      const shown = standingsPages[s.page];
      if (shown) return <TvStandings division={shown.division} groups={shown.groups} />;
      return (
        <div className="tv-standings-divisions">
          {groupDivisions.filter((d) => d.groups.length > 0).map((division) => (
            <section key={division.id} className="tv-standings-division" data-division-id={division.id}>
              <h2 className="tv-standings-division-title">{t('title.standingsDivision', { division: division.name })}</h2>
              <TvStandings division={division} groups={division.groups} />
            </section>
          ))}
        </div>
      );
    }
    if (s.view === 'bracket' && shownBracket) {
      return shownParts ? <ProjectorPlayoff division={shownBracket} parts={shownParts} index={s.page} live={scores} /> : <TvBracket division={shownBracket} live={live} />;
    }
    if (s.view === 'sponsors') return <TvSponsors sponsors={sponsors} />;
    if (s.view === 'support' && tournament && support) return <TvSupport support={support} tournamentName={tournament.name} />;
    return <TvTables query={tables} tables={pages[s.page] ?? []} live={live} now={serverNow} projector={projector} />;
  };
  const year = tournament ? tournament.date.slice(0, 4) : '';

  return (
    <main className={projector ? 'tv-mode tv-projector' : 'tv-mode'} data-view={view}>
      <header className="tv-header">
        {projector ? (
          <ProjectorHeader
            title={view === 'bracket' && shownBracket ? t('controls.names.bracket', { title: titleOf(slide), division: shownBracket.name }) : titleOf(slide)}
            event={tournament ? [eventDateLabel(tournament.date), upper(tournament.name), upper(tournament.venue)].join(` ${t('separator')} `) : null}
            progress={progress}
            pill={pill}
          />
        ) : (
          <>
            <span className="brand">
              <BrandLogo className="brand-mark" />
              <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
            </span>
            {tournament && (
              <span className="tv-event-name">
                {upper(tournament.name)} <span aria-hidden="true">{t('separator')}</span> {upper(tournament.venue)}
              </span>
            )}
          </>
        )}
        {/* One element in both looks, so the toggle keeps the keyboard's focus when it is pressed. */}
        <div className="tv-header-side" onClick={releaseFocus}>
          <TvLookToggle ref={toggleRef} look={look} awake={awake} guard={guard} onChange={changeLook} />
          {projector && rotation.position.paused && <span className="tv-wall-paused">{t('controls.paused')}</span>}
          {offline ? (
            <div className="tv-live sync-state tv-offline" data-state="offline">
              <span className="sync-dot" aria-hidden="true" />
              {t('offline')}
            </div>
          ) : projector && rotation.position.paused ? null : (
            <div className="tv-live"><span className="live-pulse" aria-hidden="true" />{t('live')}</div>
          )}
        </div>
      </header>
      {!projector && (
        <section className="tv-title">
          {tournament && (
            <span className="eyebrow">
              {eventDateLabel(tournament.date)} {t('separator')} {upper(tournament.venue)}
            </span>
          )}
          <h1>{titleOf(slide)}</h1>
          <p>{t('subtitle')}</p>
          {pill ? (
            <span className="tv-game-pill tv-page-pill" data-page={pill.page}>
              {t('page', pill)}
            </span>
          ) : rotation.position.paused ? null : (
            // The pill's room is kept on every view (tv.css), so the room for the cards, and with it the number of
            // standings pages and the length of a round, never changes when the pill comes or goes (#1318).
            <span className="tv-game-pill tv-page-pill-slot" aria-hidden="true">{'\u00a0'}</span>
          )}
          {rotation.position.paused && <span className="tv-game-pill tv-page-pill tv-paused">{t('controls.paused')}</span>}
          <TvProgress progress={progress} />
        </section>
      )}

      <TvFit onArea={onArea}>{contentOf(slide)}</TvFit>

      <footer className="tv-footer" onClick={releaseFocus}>
        <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
        {tournament && <span>{upper(tournament.name)} {t('separator')} {year}</span>}
        <TvControls
          rotation={rotation}
          bar={controlsRef}
          awake={awake}
          guard={guard}
          fits={area !== null}
          room={area ?? TV_STAGE}
          nameOf={nameOf}
          titleOf={titleOf}
          contentOf={contentOf}
        />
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
  projector,
}: {
  query: { data?: { tables: PublicTable[] }; isPending: boolean; isError: boolean };
  /** The tables of the page on screen. */
  tables: PublicTable[];
  live: Map<string, LiveScore>;
  /** The TV's clock in server time, for the timeout countdowns. */
  now: number;
  projector: boolean;
}) {
  const { t } = useTranslation('tv');
  // ADM-002 item 1: the used-timeout icon follows the tournament's setting, on until the read says otherwise.
  const showTimeoutIcon = useTournament().data?.tvTimeoutIcon ?? true;
  if (query.isPending) return <p className="tv-state" role="status">{t('tables.loading')}</p>;
  if (query.isError && !query.data) return <p className="tv-state" role="alert">{t('tables.error')}</p>;
  if (tables.length === 0) return <p className="tv-state" role="status">{t('tables.empty')}</p>;
  if (projector) {
    // The design's three layouts: 2, 4 or 6 cards to a screen, whichever holds this page's tables.
    const density = tables.length <= 2 ? 2 : tables.length <= 4 ? 4 : 6;
    return (
      <section className="tv-wall" data-density={density} aria-label={t('tables.label')}>
        {tables.map((table) => (
          <ProjectorTableCard key={table.id} table={table} live={table.current ? live.get(table.current.matchId) : undefined} now={now} density={density} showTimeoutIcon={showTimeoutIcon} />
        ))}
      </section>
    );
  }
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
