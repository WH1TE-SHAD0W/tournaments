import { playerNameText } from '@/lib/player-name';
import type { TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, UserMinus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { acceptPlayer, type AdminPlayer } from './players-api';
import { PlayerName } from '@/components/PlayerName';

/** The refusal of one accept, kept by player id until that player is accepted or refused again (REG-005 AC2). */
type RefusalKind = 'full' | 'gone' | 'withdrawn' | 'unknown' | 'failed';
interface Refusal {
  /** The player's name, so the refusal can still say who it is after his row has gone. */
  name: string;
  kind: RefusalKind;
  /** The error code, for a refusal the screen does not name. */
  code: string;
  /** The active players when it was refused: a cap refusal stops applying once fewer players are active. */
  activeCount: number;
}

function refusalOf(error: unknown, name: string, activeCount: number): Refusal {
  if (isNoAnswer(error) || (error instanceof RpcError && (error.code === 'REQUEST_IN_PROGRESS' || error.code === 'CONFLICT' || error.status >= 520))) {
    return { name, kind: 'unknown', code: '', activeCount };
  }
  if (error instanceof RpcError) {
    if (error.code === 'REGISTRATION_FULL') return { name, kind: 'full', code: error.code, activeCount };
    if (error.code === 'NOT_FOUND') return { name, kind: 'gone', code: error.code, activeCount };
    if (error.code === 'INVALID_STATE') return { name, kind: 'withdrawn', code: error.code, activeCount };
    return { name, kind: 'failed', code: error.code, activeCount };
  }
  return { name, kind: 'failed', code: 'INTERNAL_ERROR', activeCount };
}

/**
 * The text of a refusal, in Slovak, with the next step. `unknown` says the saving is not known and that the same accept
 * is sent again; the server saves it once.
 */
function refusalText(refusal: Refusal, t: TFunction<'players'>): string {
  if (refusal.kind === 'full') return t('review.refusal.full');
  if (refusal.kind === 'gone') return t('review.refusal.gone');
  if (refusal.kind === 'withdrawn') return t('review.refusal.withdrawn');
  if (refusal.kind === 'unknown') return t('review.refusal.unknown');
  return `${t('review.refusal.failed')} ${translateErrorCode(refusal.code)}`;
}

/**
 * One waiting player: the accept button and the refusal button, which opens the withdraw dialog ("not accepted"). The
 * row's own request and its focus are its own, so two accepts at once on different rows never mix up. The request is
 * started and ended here; the list is read again after every answer, a refusal included.
 */
function WaitingRow({
  player,
  refusal,
  activeCount,
  dialogOpen,
  onAcceptStart,
  onAccepted,
  onRefused,
  onChanged,
  onRefuse,
  refuseDisabled,
}: {
  player: AdminPlayer;
  refusal: Refusal | undefined;
  activeCount: number;
  dialogOpen: boolean;
  onAcceptStart: (id: string) => void;
  onAccepted: (player: AdminPlayer, moveFocus: boolean) => void;
  onRefused: (id: string, refusal: Refusal) => void;
  onChanged: () => void;
  onRefuse: (player: AdminPlayer, opener: HTMLElement) => void;
  refuseDisabled: boolean;
}) {
  const { t, i18n } = useTranslation('players');
  const queryClient = useQueryClient();
  const row = useRef<HTMLLIElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  /** The latest dialog state for the answer that arrives later: a dialog that is open keeps the focus. */
  const dialogNow = useRef(dialogOpen);
  useEffect(() => {
    dialogNow.current = dialogOpen;
  }, [dialogOpen]);
  /** Set by a refused accept: once the request is over, the focus goes back onto this row's accept button. */
  const refocus = useRef(false);

  const accept = useMutation({
    mutationFn: () => adminRequest(queryClient, () => acceptPlayer(player.id)),
    onMutate: () => onAcceptStart(player.id),
    onSuccess: () => {
      // Accepted, or already accepted (by another admin): the answer is the same, so it is not an error.
      const active = document.activeElement;
      const focusHere = !active || active === document.body || (row.current !== null && row.current.contains(active));
      onAccepted(player, focusHere && !dialogNow.current);
      onChanged();
    },
    onError: (error) => {
      refocus.current = true;
      onRefused(player.id, refusalOf(error, playerNameText(player), activeCount));
      onChanged();
    },
  });
  const busy = accept.isPending;

  // The button is off while the request runs, so the focus falls to the page; after a refusal it goes back to the button.
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    const active = document.activeElement;
    if (!dialogNow.current && (!active || active === document.body || (row.current !== null && row.current.contains(active)))) {
      acceptButton.current?.focus();
    }
  }, [busy]);

  const registered = player.createdAt ? new Date(player.createdAt) : null;
  const registeredText = registered && !Number.isNaN(registered.getTime()) ? registered.toLocaleString(i18n.language || 'sk', { dateStyle: 'short', timeStyle: 'short' }) : null;

  return (
    <li ref={row} className="admin-review-item" data-player-id={player.id}>
      <div className="admin-review-person">
        <span className="admin-player-cell">
          <strong><PlayerName player={player} /></strong>
        </span>
        <span className="admin-review-meta">
          <span className="admin-status-pill">{t(`status.${player.status}`)}</span>
          <span>{player.age === null ? t('review.ageUnknown') : t('review.age', { age: player.age })}</span>
          <span>{player.sex === null ? t('review.sexUnknown') : t('review.sex', { sex: t(`sex.${player.sex}`) })}</span>
          {registeredText && <span>{t('review.registered', { when: registeredText })}</span>}
        </span>
      </div>
      <div className="admin-review-actions">
        <button
          ref={acceptButton}
          type="button"
          className="admin-primary-button"
          aria-label={t('review.acceptLabel', { name: player.name })}
          disabled={busy}
          onClick={() => accept.mutate()}
        >
          <Check aria-hidden="true" />
          {busy ? t('review.accepting') : t('review.accept')}
        </button>
        <button
          type="button"
          className="admin-secondary-button"
          aria-label={t('review.refuseLabel', { name: player.name })}
          disabled={busy || refuseDisabled}
          onClick={(event) => onRefuse(player, event.currentTarget)}
        >
          <UserMinus aria-hidden="true" />
          {t('review.refuse')}
        </button>
      </div>
      {refusal && (
        <p className="admin-form-error admin-review-message" role="alert">
          {refusalText(refusal, t)}
        </p>
      )}
    </li>
  );
}

