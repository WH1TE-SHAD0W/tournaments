import '../players/players.css';
import '../admin/admin-dialog.css';
import './control-room.css';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Check, CircleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatTime } from '@/lib/format';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { fetchFlags, flagsKey, resolveFlag, type OpenFlag } from './flags-api';

/**
 * The open issue flags with resolve (TAB-006 item 2), ported from the prototype's `IssuesView`: the open count, then
 * one card per flag with its kind, table, time and match, and a Vyriešiť button. The server lists open flags only, so
 * the prototype's Vyriešené / Všetky tabs and its resolved count have nothing to show and are left out. After every
 * answer (a refusal included, since the change may have been saved) the list is read again; a flag raised or resolved
 * elsewhere reaches the board through the live table event, which reads this list again (ControlRoomBoard).
 */
export function IssueFlagsPanel({ pollMs }: { pollMs?: number | false }) {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const flags = useQuery({
    queryKey: flagsKey(),
    queryFn: () => adminRequest(queryClient, fetchFlags),
    retry: false,
    refetchInterval: pollMs ?? false,
  });

  const content = (() => {
    if (flags.isPending) {
      return (
        <p className="control-room-status" role="status">
          {t('flags.loading')}
        </p>
      );
    }
    if (flags.isError && flags.data === undefined) {
      return (
        <div className="control-room-status control-room-error" role="alert">
          <CircleAlert aria-hidden="true" />
          <strong>{t('flags.error.title')}</strong>
          <button type="button" className="admin-secondary-button" onClick={() => void flags.refetch()}>
            {t('states.error.retry')}
          </button>
        </div>
      );
    }
    const open = flags.data ?? [];
    return (
      <>
        <div className="admin-issue-summary">
          <div>
            <strong>{open.length}</strong>
            <span>{t('flags.open')}</span>
          </div>
        </div>
        {open.length ? (
          <ul className="admin-issue-list" aria-label={t('flags.list')}>
            {open.map((flag) => (
              <FlagCard key={flag.id} flag={flag} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={<BadgeCheck />} title={t('flags.empty.title')} detail={t('flags.empty.detail')} />
        )}
      </>
    );
  })();

  return (
<div className="control-room-flags">{content}</div>
  );
}

function FlagCard({ flag }: { flag: OpenFlag }) {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const resolve = useMutation({
    mutationFn: () => adminRequest(queryClient, () => resolveFlag(flag.id)),
    onMutate: () => setFailure(null),
    onSettled: () => queryClient.invalidateQueries({ queryKey: flagsKey() }),
    onError: (error) => {
      // A flag that is gone needs no text: the list read again drops it.
      if (error instanceof RpcError && error.code === 'NOT_FOUND') return;
      if (isNoAnswer(error)) {
        setFailure(t('flags.noAnswer'));
        return;
      }
      setFailure(`${t('flags.refused')} ${translateErrorCode(error instanceof RpcError ? error.code : 'INTERNAL_ERROR')}`);
    },
  });

  const unknown = t('card.unknownPlayer');
  const table = flag.tableLabel ?? flag.match?.tableLabel;
  const title = flag.match
    ? t('flags.match', { a: flag.match.playerA ?? unknown, b: flag.match.playerB ?? unknown })
    : t('flags.noMatch');
  return (
    <li className="admin-issue-card" aria-label={t('flags.card', { kind: t(`flags.kind.${flag.kind}`), table: table ?? unknown })}>
      <div className="admin-issue-icon issue-open">
        <CircleAlert aria-hidden="true" />
      </div>
      <div className="admin-issue-copy">
        <div className="admin-issue-meta">
          <span>{t(`flags.kind.${flag.kind}`)}</span>
          <span>{table ? t('queue.table', { label: table }) : t('flags.noTable')}</span>
          <span>
            <time dateTime={flag.createdAt}>{formatTime(flag.createdAt)}</time>
          </span>
        </div>
        <h2>{title}</h2>
        {flag.match?.divisionName && <p>{flag.match.divisionName}</p>}
        <span className="admin-status-label status-open">
          <i />
          {t('flags.status')}
        </span>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
      </div>
      <button type="button" className="admin-secondary-button" disabled={resolve.isPending} onClick={() => resolve.mutate()}>
        <Check aria-hidden="true" />
        {resolve.isPending ? t('flags.resolving') : t('flags.resolve')}
      </button>
    </li>
  );
}

/** The flags section of the board, under its own heading (TAB-006 item 2). */
export function BoardFlagsSection({ pollMs }: { pollMs?: number | false }) {
  const { t } = useTranslation('control-room');
  return (
    <section className="admin-panel admin-flags-panel" aria-label={t('flags.title')}>
      <PanelHeading eyebrow={t('flags.eyebrow')} title={t('flags.title')} />
      <IssueFlagsPanel pollMs={pollMs} />
    </section>
  );
}

/** The issues section of the console (`/admin/issues`): the same list, read every 3 seconds as it has no live socket. */
export function IssuesScreen() {
  const { t } = useTranslation('control-room');
  return (
    <section className="admin-screen-content control-room" aria-label={t('flags.title')}>
      <IssueFlagsPanel pollMs={ISSUES_POLL_MS} />
    </section>
  );
}

/** How often the issues section reads the flags (the same 3 seconds as the board's polling fallback, LIV-006). */
export const ISSUES_POLL_MS = 3_000;
