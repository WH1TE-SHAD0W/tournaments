import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { adminKey, adminRequest } from '../admin/admin-api';
import { divisionsKey } from '../divisions/divisions-api';
import { MergeDialog, type RecordView } from './MergeDialog';
import { duplicatesKey, fetchDuplicatePairs, mergeDuplicates, type DuplicatePair, type DuplicatePlayer } from './duplicates-api';
import { mergeFailureText, mergeOutcomeOfError, recordLabel, registeredText, type MergeFailure, type MergeOutcome } from './duplicates-model';
import { divisionOptionsKey, fetchDivisionOptions, playersListPrefix } from './players-api';
import { PlayerName } from '@/components/PlayerName';

/** Tries for one merge whose answer was lost: the same request id each time (REG-004 AC2, PLT-001 AC2). */
const MERGE_ATTEMPTS = 3;
/** The short pause before the next try of a lost answer. */
const RETRY_PAUSE_MS = 400;

/** The merge confirmation: which pair, and the button that opened it (it gets the focus back). */
interface Confirming {
  pair: DuplicatePair;
  opener: HTMLElement | null;
}

/** The screen's notice of a merge, with the action token it was made under: another action on the screen hides it. */
interface Notice {
  token: number;
  text: string;
}

/**
 * The possible duplicates (REG-004 AC2): a count, then every pair with both records side by side. Two different people can
 * share a name, an age and a sex, so a pair is never merged by itself: the admin presses one merge button, and the
 * confirmation shows both records. The earlier registration is preset to stay; the admin can swap them there, and the swap
 * is kept for that pair. A refusal or an unknown answer is said on its pair (cleared when the pair's choice changes or a
 * merge starts); a refusal of a pair that has left the list is dropped, and an unknown or gone answer whose pair has left
 * says so neutrally. The list is read again after every answer and every 30 seconds.
 */
