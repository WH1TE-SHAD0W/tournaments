import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Users, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cutLineAfter } from '@tournaments/rules';
import { liveKeys, type LiveScore } from '@/lib/live';
import { SmallTables } from '@/components/SmallTables';
import { MatchRow } from './MatchRow';
import { fetchStandings, type PublicStandings } from './public-api';
import { usePublicLive } from './usePublicLive';

type Division = PublicStandings['divisions'][number];
type Group = Division['groups'][number];
type Row = Group['standings'][number];
type Mark = 'in' | 'tie' | null;

const FINAL = new Set(['completed', 'walkover', 'retired']);

/**
 * The Groups tab (DSH-004 item 1), ported from the prototype's `GroupsView`: one card per locked group of every
 * division (the server hides a group until it is locked, DSH-004 Default) with its standings (RUL-007 points, the
 * RUL-008 order as the server ranks it) and its fixtures as the prototype's match rows. Live (DSH-001 item 2): the
 * standings query sits under `liveKeys.standings()`, so a standings or stage refresh reads it again; score taps move
 * the points of a fixture in play, and any other table change reads it again.
 *
 * The cut line (DSH-004 item 2, BRK-002 item 2) comes from the server's `qualifiers`: players who go through are
 * green with the prototype's "POSTUPUJE" mark and a green line after the last of them; players tied for the last
 * spot are orange, the line goes below the whole tied block, and tapping their mark explains that the organisers
 * decide (owner's answer, 2026-12-18). Colour is never the only signal: each mark is also text.
 */
export function GroupsTab() {
  const { t } = useTranslation('dashboard');
  const standings = useQuery({
    queryKey: liveKeys.standings(),
    queryFn: ({ signal }) => fetchStandings(signal),
  });
  const { refetch } = standings;
  const live = usePublicLive(() => void refetch({ cancelRefetch: false }));

  if (standings.isPending) {
    return <p className="tab-state" role="status">{t('groups.loading')}</p>;
  }
  if (standings.isError && !standings.data) {
    return (
      <div className="tab-state tab-error" role="alert">
        <CircleAlert aria-hidden="true" />
        <strong>{t('groups.error')}</strong>
        <button type="button" className="outline-action" onClick={() => void standings.refetch()}>
          {t('groups.retry')}
        </button>
      </div>
    );
  }
  const cards = standings.data.divisions.flatMap((division) => division.groups.map((group) => ({ division, group })));
  if (cards.length === 0) {
    return (
      <div className="tab-state" role="status">
        <span className="coming-soon-icon" aria-hidden="true"><Users /></span>
        <strong>{t('groups.empty')}</strong>
        <span>{t('groups.emptyText')}</span>
      </div>
    );
  }
  return (
    <div className="groups-grid">
      {cards.map(({ division, group }) => (
        <GroupCard key={group.id} division={division} group={group} live={live} />
      ))}
    </div>
  );
}

function GroupCard({ division, group, live }: { division: Division; group: Group; live: Map<string, LiveScore> }) {
  const { t } = useTranslation(['dashboard', 'groups']);
  const counted = group.fixtures.filter((f) => f.status !== 'cancelled');
  const played = counted.filter((f) => FINAL.has(f.status)).length;
  const headingId = `group-${group.id}`;
  const q = division.qualifiers;
  const shown = q.status !== 'none';
  const qualified = new Set(q.qualified);
  const tied = new Set(q.tied);
  const markOf = (playerId: string): Mark => (!shown ? null : qualified.has(playerId) ? 'in' : tied.has(playerId) ? 'tie' : null);
  const marks = group.standings.map((row) => markOf(row.playerId));
  // DSH-004 items 2 and 4 (ADM-019 item 6): the rules package says which row the line is drawn under, so it follows
  // the last eligible qualifier and a skipped club player (ADM-018) sits above or below it by their rank.
  // BRK-002 item 4: when everyone advances from one group there is no line, also above a club or withdrawn player.
  const cutAfter = shown && !q.everyone ? cutLineAfter(group.standings.map((row) => row.playerId), qualified, tied) : -1;
  const [tieOpen, setTieOpen] = useState(false);
  return (
    <article className="group-card" aria-labelledby={headingId} data-group-id={group.id}>
      <div className="group-card-head">
        <div>
          <span className="division-tag">{division.name}</span>
          <h3 id={headingId}>{group.name}</h3>
        </div>
        {shown && (
          <span className="public-qualifier-label">
            {q.mode === 'per_group' ? t('groups.qualifiersPerGroup', { count: q.count }) : t('groups.qualifiersTotal', { count: q.count })}
            {q.status === 'provisional' && <small>{t('groups.provisional')}</small>}
          </span>
        )}
      </div>
      <StandingsTable
        label={t('groups.standings', { division: division.name, name: group.name })}
        rows={group.standings}
        marks={marks}
        cutAfter={cutAfter}
        onTieMark={() => setTieOpen(true)}
      />
      <SmallTables
        standings={group.standings}
        tables={group.smallTables}
        renderTable={(rows) => <StandingsTable label={t('smallTable.caption', { ns: 'groups', name: `${division.name}, ${group.name}` })} rows={rows} />}
      />
      {tieOpen && <TieNote onClose={() => setTieOpen(false)} />}
      <div className="group-fixtures">
        <span className="eyebrow">{t('groups.fixtures')}</span>
        {group.fixtures.length === 0 ? (
          <p>{t('groups.noFixtures')}</p>
        ) : (
          group.fixtures.map((fixture) => (
            <MatchRow key={fixture.id} match={fixture} live={live.get(fixture.id)} showTable />
          ))
        )}
      </div>
      <div className="group-progress">
        <span>{t('groups.stage')}</span>
        <span>{t('groups.progress', { played, total: counted.length })}</span>
      </div>
    </article>
  );
}

