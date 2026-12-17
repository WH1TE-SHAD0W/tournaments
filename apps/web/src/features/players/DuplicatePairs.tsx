import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { adminKey, adminRequest } from '../admin/admin-api';
import { reportUnauthorized } from '../admin/session';
import { divisionsKey } from '../divisions/divisions-api';
import { MergeDialog } from './MergeDialog';
import { duplicatesKey, fetchDuplicatePairs, mergeDuplicates, type DuplicatePair, type DuplicatePlayer } from './duplicates-api';
import { mergeFailureText, mergeOutcomeOf, mergeOutcomeOfError, type MergeFailure, type MergeOutcome } from './duplicates-model';
import { divisionOptionsKey, fetchDivisionOptions, playersListPrefix } from './players-api';

/** A failed or unknown merge of one pair, kept by the pair's key until that pair merges or the screen moves on. */
interface PairMessage {
  keptName: string;
  removedName: string;
  failure: MergeFailure;
}

/** The merge confirmation: which pair, which record stays, and the button that opened it (it gets the focus back). */
interface Confirming {
  pair: DuplicatePair;
  keepId: string;
  opener: HTMLElement | null;
}

/** Tries for one merge whose answer was lost: the same request id each time (REG-004 AC2, PLT-001 AC2). */
const MERGE_ATTEMPTS = 3;

/** The pair's two records in the order the server gives them (the older first). */
const recordsOf = (pair: DuplicatePair): [DuplicatePlayer, DuplicatePlayer] => [pair.a, pair.b];

/**
 * The possible duplicates (REG-004 AC2): a quiet count, then every pair with both records side by side. The admin picks the
 * record to keep (no preselection); the merge button stays off, with its reason, until one is picked. Each pair has its own
 * choice and its own message, keyed by the pair, so two pairs never share state. The list is read again after every answer,
 * so the server's pairs are the truth; a choice survives a background refetch.
 */
