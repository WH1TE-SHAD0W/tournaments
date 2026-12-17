import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, UserMinus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { acceptPlayer, type AdminPlayer } from './players-api';

/** An answer that does not say whether the accept was saved: no answer, a request still running, a conflict or a gateway failure. */
function outcomeUnknown(error: unknown): boolean {
  if (isNoAnswer(error)) return true;
  if (!(error instanceof RpcError)) return false;
  return error.code === 'REQUEST_IN_PROGRESS' || error.code === 'CONFLICT' || error.status >= 520;
}

/** The Slovak text of one refusal, with the next step the admin can take. Codes the screen does not name go to the generic text. */
type Refusal = { kind: 'full' } | { kind: 'gone' } | { kind: 'withdrawn' } | { kind: 'unknown' } | { kind: 'failed'; code: string };

function refusalOf(error: unknown): Refusal {
  if (outcomeUnknown(error)) return { kind: 'unknown' };
  if (error instanceof RpcError) {
    if (error.code === 'REGISTRATION_FULL') return { kind: 'full' };
    if (error.code === 'NOT_FOUND') return { kind: 'gone' };
    if (error.code === 'INVALID_STATE') return { kind: 'withdrawn' };
    return { kind: 'failed', code: error.code };
  }
  return { kind: 'failed', code: 'INTERNAL_ERROR' };
}

/**
 * One waiting player with his accept button and the refusal button, which opens the withdraw dialog ("not accepted").
 * Each row keeps its own request and its own message, so two accepts at once on different rows never mix up.
 */
function WaitingRow({
  player,
  onAcceptStart,
  onAccepted,
  onChanged,
  onRefuse,
  refuseDisabled,
}: {
  player: AdminPlayer;
  onAcceptStart: () => void;
  onAccepted: (player: AdminPlayer) => void;
  /** Reads the lists again: after every answer, a refusal included, since the server may have saved the change. */
  onChanged: () => void;
  onRefuse: (player: AdminPlayer, opener: HTMLElement) => void;
  refuseDisabled: boolean;
}) {
  const { t, i18n } = useTranslation('players');
  const queryClient = useQueryClient();
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const accept = useMutation({
    mutationFn: () => adminRequest(queryClient, () => acceptPlayer(player.id)),
    onMutate: () => {
      setRefusal(null);
      onAcceptStart();
    },
    onSuccess: () => {
      // Accepted, or already accepted (by another admin): the answer is the same, so it is not an error.
      onAccepted(player);
      onChanged();
    },
    onError: (error) => {
      setRefusal(refusalOf(error));
      onChanged();
    },
  });
  const busy = accept.isPending;
  const registered = player.createdAt ? new Date(player.createdAt) : null;
  const registeredText = registered && !Number.isNaN(registered.getTime()) ? registered.toLocaleString(i18n.language || 'sk', { dateStyle: 'short', timeStyle: 'short' }) : null;

  let message: string | null = null;
  if (refusal) {
    if (refusal.kind === 'full') message = t('review.refusal.full');
    else if (refusal.kind === 'gone') message = t('review.refusal.gone');
    else if (refusal.kind === 'withdrawn') message = t('review.refusal.withdrawn');
    else if (refusal.kind === 'unknown') message = t('review.refusal.unknown');
    else message = `${t('review.refusal.failed')} ${translateErrorCode(refusal.code)}`;
  }

  return (
    <li className="admin-review-item" data-player-id={player.id}>
      <div className="admin-review-person">
        <span className="admin-player-cell">
          <strong>{player.name}</strong>
        </span>
        <span className="admin-review-meta">
          <span className="admin-status-pill">{t(`status.${player.status}`)}</span>
          <span>
            {t('review.age')} {player.age === null ? t('empty') : player.age}
          </span>
          <span>{player.sex === null ? t('empty') : t(`sex.${player.sex}`)}</span>
          {registeredText && <span>{t('review.registered', { when: registeredText })}</span>}
        </span>
      </div>
      <div className="admin-review-actions">
        <button type="button" className="admin-primary-button" disabled={busy} aria-describedby={message ? `review-msg-${player.id}` : undefined} onClick={() => accept.mutate()}>
          <Check aria-hidden="true" />
          {busy ? t('review.accepting') : t('review.accept')}
        </button>
        <button type="button" className="admin-secondary-button" disabled={busy || refuseDisabled} onClick={(event) => onRefuse(player, event.currentTarget)}>
          <UserMinus aria-hidden="true" />
          {t('review.refuse')}
        </button>
      </div>
      {message && (
        <p id={`review-msg-${player.id}`} className="admin-form-error admin-review-message" role="alert">
          {message}
        </p>
      )}
    </li>
  );
}

/**
 * The review of the players who wait (REG-005 AC2): pending and waitlisted players, oldest first, with a count that
 * does not need a search. Nothing but a quiet line when nobody waits. The accepted players are named in a notice; it
 * takes the focus when an accept succeeds, because the row the admin was on may be gone.
 */
export function PendingReview({
  waiting,
  loaded,
  onAcceptStart,
  onChanged,
  onRefuse,
  refuseDisabled,
}: {
  waiting: readonly AdminPlayer[];
  /** False until the unfiltered list has answered: the count is not shown before that. */
  loaded: boolean;
  onAcceptStart: () => void;
  onChanged: () => void;
  onRefuse: (player: AdminPlayer, opener: HTMLElement) => void;
  refuseDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  const [accepted, setAccepted] = useState<string[]>([]);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  // The focus goes to the notice of the accepted players when an accept succeeds (keyboard and screen reader users).
  useEffect(() => {
    if (accepted.length > 0) noticeRef.current?.focus();
  }, [accepted.length]);

  return (
    <section className="admin-review" aria-labelledby="admin-review-title">
      {accepted.length > 0 && (
        <p className="admin-players-notice" role="status" tabIndex={-1} ref={noticeRef}>
          {t('review.accepted', { count: accepted.length, names: accepted.join(', ') })}
        </p>
      )}
      {loaded && waiting.length > 0 && (
        <h2 id="admin-review-title" className="admin-review-heading">
          {t('review.heading', { count: waiting.length })}
        </h2>
      )}
      {loaded && waiting.length === 0 && <p className="admin-review-quiet">{t('review.empty')}</p>}
      {waiting.length > 0 && (
        <ul className="admin-review-list">
          {waiting.map((player) => (
            <WaitingRow
              key={player.id}
              player={player}
              onAcceptStart={() => {
                setAccepted([]);
                onAcceptStart();
              }}
              onAccepted={(done) => setAccepted((current) => [...current, done.name])}
              onChanged={onChanged}
              onRefuse={onRefuse}
              refuseDisabled={refuseDisabled}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
