import '../dashboard/dashboard.css';
import './tv.css';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { liveKeys, type LiveScore } from '@/lib/live';
import { fetchStandings, type PublicStandings } from '../dashboard/public-api';
import { usePublicLive } from '../dashboard/usePublicLive';
import { eventDateLabel, useTournament } from '../dashboard/useTournament';
import { fetchBracket, type PublicBracketDivision } from '../dashboard/playoffs/bracket-api';
import { layoutBracket } from '../dashboard/playoffs/bracket-layout';
import { BRACKET_CARD, BRACKET_COLUMN, BRACKET_GAP, BRACKET_UNIT, DivisionBracket } from '../dashboard/playoffs/PlayoffsTab';
import { tvCycleAt, tvSlideAt, tvTablePages, type TvView } from './rotation';
import { fetchTables, type PublicTable } from './tv-api';
import { TvTableCard } from './TvTableCard';

/** While a read fails the TV asks again this often: it has no controls, so nobody can press "retry" (DSH-007 item 1). */
export const TV_RETRY_MS = 3_000;
/** How often the screen looks at the clock to move the rotation on. */
export const TV_TICK_MS = 1_000;
/** The room a bracket has at 1920×1080 between the title and the footer; the diagram is scaled to fit it. */
export const TV_BRACKET_AREA = { width: 1720, height: 700 } as const;
/** The bracket's own head (division tag and title) and the third-place block under the final, in diagram pixels. */
const BRACKET_HEAD = 72;
const BRACKET_THIRD = BRACKET_CARD + 44;

export interface TvScreenProps {
  /** The clock, injected so tests can drive the rotation; `Date.now` by default. */
  now?: () => number;
}

const retryOnError = (query: { state: { status: string } }) => (query.state.status === 'error' ? TV_RETRY_MS : false);

/** The time since the screen opened, read from the injected clock once a second. */
function useElapsed(now: () => number): number {
  const [start] = useState(now);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setElapsed(now() - start), TV_TICK_MS);
    return () => clearInterval(id);
  }, [now, start]);
  return elapsed;
}

/**
 * TV mode (DSH-007), ported from the prototype's `LiveTvMode` for a plain browser at 1920×1080: large type, high
 * contrast and no controls (no links, buttons or sound; the prototype's "Späť na turnaj" is not built). One card per
 * table (`TvTableCard`: label, status, full names (item 5), sets won and the points), live through the shared socket
 * (`lib/live`). Every 2 minutes the group standings show for 20 s (item 4). More than 6 tables are split evenly over
 * two pages that alternate every 15 s on the injected clock (item 3, #359), with a "STRANA 1 / 2" pill. When a division
 * has playoffs, the bracket diagram follows the standings for 20 s (item 4, #439), one division per round in turn. The
 * card's other parts come with their own issues.
 */
export function TvScreen({ now = Date.now }: TvScreenProps) {
  const { t } = useTranslation('tv');
  const tournament = useTournament().data;
  const tables = useQuery({
    queryKey: liveKeys.tables(),
    queryFn: ({ signal }) => fetchTables(signal),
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
  const elapsed = useElapsed(now);
  const rotation = { standings: groups.length > 0, bracket: brackets.length > 0, pages: pages.length };
  const slide = tvSlideAt(elapsed, rotation);
  const view: TvView = slide.view;
  const page = Math.min(slide.page, pages.length - 1);
  const shownBracket = brackets.length > 0 ? brackets[tvCycleAt(elapsed, rotation) % brackets.length] : undefined;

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
        <div className="tv-live"><span className="live-pulse" aria-hidden="true" />{t('live')}</div>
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
        <TvTables query={tables} tables={pages[page] ?? []} live={live} />
      )}

      <footer className="tv-footer">
        <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span> {t('brand.series')}</span>
        {tournament && <span>{upper(tournament.name)} {t('separator')} {year}</span>}
      </footer>
    </main>
  );
}

function TvTables({
  query,
  tables,
  live,
}: {
  query: { data?: { tables: PublicTable[] }; isPending: boolean; isError: boolean };
  /** The tables of the page on screen. */
  tables: PublicTable[];
  live: Map<string, LiveScore>;
}) {
  const { t } = useTranslation('tv');
  if (query.isPending) return <p className="tv-state" role="status">{t('tables.loading')}</p>;
  if (query.isError && !query.data) return <p className="tv-state" role="alert">{t('tables.error')}</p>;
  if (tables.length === 0) return <p className="tv-state" role="status">{t('tables.empty')}</p>;
  return (
    <section className="tv-courts" aria-label={t('tables.label')}>
      {tables.map((table) => (
        <TvTableCard key={table.id} table={table} live={table.current ? live.get(table.current.matchId) : undefined} />
      ))}
    </section>
  );
}

/** How much the diagram is scaled so a whole bracket fits the TV: larger for a small bracket, smaller for a big one. */
export function tvBracketZoom(division: PublicBracketDivision): number {
  const rounds = division.rounds.filter((r) => r.matches.length > 0);
  const layout = layoutBracket(rounds);
  const width = (layout.columns.length - 1) * (BRACKET_COLUMN + BRACKET_GAP) + BRACKET_COLUMN;
  const height = BRACKET_HEAD + layout.height * BRACKET_UNIT + (division.thirdPlace ? BRACKET_THIRD : 0);
  const zoom = Math.min(1.6, TV_BRACKET_AREA.width / width, TV_BRACKET_AREA.height / height);
  return Math.max(0.4, Math.round(zoom * 100) / 100);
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