/**
 * A group's table with the columns of DSH-004 item 5; the small tables under it (item 6) are drawn by the same component,
 * without the marks and the cut line.
 */
function StandingsTable({ label, rows, marks, cutAfter = -1, onTieMark }: {
  label: string;
  rows: readonly Row[];
  marks?: readonly Mark[];
  cutAfter?: number;
  onTieMark?: () => void;
}) {
  const { t } = useTranslation(['dashboard', 'groups']);
  return (
    <div className="standings-table" role="table" aria-label={label}>
      <div className="standings-head" role="row">
        <span role="columnheader">{t('groups.player')}</span>
        {(['played', 'won', 'lost'] as const).map((column) => (
          <span key={column} role="columnheader" title={t(`standings.${column}Title`, { ns: 'groups' })} aria-label={t(`standings.${column}Title`, { ns: 'groups' })}>
            {t(`standings.${column}`, { ns: 'groups' })}
          </span>
        ))}
        <span role="columnheader">{t('groups.sets')}</span>
        <span role="columnheader">{t('groups.points')}</span>
      </div>
      {rows.map((row, index) => (
        <div
          className={[
            'standings-row',
            marks?.[index] === 'in' ? 'standings-advancing' : '',
            marks?.[index] === 'tie' ? 'standings-tied' : '',
            index === cutAfter ? (marks?.[index] === 'tie' ? 'standings-cut standings-cut-tie' : 'standings-cut') : '',
          ].filter(Boolean).join(' ')}
          role="row"
          key={row.playerId}
          data-mark={marks?.[index] ?? undefined}
        >
          <span className="standings-player" role="cell">
            <b>{row.position}</b>
            <span className="standings-name">{row.name}</span>
            {marks?.[index] === 'in' && <em>{t('groups.advancing')}</em>}
            {/* DSH-004 item 3 (ADM-018): ranked here, never a qualifier; the club flag itself is never shown. */}
            {marks && row.ineligible && <em className="standings-ineligible">{t('groups.ineligible')}</em>}
            {marks?.[index] === 'tie' && (
              <button type="button" className="standings-tie-mark" aria-haspopup="dialog" onClick={onTieMark}>
                {t('groups.tieMark')}
              </button>
            )}
          </span>
          <span role="cell">{row.played}</span>
          <span role="cell">{row.won}</span>
          <span role="cell">{row.lost}</span>
          <span role="cell">{t('groups.setsValue', { won: row.setsFor, lost: row.setsAgainst })}</span>
          <strong role="cell">{t('groups.pointsValue', { won: row.pointsFor, lost: row.pointsAgainst })}</strong>
        </div>
      ))}
    </div>
  );
}

/** The popup a tied mark opens: the tie for the last spot waits for the organisers' decision (BRK-003). */
function TieNote({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('dashboard');
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="standings-tie-note" role="dialog" aria-labelledby={titleId}>
      <strong id={titleId}>{t('groups.tieTitle')}</strong>
      <p>{t('groups.tieText')}</p>
      <button ref={closeRef} type="button" className="icon-button" aria-label={t('groups.tieClose')} onClick={onClose}>
        <X aria-hidden="true" />
      </button>
    </div>
  );
}