export function DuplicatePairs({ disabled, onMerged, actionToken }: { disabled: boolean; onMerged: (removedId: string) => void; actionToken: number }) {
  const { t, i18n } = useTranslation('players');
  const queryClient = useQueryClient();
  const pairs = useQuery({
    queryKey: duplicatesKey(),
    queryFn: () => adminRequest(queryClient, fetchDuplicatePairs),
    retry: false,
    refetchInterval: 30_000,
  });
  const divisions = useQuery({
    queryKey: divisionOptionsKey(),
    queryFn: () => adminRequest(queryClient, fetchDivisionOptions),
    retry: false,
  });
  /** The record each pair keeps, when the admin swapped the preset (the earlier registration is the default). */
  const [choices, setChoices] = useState<Readonly<Record<string, string>>>({});
  const [messages, setMessages] = useState<Readonly<Record<string, MergeFailure>>>({});
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  /** The pair whose merge button gets the focus back after a refused or unknown answer. */
  const refocus = useRef<string | null>(null);
  const focusNotice = useRef(false);

  const list = pairs.data ?? [];
  // A refusal is shown only on a pair that is still listed: a pair that has left the list has no message on the screen.
  const listedKeys = new Set(list.map((pair) => pair.key));
  const shownMessages = Object.fromEntries(Object.entries(messages).filter(([key]) => listedKeys.has(key)));
  const divisionNames = new Map((divisions.data ?? []).map((division) => [division.id, division.name]));
  const language = i18n.language || 'sk';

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

  /** The record the pair keeps now: the swap the admin made, else the earlier registration (the server sends it as `a`). */
  function keepIdOf(pair: DuplicatePair): string {
    return choices[pair.key] ?? pair.a.id;
  }

  function viewOf(record: DuplicatePlayer): RecordView {
    return {
      name: record.name,
      nickname: record.nickname,
      when: registeredText(record.createdAt, language),
      source: t(`source.${record.source}`),
      status: t(`status.${record.status}`),
      division: viewDivision(record.divisionId),
    };
  }

  /** The division as the card shows it: its name once the division list has answered; a failed or pending list is said so. */
  function viewDivision(divisionId: string | null): string {
    if (divisionId === null) return t('duplicates.noDivision');
    const name = divisionNames.get(divisionId);
    if (name !== undefined) return t('duplicates.division', { name });
    if (divisions.data) return t('duplicates.divisionUnknown');
    return divisions.isError ? t('duplicates.divisionFailed') : t('duplicates.divisionLoading');
  }

  /** The admin swaps which record stays (in the confirmation): the swap is kept for the pair, and its old message goes. */
  function swap(pair: DuplicatePair) {
    const next = keepIdOf(pair) === pair.a.id ? pair.b.id : pair.a.id;
    setChoices((current) => ({ ...current, [pair.key]: next }));
    setMessages((current) => {
      if (!(pair.key in current)) return current;
      const copy = { ...current };
      delete copy[pair.key];
      return copy;
    });
  }

  function refreshAfterAnswer() {
    void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
    void queryClient.invalidateQueries({ queryKey: divisionsKey });
    void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
    void queryClient.invalidateQueries({ queryKey: adminKey('players', 'target-groups') });
  }

  /** One merge for one pair. A lost answer is sent again with the same request id after a short pause. */
  async function runMerge(pair: DuplicatePair, opener: HTMLElement | null) {
    const keepId = keepIdOf(pair);
    const kept = keepId === pair.a.id ? pair.a : pair.b;
    const removed = keepId === pair.a.id ? pair.b : pair.a;
    const keptLabel = recordLabel(viewOf(kept), t);
    const removedLabel = recordLabel(viewOf(removed), t);
    // A new merge clears the notice and this pair's message.
    setNotice(null);
    setMessages((current) => {
      if (!(pair.key in current)) return current;
      const next = { ...current };
      delete next[pair.key];
      return next;
    });
    setBusyKey(pair.key);
    let outcome: MergeOutcome = { kind: 'unknown' };
    for (let attempt = 1; ; attempt++) {
      try {
        const saved = await adminRequest(queryClient, () => mergeDuplicates(kept.id, removed.id));
        outcome = { kind: 'merged', ...saved };
      } catch (error) {
        outcome = mergeOutcomeOfError(error);
      }
      if (outcome.kind !== 'unknown' || attempt === MERGE_ATTEMPTS) break;
      setRetrying(pair.key);
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
    }
    setRetrying(null);
    setBusyKey(null);
    setConfirming(null);
    refreshAfterAnswer();
    // The pairs are read again before the answer is stated: the list says whether this pair is still there.
    await queryClient.invalidateQueries({ queryKey: duplicatesKey() });
    const stillListed = (queryClient.getQueryData<DuplicatePair[]>(duplicatesKey()) ?? []).some((candidate) => candidate.key === pair.key);

    if (outcome.kind === 'merged') {
      setChoices((current) => {
        const next = { ...current };
        delete next[pair.key];
        return next;
      });
      const moved = outcome.movedMatches > 0 ? ` ${t('duplicates.movedMatches', { count: outcome.movedMatches })}` : '';
      const membership = outcome.movedMembership ? ` ${t('duplicates.movedMembership')}` : '';
      setNotice({ token: actionToken, text: `${t('duplicates.merged', { removed: removedLabel, kept: keptLabel })}${moved}${membership}` });
      focusNotice.current = true;
      onMerged(removed.id);
      return;
    }
    if (outcome.kind === 'session') return;
    if (stillListed) {
      setMessages((current) => ({ ...current, [pair.key]: outcome }));
      if (opener && opener.isConnected) refocus.current = pair.key;
      return;
    }
    // The pair has left the list. An unknown or gone answer is still said, neutrally; a refusal or failure about it is dropped.
    if (outcome.kind === 'unknown' || outcome.kind === 'gone') {
      setNotice({ token: actionToken, text: t('duplicates.leftList') });
      focusNotice.current = true;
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
    body = (
      <p className="admin-review-quiet" role="status">
        {t('duplicates.loading')}
      </p>
    );
  } else if (list.length === 0) {
    body = <p className="admin-review-quiet">{t('duplicates.none')}</p>;
  } else {
    body = (
      <>
        <h2 className="admin-review-heading">{t('duplicates.heading', { count: list.length })}</h2>
        <p className="admin-review-quiet">{t('duplicates.intro')}</p>
        <ul className="admin-duplicate-list">
          {list.map((pair) => {
            const message = shownMessages[pair.key];
            const busy = busyKey === pair.key;
            const first = viewOf(pair.a);
            const second = viewOf(pair.b);
            return (
              <li key={pair.key} className="admin-duplicate-pair" data-pair-key={pair.key}>
                <div className="admin-duplicate-records">
                  {[pair.a, pair.b].map((record) => {
                    const view = viewOf(record);
                    return (
                      <div key={record.id} className="admin-duplicate-record">
                        <span className="admin-duplicate-text">
                          <strong><PlayerName player={view} /></strong>
                          <span className="admin-review-meta">
                            <span className="admin-status-pill">{view.status}</span>
                            <span>{record.age === null ? t('review.ageUnknown') : t('review.age', { age: record.age })}</span>
                            <span>{record.sex === null ? t('review.sexUnknown') : t('review.sex', { sex: t(`sex.${record.sex}`) })}</span>
                            <span>{view.source}</span>
                            {view.when && <span>{t('review.registered', { when: view.when })}</span>}
                            <span>{view.division}</span>
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="admin-review-actions">
                  <button
                    type="button"
                    className="admin-primary-button"
                    ref={(element) => {
                      if (element) buttons.current.set(pair.key, element);
                      else buttons.current.delete(pair.key);
                    }}
                    aria-label={t('duplicates.mergeLabel', { first: recordLabel(first, t), second: recordLabel(second, t) })}
                    disabled={disabled || busyKey !== null}
                    onClick={(event) => setConfirming({ pair, opener: event.currentTarget })}
                  >
                    {t('duplicates.mergeButton')}
                  </button>
                </div>
                {retrying === pair.key && (
                  <p className="admin-review-quiet" role="status">
                    {t('duplicates.retrying')}
                  </p>
                )}
                {busy && retrying !== pair.key && (
                  <p className="admin-review-quiet" role="status">
                    {t('duplicates.merging')}
                  </p>
                )}
                {message && (
                  <p className="admin-form-error admin-review-message" role="alert">
                    {mergeFailureText(message, t)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  const shownNotice = notice !== null && notice.token === actionToken ? notice : null;
  const keepRecord = confirming ? (keepIdOf(confirming.pair) === confirming.pair.a.id ? confirming.pair.a : confirming.pair.b) : null;
  const removeRecord = confirming && keepRecord ? (keepRecord === confirming.pair.a ? confirming.pair.b : confirming.pair.a) : null;

  return (
    <section className="admin-review admin-duplicates" aria-label={t('duplicates.region')}>
      {shownNotice && (
        <p className="admin-players-notice" role="status" tabIndex={-1} ref={noticeRef}>
          {shownNotice.text}
        </p>
      )}
      {pairs.isError && pairs.data !== undefined && (
        <p className="admin-form-error" role="alert">
          {t('duplicates.refreshFailed')}
        </p>
      )}
      {body}
      {confirming && keepRecord && removeRecord && (
        <MergeDialog
          kept={viewOf(keepRecord)}
          removed={viewOf(removeRecord)}
          busy={busyKey === confirming.pair.key}
          onSwap={() => swap(confirming.pair)}
          onCancel={() => {
            refocus.current = confirming.pair.key;
            setConfirming(null);
          }}
          onConfirm={() => void runMerge(confirming.pair, confirming.opener)}
        />
      )}
    </section>
  );
}
