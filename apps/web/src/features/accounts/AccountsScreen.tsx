import '../players/players.css';
import '../admin/admin-dialog.css';
import './accounts.css';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, UserCheck, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isUnanswered } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { SetupConfirmDialog } from '../setup/SetupConfirmDialog';
import { PENDING_ACCOUNTS_KEY, decideAccount, fetchPendingAccounts, type AccountDecision, type PendingAccount } from './accounts-api';

interface Question {
  account: PendingAccount;
  decision: AccountDecision;
}

/** The outcome of the last decision, said in the status line (by email: the account's row may be gone). */
type Outcome =
  | { kind: 'done'; decision: AccountDecision; email: string }
  | { kind: 'decided'; email: string }
  | { kind: 'gone'; email: string }
  | { kind: 'unknown'; email: string }
  | { kind: 'failed'; email: string; code: string };

function outcomeOf(error: unknown, email: string): Outcome {
  if (isUnanswered(error)) return { kind: 'unknown', email };
  if (error instanceof RpcError) {
    if (error.code === 'INVALID_STATE') return { kind: 'decided', email };
    if (error.code === 'NOT_FOUND') return { kind: 'gone', email };
    return { kind: 'failed', email, code: error.code };
  }
  return { kind: 'failed', email, code: 'INTERNAL_ERROR' };
}

/**
 * The platform admin's list of organiser accounts that wait for approval (ADM-010 items 2 to 4): email, name and sign-up
 * date, oldest first, each with approve and reject behind a confirmation. Composed from the players screen's waiting
 * list, the shared panel heading and empty state, and the setup screen's confirmation dialog (ADR 0015). An organiser
 * who opens the address sees that the list is for platform admins only (`403`).
 */
export function AccountsScreen() {
  const { t, i18n } = useTranslation('accounts');
  const queryClient = useQueryClient();
  const [question, setQuestion] = useState<Question | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const focusStatus = useRef(false);

  const list = useQuery({
    queryKey: PENDING_ACCOUNTS_KEY,
    queryFn: () => adminRequest(queryClient, fetchPendingAccounts),
    retry: false,
    refetchInterval: 60_000,
  });

  const decide = useMutation({
    mutationFn: (q: Question) => adminRequest(queryClient, () => decideAccount(q.account.id, q.decision)),
    onSuccess: (_data, q) => setOutcome({ kind: 'done', decision: q.decision, email: q.account.email }),
    onError: (error, q) => setOutcome(outcomeOf(error, q.account.email)),
    onSettled: () => {
      focusStatus.current = true;
      setQuestion(null);
      void queryClient.invalidateQueries({ queryKey: PENDING_ACCOUNTS_KEY });
    },
  });

  // After a decision the row's buttons may be gone: the focus goes to the line that says what happened.
  useEffect(() => {
    if (question === null && focusStatus.current) {
      focusStatus.current = false;
      status.current?.focus();
    }
  }, [question, outcome]);

  const dateFormat = new Intl.DateTimeFormat(i18n.language || 'sk', { dateStyle: 'medium', timeStyle: 'short' });
  const signedUpText = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? null : dateFormat.format(date);
  };

  function outcomeText(o: Outcome): string {
    switch (o.kind) {
      case 'done':
        return t(o.decision === 'approve' ? 'outcome.approved' : 'outcome.rejected', { email: o.email });
      case 'decided':
        return t('outcome.decided', { email: o.email });
      case 'gone':
        return t('outcome.gone', { email: o.email });
      case 'unknown':
        return t('outcome.unknown', { email: o.email });
      default:
        return `${t('outcome.failed', { email: o.email })} ${translateErrorCode(o.code)}`;
    }
  }

  const accounts = list.data ?? [];
  const forbidden = list.error instanceof RpcError && list.error.status === 403;

  const body = (() => {
    if (list.isPending) {
      return (
        <p className="admin-review-quiet" role="status">
          {t('loading')}
        </p>
      );
    }
    if (list.isError) {
      return (
        <div className="admin-review-quiet" role="alert">
          <p>{forbidden ? t('forbidden') : t('loadFailed')}</p>
          {!forbidden && (
            <button type="button" className="admin-secondary-button" onClick={() => void list.refetch()} disabled={list.isFetching}>
              {t('retry')}
            </button>
          )}
        </div>
      );
    }
    if (accounts.length === 0) {
      return <EmptyState icon={<UserCheck aria-hidden="true" />} title={t('empty.title')} detail={t('empty.detail')} />;
    }
    return (
      <ol className="admin-review-list" aria-label={t('listLabel')}>
        {accounts.map((account) => {
          const when = signedUpText(account.createdAt);
          return (
            <li key={account.id} className="admin-review-item" data-account-id={account.id}>
              <div className="admin-review-person">
                <span className="admin-player-cell">
                  <strong className="accounts-name">{account.name}</strong>
                </span>
                <span className="admin-review-meta">
                  <span className="accounts-email">{account.email}</span>
                  {when && <span>{t('signedUp', { when })}</span>}
                </span>
              </div>
              <div className="admin-review-actions">
                <button
                  type="button"
                  className="admin-primary-button"
                  aria-label={t('approveLabel', { email: account.email })}
                  disabled={decide.isPending}
                  onClick={() => setQuestion({ account, decision: 'approve' })}
                >
                  <Check aria-hidden="true" />
                  {t('approve')}
                </button>
                <button
                  type="button"
                  className="admin-secondary-button"
                  aria-label={t('rejectLabel', { email: account.email })}
                  disabled={decide.isPending}
                  onClick={() => setQuestion({ account, decision: 'reject' })}
                >
                  <X aria-hidden="true" />
                  {t('reject')}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    );
  })();

  return (
    <section className="accounts-screen" aria-label={t('title')}>
      <div className="admin-panel">
        <PanelHeading
          eyebrow={t('eyebrow')}
          title={t('title')}
          action={list.data !== undefined && <span className="admin-muted-count">{t('count', { count: accounts.length })}</span>}
        />
        <p className="admin-review-quiet">{t('intro')}</p>
        <p ref={status} tabIndex={-1} className="admin-review-quiet accounts-outcome" role="status" hidden={outcome === null}>
          {outcome ? outcomeText(outcome) : ''}
        </p>
        {body}
      </div>

      {question && (
        <SetupConfirmDialog
          idPrefix="accounts-confirm"
          title={t(question.decision === 'approve' ? 'confirm.approveTitle' : 'confirm.rejectTitle')}
          text={t(question.decision === 'approve' ? 'confirm.approveText' : 'confirm.rejectText', {
            name: question.account.name,
            email: question.account.email,
          })}
          confirmLabel={t(question.decision === 'approve' ? 'approve' : 'reject')}
          busyLabel={t('confirm.busy')}
          cancelLabel={t('confirm.cancel')}
          busy={decide.isPending}
          onCancel={() => setQuestion(null)}
          onConfirm={() => decide.mutate(question)}
          returnTo={null}
        />
      )}
    </section>
  );
}
