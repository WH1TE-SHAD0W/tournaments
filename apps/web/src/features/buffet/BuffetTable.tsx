import '../referee/referee.css';
import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, LogOut, QrCode, Search } from 'lucide-react';
import { RpcError } from '@/lib/rpc';
import { buffetKeys, fetchBuffetPlayers, receivedTimesText, sortBuffetPlayers } from './buffet-api';
import { PlayerName } from '@/components/PlayerName';
import { playerNameText } from '@/lib/player-name';

/** How long the search waits after the last key before it asks the server (BUF-004 item 3: "while typing"). */
export const SEARCH_DELAY_MS = 200;

/**
 * The buffet table (BUF-004): every player of the tournament with all serving times, the full name with the nickname after it, in Slovak
 * order; the search asks the server, which ignores diacritics and case. A row opens the player's popup (BUF-005).
 * Composed from the player page's panel, table rows and eyebrow (`player-page.css`, ADR 0015).
 */
export function BuffetTable({
  tournamentId,
  serverName,
  onOpen,
  onScan,
  scanUnavailable,
  onSignOut,
  onSessionEnded,
}: {
  tournamentId: string;
  serverName: string;
  onOpen: (playerId: string) => void;
  /** BUF-009: opens the QR scanner. */
  onScan: () => void;
  /** BUF-009 item 3: the camera is denied or missing; the search is shown instead and the page says so. */
  scanUnavailable: boolean;
  onSignOut: () => void;
  onSessionEnded: () => void;
}) {
  const { t } = useTranslation('buffet');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (scanUnavailable) search.current?.focus();
  }, [scanUnavailable]);
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const query = useQuery({
    queryKey: buffetKeys.players(tournamentId, q),
    queryFn: ({ signal }) => fetchBuffetPlayers(tournamentId, q, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });
  useEffect(() => {
    if (query.error instanceof RpcError && query.error.status === 401) onSessionEnded();
  }, [query.error, onSessionEnded]);

  const rows = sortBuffetPlayers(query.data ?? []);

  return (
    <section aria-labelledby="buffet-table-heading" className="player-profile-panel min-w-0">
      <div className="profile-panel-head">
        <div className="min-w-0">
          <span className="registration-step">{t('table.eyebrow')}</span>
          <h1 id="buffet-table-heading" className="break-words">{t('table.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('table.signedInAs', { name: serverName })}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="ref-primary-button !w-auto" onClick={onScan}>
            <QrCode aria-hidden="true" /> {t('scan.open')}
          </button>
          <button type="button" className="outline-action" onClick={onSignOut}>
            <LogOut aria-hidden="true" /> {t('table.signOut')}
          </button>
        </div>
      </div>
      {scanUnavailable && <p role="status" className="mt-3 text-sm text-muted-foreground">{t('scan.unavailable')}</p>}

      <label className="mt-3 flex min-h-11 items-center gap-2 rounded-md border border-border bg-background px-3 focus-within:border-primary">
        <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="sr-only">{t('table.searchLabel')}</span>
        <input
          ref={search}
          type="search"
          className="min-h-11 w-full min-w-0 bg-transparent text-base text-foreground outline-none"
          placeholder={t('table.searchPlaceholder')}
          value={typed}
          onChange={(event) => setTyped(event.target.value.slice(0, 60))}
          autoComplete="off"
        />
      </label>

      {query.isPending && <p role="status" className="mt-3 text-sm text-muted-foreground">{t('table.loading')}</p>}
      {query.isError && !(query.error instanceof RpcError && query.error.status === 401) && (
        <div role="alert" className="mt-3 flex items-center gap-3 text-sm">
          <span>{t('table.failed')}</span>
          <button type="button" className="outline-action" onClick={() => void query.refetch()}>{t('table.retry')}</button>
        </div>
      )}
      {query.isSuccess && (
        <>
          <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">{t('table.count', { count: rows.length })}</p>
          {rows.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t('table.empty')}</p>
          ) : (
            <table className="mt-2 w-full border-collapse text-sm">
              <caption className="sr-only">{t('table.caption')}</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-2 font-semibold">{t('table.colName')}</th>
                  <th scope="col" className="py-2 text-right font-semibold">{t('table.colReceived')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="border-b border-border" data-player-id={p.id}>
                    <td className="p-0">
                      <button
                        type="button"
                        className="flex min-h-11 w-full items-center text-left font-semibold text-foreground hover:text-primary [overflow-wrap:anywhere]"
                        onClick={() => onOpen(p.id)}
                        aria-label={t('table.open', { name: playerNameText(p) })}
                      >
                        <PlayerName player={p} />
                      </button>
                    </td>
                    <td className="py-0 text-right">
                      {p.received ? (
                        <span className="inline-flex items-center justify-end gap-1 font-semibold text-success" data-serving-count={p.receivedTimes.length}>
                          <Check aria-hidden="true" className="h-4 w-4 shrink-0" /> {t('table.receivedAt', { times: receivedTimesText(p.receivedTimes) })}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{t('table.notReceived')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
