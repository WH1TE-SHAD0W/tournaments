import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Trophy, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';
import { fetchDivisions } from '../groups/api';
import type { PublicBracket } from '../dashboard/playoffs/bracket-api';
import { fetchBracketPreview, previewKey } from './playoffs-api';
import { overviewPairs, overviewState, type OverviewState } from './playoffs-model';

/** The chosen tournament's public bracket (DSH-005 shape: names and results only), for the cards' pairings. */
async function fetchTournamentBracket(tournamentId: string, signal?: AbortSignal): Promise<PublicBracket> {
  const res = await api.api.public.t[':tournamentId'].bracket.$get({ param: { tournamentId } }, { init: { signal } });
  if (!res.ok) throw new Error('bracket');
  return (await res.json()) as PublicBracket;
}

const overviewBracketKey = (tournamentId: string) => adminKey('playoffs', 'overview', tournamentId);

const STATE_CLASS: Record<OverviewState, string> = {
  generated: 'text-success',
  ready: 'text-primary',
  blocked: 'text-warning',
  waiting: 'text-muted-foreground',
};

/**
 * The bracket section's division cards (#1118; BRK-001, BRK-004 read only), ported from the AI Studio `BracketView`:
 * a card per division with its play-off state and, once the bracket is confirmed, its first-round pairings. "Otvoriť
 * skupiny" opens our groups screen for that division; "Otvoriť pavúk" opens the preview below for it, also while it
 * is not ready (the preview says why). The bracket is generated only in the preview (BRK-002), never here.
 */
export function BracketOverview({ tournamentId, onOpenBracket }: { tournamentId: string; onOpenBracket: (divisionId: string) => void }) {
  const { t } = useTranslation('playoffs');
  const { t: tDivisions } = useTranslation('divisions');
  const queryClient = useQueryClient();
  const divisionsQuery = useQuery({ queryKey: adminKey('divisions'), queryFn: () => fetchDivisions(queryClient) });
  const divisions = divisionsQuery.data ?? [];
  const bracketQuery = useQuery({
    queryKey: overviewBracketKey(tournamentId),
    queryFn: ({ signal }) => fetchTournamentBracket(tournamentId, signal),
  });
  // The preview tells whether the group stage is complete; it is the same read (and cache entry) as the preview below.
  const previews = useQueries({
    queries: divisions.map((d) => ({
      queryKey: previewKey(d.id),
      queryFn: () => fetchBracketPreview(queryClient, d.id),
      enabled: d.stage === 'group_stage',
    })),
  });

  return (
    <section aria-label={t('overview.regionLabel')} className="space-y-4">
      {divisionsQuery.isPending && <p className="text-sm text-muted-foreground" role="status">{t('overview.loading')}</p>}
      {divisionsQuery.isError && <p className="text-sm text-muted-foreground" role="alert">{t('overview.failed')}</p>}
      {divisionsQuery.isSuccess && divisions.length === 0 && (
        <div className="rounded-xl border border-border bg-card px-6 py-16 text-center">
          <Trophy aria-hidden="true" className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium text-foreground">{t('overview.empty')}</p>
        </div>
      )}

      {divisions.length > 0 && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {divisions.map((division, index) => {
            const rounds = bracketQuery.data?.divisions.find((d) => d.id === division.id)?.rounds ?? [];
            const pairs = overviewPairs(rounds);
            const state = overviewState(division.stage, previews[index]?.data, pairs.length);
            return (
              <article
                key={division.id}
                data-division-id={division.id}
                className={`flex min-w-0 flex-col justify-between rounded-xl border p-5 ${
                  state === 'generated' ? 'border-primary/40 bg-primary/5' : 'border-border bg-card'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    <span>{tDivisions(`screen.stage.names.${division.stage}`)}</span>
                    <span className={STATE_CLASS[state]}>{t(`overview.state.${state}`)}</span>
                  </div>
                  <h2 className="mt-2 break-words text-xl font-bold text-foreground [overflow-wrap:anywhere]">{division.name}</h2>

                  {pairs.length > 0 ? (
                    <ul className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {pairs.map((pair) => (
                        <li key={pair.id} className="min-w-0 rounded-md border border-border bg-background px-3 py-2.5 text-xs">
                          <div className="mb-1 flex items-center gap-1.5 font-mono text-[11px] font-semibold text-primary">
                            <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                            <span>{t('overview.pair', { number: pair.number })}</span>
                          </div>
                          <div className="truncate font-semibold text-foreground">{pair.playerA ?? t('overview.unknown')}</div>
                          <div className="my-0.5 text-[11px] text-muted-foreground">{t('overview.versus')}</div>
                          <div className="truncate font-semibold text-foreground">{pair.playerB ?? t('overview.unknown')}</div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-xs text-muted-foreground" role={state === 'generated' && bracketQuery.isError ? 'alert' : undefined}>
                      {t(state === 'generated' ? (bracketQuery.isError ? 'overview.pairsFailed' : 'overview.generatedText') : `overview.${state}Text`)}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
                  <Link
                    to="/admin/t/$tournamentId/groups"
                    params={{ tournamentId }}
                    search={{ divisions: division.id }}
                    aria-label={t('overview.openGroupsLabel', { name: division.name })}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-muted px-3 text-xs font-semibold text-foreground hover:border-muted-foreground"
                  >
                    <Users aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{t('overview.openGroups')}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => onOpenBracket(division.id)}
                    aria-label={t('overview.openBracketLabel', { name: division.name })}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-[filter] hover:brightness-110"
                  >
                    <Trophy aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>{t('overview.openBracket')}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