/**
 * The review of the players who wait (REG-005 AC2): pending and waitlisted players, oldest first, with a count that does
 * not need a search. A refusal stays on the screen by the player's name after his row has gone (withdrawn meanwhile,
 * deleted, or a lost answer that the server saved): it is kept until he is accepted or refused again. The notice of the
 * accepted players takes the focus only where the focus is already in the review, and never while a dialog is open.
 */
export function PendingReview({
  waiting,
  everyone,
  loaded,
  loadFailed,
  activeCount,
  actionToken,
  dialogOpen,
  onAcceptStart,
  onChanged,
  onRefuse,
  onRetryLoad,
  refuseDisabled,
}: {
  waiting: readonly AdminPlayer[];
  /** The whole list: a refused player who is no longer waiting is looked up here for his status. */
  everyone: readonly AdminPlayer[];
  /** False until the unfiltered list has answered: the count is not shown before that. */
  loaded: boolean;
  loadFailed: boolean;
  activeCount: number;
  /** Changes when the screen starts another action: the accepted notice goes then. */
  actionToken: number;
  dialogOpen: boolean;
  onAcceptStart: () => void;
  onChanged: () => void;
  onRefuse: (player: AdminPlayer, opener: HTMLElement) => void;
  onRetryLoad: () => void;
  refuseDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  // The accepted notice belongs to the action it came from: another action on the screen (a new token) clears it.
  const [accepted, setAccepted] = useState<{ token: number; names: string[] }>({ token: actionToken, names: [] });
  const [refusals, setRefusals] = useState<Readonly<Record<string, Refusal>>>({});
  const [focusRequest, setFocusRequest] = useState(0);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const shownAccepted = accepted.token === actionToken ? accepted.names : [];
  // A cap refusal stops applying once fewer players are active: the list says the cap may have room now.
  const shownRefusals = Object.fromEntries(Object.entries(refusals).filter(([, refusal]) => !(refusal.kind === 'full' && activeCount < refusal.activeCount)));

  // The focus goes to the accepted notice only when the request asked for it (see WaitingRow).
  useEffect(() => {
    if (focusRequest > 0) noticeRef.current?.focus();
  }, [focusRequest]);

  const waitingIds = new Set(waiting.map((player) => player.id));
  const kept = Object.entries(shownRefusals).filter(([id]) => !waitingIds.has(id));

  function startAccept(id: string) {
    setRefusals((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setAccepted({ token: actionToken, names: [] });
    onAcceptStart();
  }

  function acceptedNow(player: AdminPlayer, moveFocus: boolean) {
    setAccepted((current) => ({ token: actionToken, names: [...(current.token === actionToken ? current.names : []), playerNameText(player)] }));
    if (moveFocus) setFocusRequest((n) => n + 1);
  }

  function refused(id: string, refusal: Refusal) {
    setRefusals((current) => ({ ...current, [id]: refusal }));
  }

  // The name of a refused player who is no longer waiting: his status now, or the refusal text.
  function keptText(id: string, refusal: Refusal): string {
    const player = everyone.find((candidate) => candidate.id === id);
    if (player?.status === 'active') return t('review.refusal.accepted', { name: playerNameText(player) });
    return t('review.named', { name: refusal.name, text: refusalText(refusal, t) });
  }

  return (
    <section className="admin-review" aria-label={t('review.region')}>
      {shownAccepted.length > 0 && (
        <p className="admin-players-notice" role="status" tabIndex={-1} ref={noticeRef}>
          {t('review.accepted', { count: shownAccepted.length, names: shownAccepted.join(', ') })}
        </p>
      )}
      {kept.map(([id, refusal]) => (
        <p key={id} className="admin-form-error admin-review-message" role="alert">
          {keptText(id, refusal)}
        </p>
      ))}
      {!loaded && loadFailed && (
        <div className="admin-players-error" role="alert">
          <p>{t('review.loadFailed')}</p>
          <button type="button" className="admin-secondary-button" onClick={onRetryLoad}>
            {t('states.error.retry')}
          </button>
        </div>
      )}
      {loaded && waiting.length > 0 && <h2 className="admin-review-heading">{t('review.heading', { count: waiting.length })}</h2>}
      {loaded && waiting.length === 0 && <p className="admin-review-quiet">{t('review.empty')}</p>}
      {waiting.length > 0 && (
        <ul className="admin-review-list">
          {waiting.map((player) => (
            <WaitingRow
              key={player.id}
              player={player}
              refusal={shownRefusals[player.id]}
              activeCount={activeCount}
              dialogOpen={dialogOpen}
              onAcceptStart={startAccept}
              onAccepted={acceptedNow}
              onRefused={refused}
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
