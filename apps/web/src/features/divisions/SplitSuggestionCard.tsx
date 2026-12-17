import './split-suggestion.css';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { adminKey, adminRequest } from '../admin/admin-api';
import { translateErrorCode } from '@/lib/i18n';
import { playersKey } from './divisions-api';
import { acceptSuggestion, fetchSplitPlayers, fetchSuggestion, splitKey, type AcceptReply } from './split-api';
import { SplitReviewDialog } from './SplitReviewDialog';
import type { AdminDivision } from './divisions-model';
import {
  acceptAssignments,
  acceptOutcome,
  afterAccept,
  buildReview,
  countsByDivision,
  refusalOf,
  type AcceptAssignment,
  type RefusalInfo,
  type Review,
} from './split-model';

/** The element ids the focus moves to: the card's heading and the message the last accept wrote. */
const OPEN_ID = 'split-open';
const MESSAGE_ID = 'split-message';

/**
 * The suggested split of the pool (DIV-002 AC1-4) on the divisions screen. The card shows the summary of the current
 * suggestion; the admin opens the review (a dialog) to change single players and then accepts, or ignores it. Nothing
 * is assigned until the accept; the accept sends exactly the rows of the review on screen.
 */
export function SplitSuggestionCard({ divisions }: { divisions: AdminDivision[] | undefined }) {
  const { t } = useTranslation('divisions');
  const queryClient = useQueryClient();

  // staleTime 0: the card reads the suggestion again whenever the screen mounts (the app's cache default is 5 s).
  const suggestionQuery = useQuery({
    queryKey: splitKey('suggestion'),
    queryFn: () => adminRequest(queryClient, fetchSuggestion),
    retry: false,
    staleTime: 0,
  });
  const playersQuery = useQuery({
    queryKey: splitKey('players'),
    queryFn: () => adminRequest(queryClient, fetchSplitPlayers),
    retry: false,
    staleTime: 0,
  });

  const suggestion = suggestionQuery.data;
  const players = playersQuery.data;
  const current = useMemo(
    () => (suggestion && players && divisions ? buildReview(suggestion, players, divisions) : null),
    [suggestion, players, divisions],
  );
  const loadFailed = (suggestionQuery.isError && suggestion === undefined) || (playersQuery.isError && players === undefined);

  const [review, setReview] = useState<Review | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshedNote, setRefreshedNote] = useState<string | null>(null);
  const [showCounts, setShowCounts] = useState(false);
  // Set when the review opens: the focus goes back to the button that opened it, once the dialog has closed.
  const returnFocus = useRef(false);
  // Blocks a second accept sent in the same tick as the first (a double click before the button is disabled).
  const inFlight = useRef(false);

  // A review is stale when the data behind it changed: the accept is then blocked until the admin reads it again.
  const stale = review !== null && (current === null || review.basis !== current.basis);

  useEffect(() => {
    if (review === null && returnFocus.current) {
      returnFocus.current = false;
      document.getElementById(OPEN_ID)?.focus();
    }
  }, [review]);

  // After an accept the focus goes to its message, so a screen reader reads what the server proved.
  useEffect(() => {
    if (message !== null) document.getElementById(MESSAGE_ID)?.focus();
  }, [message]);

  const refreshAfterChange = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin', 'divisions'] }),
      queryClient.invalidateQueries({ queryKey: adminKey('groups') }),
      queryClient.invalidateQueries({ queryKey: playersKey }),
    ]);

  const acceptMutation = useMutation({
    mutationFn: (assignments: AcceptAssignment[]) => adminRequest(queryClient, () => acceptSuggestion(assignments)),
    onSuccess: async (reply: AcceptReply, assignments) => {
      inFlight.current = false;
      const outcome = acceptOutcome(assignments.length, reply);
      setFailure(null);
      setRefreshedNote(null);
      setReview(null);
      setShowCounts(true);
      setMessage(acceptedText(outcome));
      await refreshAfterChange();
    },
    onError: async (error) => {
      inFlight.current = false;
      const info: RefusalInfo = refusalOf(error);
      setFailure(refusalText(info));
      if (info.refresh) await refreshAfterChange();
    },
  });

  function acceptedText(outcome: { assigned: number; skipped: number; kept: number }): string {
    const parts = [t('suggestion.accepted', { count: outcome.assigned })];
    if (outcome.skipped > 0) parts.push(t('suggestion.skipped', { count: outcome.skipped }));
    if (outcome.kept > 0) parts.push(t('suggestion.kept', { count: outcome.kept }));
    return parts.join(' ');
  }

  function refusalText(info: RefusalInfo): string {
    return info.key === 'other' ? translateErrorCode(info.code ?? 'INTERNAL_ERROR') : t(`suggestion.error.${info.key}`);
  }

  function openReview() {
    if (!current) return;
    setMessage(null);
    setFailure(null);
    setRefreshedNote(null);
    returnFocus.current = true;
    setReview(current);
  }

  function closeReview() {
    setFailure(null);
    setRefreshedNote(null);
    setReview(null);
  }

  function refreshReview() {
    if (!suggestion || !players || !divisions) return;
    setReview(buildReview(suggestion, players, divisions));
    setFailure(null);
    setRefreshedNote(t('suggestion.dialog.refreshed'));
  }

  function chooseFor(playerId: string, divisionId: string | null) {
    setReview((open) => (open ? { ...open, rows: open.rows.map((row) => (row.playerId === playerId ? { ...row, chosen: divisionId } : row)) } : open));
  }

  function accept() {
    if (!review || stale || inFlight.current) return;
    setFailure(null);
    setMessage(null);
    inFlight.current = true;
    acceptMutation.mutate(acceptAssignments(review.rows));
  }

  const busy = acceptMutation.isPending;
  const rows = current?.rows ?? [];
  const unplaced = rows.filter((row) => row.suggested === null);
  const counts = current ? afterAccept(current, players ?? []) : [];
  const shownCounts = showCounts && divisions && players ? countsByDivision(players, divisions) : [];

  return (
    <section className="admin-split-card" aria-labelledby="split-title">
      <header className="admin-split-heading">
        <span className="admin-split-pill">
          <i aria-hidden="true" />
          {t('suggestion.pill')}
        </span>
        <h2 id="split-title" tabIndex={-1}>
          {t('suggestion.title')}
        </h2>
      </header>

      {message !== null && (
        <p id={MESSAGE_ID} className="admin-notice" role="status" tabIndex={-1}>
          {message}
        </p>
      )}

      <div aria-live="assertive">
        {loadFailed && (
          <div className="admin-notice admin-notice-error">
            <span>{t('suggestion.loadError')}</span>
            <button
              className="admin-secondary-button"
              type="button"
              onClick={() => {
                void suggestionQuery.refetch();
                void playersQuery.refetch();
              }}
            >
              <RefreshCw aria-hidden="true" />
              {t('suggestion.refresh')}
            </button>
          </div>
        )}
      </div>

      {!loadFailed && current === null && <p className="admin-muted-count">{t('suggestion.loading')}</p>}

      {current !== null && rows.length === 0 && <p className="admin-split-quiet">{t('suggestion.nothing')}</p>}

      {current !== null && rows.length > 0 && (
        <>
          <p className="admin-split-covers">{t('suggestion.covers', { count: rows.length })}</p>
          {counts.length > 0 && (
            <ul className="admin-split-targets" aria-label={t('suggestion.countsHeading')}>
              {counts.map((count) => (
                <li key={count.divisionId} className={count.small ? 'admin-split-small' : undefined}>
                  <span>{t('suggestion.perDivision', { name: count.name, count: count.suggested })}</span>
                  {count.after !== count.suggested && <span>{t('suggestion.afterAccept', { name: count.name, count: count.after })}</span>}
                  {count.small && <span className="admin-split-small-text">{t('suggestion.tooFew', { name: count.name, count: count.after })}</span>}
                </li>
              ))}
            </ul>
          )}
          {unplaced.length > 0 && (
            <div className="admin-split-unplaced">
              <h3>{t('suggestion.unplacedHeading')}</h3>
              <p className="admin-muted-count">{t('suggestion.unplacedCount', { count: unplaced.length })}</p>
              <ul>
                {unplaced.map((row) => (
                  <li key={row.playerId}>{t('suggestion.unplacedLine', { name: row.name, reason: row.reason ? t(`suggestion.reason.${row.reason}`) : '' })}</li>
                ))}
              </ul>
            </div>
          )}
          <button id={OPEN_ID} className="admin-primary-button" type="button" onClick={openReview} disabled={busy}>
            {t('suggestion.open')}
          </button>
        </>
      )}

      {shownCounts.length > 0 && (
        <ul className="admin-split-targets" aria-label={t('suggestion.countsHeading')}>
          {shownCounts.map((count) => (
            <li key={count.divisionId}>{t('suggestion.perDivision', { name: count.name, count: count.active })}</li>
          ))}
        </ul>
      )}

      {review !== null && (
        <SplitReviewDialog
          review={review}
          players={players ?? []}
          stale={stale}
          busy={busy}
          failure={failure}
          notice={refreshedNote}
          onChoose={chooseFor}
          onIgnore={closeReview}
          onAccept={accept}
          onRefresh={refreshReview}
        />
      )}
    </section>
  );
}