export function DuplicatePairs({ disabled, onMerged }: { disabled: boolean; onMerged: (removedId: string) => void }) {
  const { t, i18n } = useTranslation('players');
  const queryClient = useQueryClient();
  const pairs = useQuery({
    queryKey: duplicatesKey(),
    queryFn: () => adminRequest(queryClient, fetchDuplicatePairs),
    retry: false,
  });
  const divisions = useQuery({
    queryKey: divisionOptionsKey(),
    queryFn: () => adminRequest(queryClient, fetchDivisionOptions),
    retry: false,
  });
  const [choices, setChoices] = useState<Readonly<Record<string, string>>>({});
  const [messages, setMessages] = useState<Readonly<Record<string, PairMessage>>>({});
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ token: number; text: string } | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  /** The pair whose merge button gets the focus back after a refused or unknown answer. */
  const refocus = useRef<string | null>(null);
  const focusNotice = useRef(false);

  const list = pairs.data ?? [];
  const keys = new Set(list.map((pair) => pair.key));
  const divisionNames = new Map((divisions.data ?? []).map((division) => [division.id, division.name]));

  // A merged pair's focus moves to the notice: its button has gone with the pair.
  useEffect(() => {
    if (notice && focusNotice.current) {
      focusNotice.current = false;
      noticeRef.current?.focus();
    }
  }, [notice]);

  // After a refused or unknown answer the focus goes back onto that pair's merge button, when the pair is still shown.
  useEffect(() => {
    if (confirming !== null || refocus.current === null) return;
    const key = refocus.current;
    refocus.current = null;
    buttons.current.get(key)?.focus();
  }, [confirming]);

  function setChoice(pairKey: string, keepId: string) {
    setChoices((current) => ({ ...current, [pairKey]: keepId }));
  }

  function refreshAfterAnswer() {
    void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
    void queryClient.invalidateQueries({ queryKey: divisionsKey });
    void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
    void queryClient.invalidateQueries({ queryKey: adminKey('players', 'target-groups') });
    void queryClient.invalidateQueries({ queryKey: duplicatesKey() });
  }

  /** One merge request for one pair. Every answer reads the lists again; only the pair's own state changes. */
  async function runMerge(pair: DuplicatePair, keepId: string, opener: HTMLElement | null) {
    const kept = keepId === pair.a.id ? pair.a : pair.b;
    const removed = keepId === pair.a.id ? pair.b : pair.a;
    setBusyKey(pair.key);
    // A lost answer is sent again with the same request id (the merge client keeps it): the server answers with what it
    // stored, so a merge that was done is reported as done. Only a choice that stays unknown after the last try is shown.
    let outcome: MergeOutcome = { kind: 'unknown' };
    for (let attempt = 1; attempt <= MERGE_ATTEMPTS; attempt++) {
      try {
        outcome = mergeOutcomeOf(await mergeDuplicates(kept.id, removed.id));
      } catch (error) {
        outcome = mergeOutcomeOfError(error);
      }
      if (outcome.kind !== 'unknown') break;
    }
    setBusyKey(null);
    setConfirming(null);
    if (outcome.kind === 'session') reportUnauthorized(queryClient);
    refreshAfterAnswer();

    if (outcome.kind === 'merged') {
      setChoices((current) => {
        const next = { ...current };
        delete next[pair.key];
        return next;
      });
      setMessages((current) => {
        const next = { ...current };
        delete next[pair.key];
        return next;
      });
      const moved = outcome.movedMatches > 0 ? ` ${t('duplicates.movedMatches', { count: outcome.movedMatches })}` : '';
      const membership = outcome.movedMembership ? ` ${t('duplicates.movedMembership')}` : '';
      setNotice({ token: Date.now(), text: `${t('duplicates.merged', { removed: removed.name, kept: kept.name })}${moved}${membership}` });
      focusNotice.current = true;
      onMerged(removed.id);
      return;
    }
    setMessages((current) => ({ ...current, [pair.key]: { keptName: kept.name, removedName: removed.name, failure: outcome } }));
    if (opener && opener.isConnected) {
      refocus.current = pair.key;
    }
  }

  let body;
  if (pairs.isError && pairs.data === undefined) {
    body = (
      <div className="admin-players-error" role="alert">
        <p>{t('duplicates.loadFailed')}</p>
        <button type="button" className="admin-secondary-button" onClick={() => void pairs.refetch()}>
          {t('states.error.retry')}
        </button>
      </div>
    );
  } else if (pairs.isPending) {
    body = null;
  } else if (list.length === 0) {
    body = <p className="admin-review-quiet">{t('duplicates.none')}</p>;
  } else {
    body = (
      <>
        <h2 className="admin-review-heading">{t('duplicates.heading', { count: list.length })}</h2>
        <p className="admin-review-quiet">{t('duplicates.intro')}</p>
        <ul className="admin-duplicate-list">
          {list.map((pair) => {
            const choice = choices[pair.key];
            const message = messages[pair.key];
            const hintId = `duplicate-hint-${pair.key.replace(/[^a-zA-Z0-9]/g, '')}`;
            const busy = busyKey === pair.key;
            return (
              <li key={pair.key} className="admin-duplicate-pair" data-pair-key={pair.key}>
                <fieldset className="admin-duplicate-records">
                  <legend className="sr-only">{t('duplicates.legend', { name: pair.a.name })}</legend>
                  {recordsOf(pair).map((record) => {
                    const registered = record.createdAt ? new Date(record.createdAt) : null;
                    const registeredText = registered && !Number.isNaN(registered.getTime()) ? registered.toLocaleString(i18n.language || 'sk', { dateStyle: 'short', timeStyle: 'short' }) : null;
                    const division = record.divisionId === null ? t('duplicates.noDivision') : divisions.isError && !divisions.data ? t('duplicates.divisionFailed') : divisions.data ? (divisionNames.get(record.divisionId) ?? t('duplicates.divisionUnknown')) : t('duplicates.divisionLoading');
                    return (
                      <label key={record.id} className="admin-duplicate-record">
                        <input type="radio" name={`keep-${pair.key}`} value={record.id} checked={choice === record.id} disabled={disabled || busy} onChange={() => setChoice(pair.key, record.id)} />
                        <span className="admin-duplicate-text">
                          <span className="admin-duplicate-keep">{t('duplicates.keepHint')}</span>
                          <strong>{record.name}</strong>
                          <span className="admin-review-meta">
                            <span className="admin-status-pill">{t(`status.${record.status}`)}</span>
                            <span>{record.age === null ? t('review.ageUnknown') : t('review.age', { age: record.age })}</span>
                            <span>{record.sex === null ? t('review.sexUnknown') : t('review.sex', { sex: t(`sex.${record.sex}`) })}</span>
                            <span>{t(`source.${record.source}`)}</span>
                            {registeredText && <span>{t('review.registered', { when: registeredText })}</span>}
                            <span>{division}</span>
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
                <div className="admin-review-actions">
                  {choice === undefined && (
                    <p id={hintId} className="admin-review-quiet">
                      {t('duplicates.keepFirst')}
                    </p>
                  )}
                  <button
                    type="button"
                    className="admin-primary-button"
                    ref={(element) => {
                      if (element) buttons.current.set(pair.key, element);
                      else buttons.current.delete(pair.key);
                    }}
                    aria-label={t('duplicates.mergeLabel', { name: pair.a.name })}
                    aria-describedby={choice === undefined ? hintId : undefined}
                    disabled={choice === undefined || disabled || busyKey !== null}
                    onClick={(event) => {
                      if (choice === undefined) return;
                      setConfirming({ pair, keepId: choice, opener: event.currentTarget });
                    }}
                  >
                    {t('duplicates.mergeButton')}
                  </button>
                </div>
                {message && (
                  <p className="admin-form-error admin-review-message" role="alert">
                    {mergeFailureText(message.failure, t)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  // Messages of pairs that are no longer shown (merged by another admin, or a refusal that removed the pair): named here.
  const kept = Object.entries(messages).filter(([key]) => !keys.has(key));

  return (
    <section className="admin-review admin-duplicates" aria-label={t('duplicates.region')} aria-busy={pairs.isFetching && pairs.data === undefined}>
      {notice && (
        <p className="admin-players-notice" role="status" tabIndex={-1} ref={noticeRef}>
          {notice.text}
        </p>
      )}
      {kept.map(([key, message]) => (
        <p key={key} className="admin-form-error admin-review-message" role="alert">
          {t('duplicates.named', { name: message.removedName, text: mergeFailureText(message.failure, t) })}
        </p>
      ))}
      {body}
      {confirming && (
        <MergeDialog
          keptName={(confirming.keepId === confirming.pair.a.id ? confirming.pair.a : confirming.pair.b).name}
          removedName={(confirming.keepId === confirming.pair.a.id ? confirming.pair.b : confirming.pair.a).name}
          busy={busyKey === confirming.pair.key}
          onCancel={() => {
            refocus.current = confirming.pair.key;
            setConfirming(null);
          }}
          onConfirm={() => void runMerge(confirming.pair, confirming.keepId, confirming.opener)}
        />
      )}
    </section>
  );
}
