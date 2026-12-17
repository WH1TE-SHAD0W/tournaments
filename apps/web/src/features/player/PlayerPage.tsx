import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MapPin } from 'lucide-react';
import type { TFunction } from 'i18next';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import {
  calledView,
  divisionCompleted,
  groupView,
  orderMatches,
  resultOf,
  setScores,
  tableDisplay,
  type CalledView,
  type PlayerPageData,
  type PlayerPageMatch,
  type ResultView,
} from './player-model';

/** The page asks again every 30 s, so a banner comes without the socket (TAB-005 AC2). */
export const PLAYER_POLL_MS = 30_000;
/** A phone that comes back to the front asks again after a random 0 to 1 s: many phones do not ask in step. */
export const PLAYER_VISIBLE_JITTER_MS = 1_000;

/** One request for the page. The token is in this request only: never in a query key, a title or the log. */
async function fetchPlayerPage(token: string, signal: AbortSignal): Promise<PlayerPageData> {
  const res = await api.api.player.$get({ query: { token } }, { init: { signal } });
  return (await res.json()) as PlayerPageData;
}

function isGone(error: unknown): boolean {
  return error instanceof RpcError && error.status === 404 && error.code === 'NOT_FOUND';
}

/**
 * The player's page (DSH-006, REG-003 item 3). The first answer comes from the placeholder, which already asked the
 * server for the token; `initialData` is that answer, so the page does not ask twice. Then the page asks again every
 * 30 s, when the phone comes back to the front, and on reconnect. A failed refetch keeps what is shown and says it
 * may be old; a NOT_FOUND (the player was deleted or merged away) hands over to the placeholder's neutral page.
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
  const queryClient = useQueryClient();
  // Per mount, never the token: the cache entry belongs to this page instance only.
  const instance = useId();

  const query = useQuery<PlayerPageData, unknown>({
    queryKey: ['player', 'page', instance],
    queryFn: ({ signal }) => fetchPlayerPage(token, signal),
    initialData,
    initialDataUpdatedAt: initialUpdatedAt,
    refetchInterval: PLAYER_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    retry: false,
  });

  // Coming back to the front asks again, after a random moment; a join to a request already on its way, so a burst
  // of visibility changes makes one request (cancelRefetch false).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void queryClient.refetchQueries({ queryKey: ['player', 'page', instance], exact: true }, { cancelRefetch: false });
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

  // The data on the screen: the last good answer, even when the newest refetch failed.
  const data = query.data ?? initialData;
  const called = calledView(data);
  const calledText = called ? announcementOf(called, t) : '';
  const [announcement, setAnnouncement] = useState('');
  const announcedFor = useRef<string | null>(null);
  useEffect(() => {
    // Announced once per call: a refetch that finds the same call says nothing again.
    const id = called?.matchId ?? null;
    if (id === announcedFor.current) return;
    announcedFor.current = id;
    setAnnouncement(id === null ? '' : calledText);
  }, [called?.matchId, calledText]);

  const groupState = groupView(data);
  const completed = divisionCompleted(data);
  const matches = orderMatches(data.matches);
  const stale = query.isError && !gone;

  return (
    <main className="min-h-screen bg-background text-foreground">
      {/* Always mounted, so the change of text is read out; the banner itself is not a live region. */}
      <p role="status" className="sr-only">{announcement}</p>

      {called && (
        <section
          aria-label={t('called.title')}
          className="sticky top-0 z-20 bg-primary text-primary-foreground shadow-md"
        >
          <div className="mx-auto flex w-full max-w-5xl min-w-0 items-start gap-3 px-4 py-3 md:px-8">
            <MapPin className="mt-1 h-6 w-6 shrink-0" aria-hidden="true" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs font-bold tracking-wide">{t('called.title')}</span>
              <strong className="break-words text-xl font-bold [overflow-wrap:anywhere]">{tableLine(called, t)}</strong>
              <span className="break-words text-sm [overflow-wrap:anywhere]">
                {called.tableLabel === null ? t('called.hintNoTable') : t('called.hintTable')}
              </span>
              <span className="break-words text-sm font-semibold [overflow-wrap:anywhere]">{opponentLine(called.opponent, t)}</span>
            </div>
          </div>
        </section>
      )}

      <div className="mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-6 px-4 py-6 md:px-8">
        <header className="flex min-w-0 flex-col gap-2">
          <p className="text-xs font-bold tracking-wide text-muted-foreground">{t('page.eyebrow')}</p>
          <h1 className="break-words text-3xl font-bold [overflow-wrap:anywhere]">{data.player.name}</h1>
          <p className="break-words text-base text-muted-foreground [overflow-wrap:anywhere]">
            {data.division ? t('page.division', { name: data.division.name }) : t('page.divisionNone')}
          </p>
          {data.player.withdrawn && <p className="text-sm font-semibold">{t('page.withdrawn')}</p>}
          {completed && <p className="text-sm font-semibold">{t('page.divisionCompleted')}</p>}
          {stale && (
            <p role="status" className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
              {t('page.stale')}
            </p>
          )}
        </header>

        <Panel id="player-next" heading={t('next.heading')}>
          {data.nextMatch ? (
            <MatchCard match={data.nextMatch} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('next.none')}</p>
          )}
        </Panel>

        <div className="grid min-w-0 items-start gap-6 md:grid-cols-2">
          <Panel id="player-group" heading={t('group.heading')}>
            <GroupBody data={data} state={groupState} />
          </Panel>

          <Panel id="player-matches" heading={t('matches.heading')} aside={t('matches.count', { count: matches.length })}>
            {matches.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('matches.none')}</p>
            ) : (
              <ul className="flex min-w-0 flex-col gap-3">
                {matches.map((m) => (
                  <li key={m.id}>
                    <MatchCard match={m} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </main>
  );
}

function Panel({ id, heading, aside, children }: { id: string; heading: string; aside?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 md:p-6">
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h2 id={`${id}-heading`} className="text-lg font-bold">{heading}</h2>
        {aside && <span className="text-sm text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function GroupBody({ data, state }: { data: PlayerPageData; state: ReturnType<typeof groupView> }) {
  const { t } = useTranslation('player');
  if (state.kind === 'none') return <p className="text-sm text-muted-foreground">{t('group.none')}</p>;
  if (state.kind === 'hidden' || !data.group) return <p className="text-sm text-muted-foreground">{t('group.hidden')}</p>;
  const group = data.group;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t('group.name', { name: group.name })}</p>
      {state.kind === 'placed' && <p className="text-xl font-bold">{t('group.position', { position: state.position })}</p>}
      {state.kind === 'tied' && <p className="text-xl font-bold">{t('group.tied', { position: state.position })}</p>}
      {state.kind === 'unknown' && <p className="text-base">{t('group.unknown')}</p>}
      {group.standings.length > 0 && (
        <table aria-label={t('group.table')} className="w-full min-w-0 table-fixed text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="w-12 py-1 font-normal">{t('group.rank')}</th>
              <th className="py-1 font-normal">{t('group.player')}</th>
              <th className="w-14 py-1 text-right font-normal">{t('group.record')}</th>
              <th className="w-14 py-1 text-right font-normal">{t('group.points')}</th>
            </tr>
          </thead>
          <tbody>
            {group.standings.map((row) => {
              const me = row.position === group.position && row.name === data.player.name;
              return (
                <tr key={row.playerId} className={me ? 'font-bold text-primary' : ''}>
                  <td className="py-1 align-top">{row.position}</td>
                  <td className="break-words py-1 align-top [overflow-wrap:anywhere]">
                    {row.name}
                    {me && <span className="ml-1 text-xs">{t('group.you')}</span>}
                  </td>
                  <td className="py-1 text-right align-top">{t('group.recordValue', { won: row.won, lost: row.lost })}</td>
                  <td className="py-1 text-right align-top">{row.points}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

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
  return (
    <article className="flex min-w-0 flex-col gap-1 rounded-xl border p-3">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 text-xs text-muted-foreground">
        <span className="break-words">
          {match.stage === 'group' ? t('stage.group') : match.stage === 'playoff' ? t('stage.playoff') : t('stage.decider')}
          {match.stage !== 'decider' && ` · ${t('matches.round', { round: match.round })}`}
        </span>
        <span className="font-semibold uppercase">{t(STATUS_KEY[match.status])}</span>
      </div>
      <p className="break-words font-semibold [overflow-wrap:anywhere]">
        {match.opponent ? t('matches.opponent', { name: match.opponent.name }) : t('matches.opponentNone')}
      </p>
      <p className="text-sm">{table ? (table.hasWord ? table.text : t('matches.table', { label: table.text })) : t('matches.tableNone')}</p>
      {result && <p className="text-sm font-semibold">{resultLine(result, match, t)}</p>}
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
