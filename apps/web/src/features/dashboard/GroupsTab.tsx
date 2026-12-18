import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { liveKeys, type LiveScore } from '@/lib/live';
import { MatchRow } from './MatchRow';
import { fetchStandings, type PublicStandings } from './public-api';
import { usePublicLive } from './usePublicLive';

type Division = PublicStandings['divisions'][number];
type Group = Division['groups'][number];

const FINAL = new Set(['completed', 'walkover', 'retired']);

/**
 * The Groups tab (DSH-004 item 1), ported from the prototype's `GroupsView`: one card per locked group of every
 * division (the server hides a group until it is locked, DSH-004 Default) with its standings (RUL-007 points, the
 * RUL-008 order as the server ranks it) and its fixtures as the prototype's match rows. Live (DSH-001 item 2): the
 * standings query sits under `liveKeys.standings()`, so a standings or stage refresh reads it again; score taps move
 * the points of a fixture in play, and any other table change reads it again.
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
  const { t } = useTranslation('dashboard');
  const counted = group.fixtures.filter((f) => f.status !== 'cancelled');
  const played = counted.filter((f) => FINAL.has(f.status)).length;
  const headingId = `group-${group.id}`;
  return (
    <article className="group-card" aria-labelledby={headingId} data-group-id={group.id}>
      <div className="group-card-head">
        <div>
          <span className="division-tag">{division.name}</span>
          <h3 id={headingId}>{group.name}</h3>
        </div>
      </div>
      <div className="standings-table" role="table" aria-label={t('groups.standings', { division: division.name, name: group.name })}>
        <div className="standings-head" role="row">
          <span role="columnheader">{t('groups.player')}</span>
          <span role="columnheader">{t('groups.won')}</span>
          <span role="columnheader">{t('groups.sets')}</span>
          <span role="columnheader">{t('groups.points')}</span>
        </div>
        {group.standings.map((row) => (
          <div className="standings-row" role="row" key={row.playerId}>
            <span className="standings-player" role="cell">
              <b>{row.position}</b>
              {row.name}
            </span>
            <span role="cell">{row.won}</span>
            <span role="cell">{t('groups.setsValue', { won: row.setsFor, lost: row.setsAgainst })}</span>
            <strong role="cell">{row.points}</strong>
          </div>
        ))}
      </div>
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
