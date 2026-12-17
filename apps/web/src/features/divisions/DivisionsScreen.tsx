import './divisions.css';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Braces, CircleAlert, Plus, RefreshCw, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading, StatCard } from '../admin/shared';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { DivisionCard, type ActionKind } from './DivisionCard';
import { createDivision, fetchDivisions, fetchMembership, mergeDivisions, renameDivision, splitDivision, divisionsKey, membershipKey } from './divisions-api';
import {
  checkDivisionForm,
  isDivisionLocked,
  isTooSmall,
  membersByDivision,
  sortDivisions,
  splitPlayerIds,
  type AdminDivision,
  type FormProblem,
} from './divisions-model';

type OpenAction = { kind: ActionKind; divisionId: string } | null;
type Notice = { tone: 'status' | 'error'; text: string } | null;

/** What the admin sees when a request fails: a lock or a changed list is shown as such, the server's code otherwise. */
function describeError(error: unknown, t: (key: 'screen.error.locked' | 'screen.error.stale' | 'screen.error.network' | 'screen.error.unknown') => string): { text: string; refresh: boolean } {
  if (error instanceof RpcError) {
    if (error.status === 409) return { text: t('screen.error.locked'), refresh: true };
    if (error.status === 400 && error.field === 'playerIds') return { text: t('screen.error.stale'), refresh: true };
    return { text: translateErrorCode(error.code), refresh: false };
  }
  if (error instanceof RpcNetworkError) return { text: t('screen.error.network'), refresh: false };
  return { text: t('screen.error.unknown'), refresh: false };
}

/**
 * The admin divisions screen (DIV-003 AC1): create, rename, split and merge divisions while their groups are not
 * locked. Moving players between divisions is not here (it waits for #271 and #289).
 */
export function DivisionsScreen() {
  const { t } = useTranslation('divisions');
  const queryClient = useQueryClient();

  const divisionsQuery = useQuery({
    queryKey: divisionsKey,
    queryFn: () => adminRequest(queryClient, fetchDivisions),
    retry: false,
  });
  const membershipQuery = useQuery({
    queryKey: membershipKey,
    queryFn: () => adminRequest(queryClient, fetchMembership),
    retry: false,
  });

  const [notice, setNotice] = useState<Notice>(null);
  const [open, setOpen] = useState<OpenAction>(null);
  const returnFocusTo = useRef<string | null>(null);

  // Create form state.
  const [newName, setNewName] = useState('');
  const [newMin, setNewMin] = useState('0');
  const [newMax, setNewMax] = useState('120');
  const [newSex, setNewSex] = useState<AdminDivision['sexRule']>('any');
  const [createProblem, setCreateProblem] = useState<FormProblem | null>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: divisionsKey });
  const failed = (error: unknown) => {
    const { text, refresh } = describeError(error, t);
    setNotice({ tone: 'error', text });
    if (refresh) void invalidate();
  };
  const succeeded = (text: string) => {
    setNotice({ tone: 'status', text });
    setOpen(null);
    void invalidate();
  };

  const createMutation = useMutation({
    mutationFn: (input: { name: string; minAge: number; maxAge: number; sexRule: AdminDivision['sexRule'] }) =>
      adminRequest(queryClient, () => createDivision(input)),
    onSuccess: () => {
      setNewName('');
      succeeded(t('screen.create.created'));
    },
    onError: failed,
  });
  const renameMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) => adminRequest(queryClient, () => renameDivision(input.id, input.name)),
    onSuccess: () => succeeded(t('screen.rename.saved')),
    onError: failed,
  });
  const splitMutation = useMutation({
    mutationFn: (input: Parameters<typeof splitDivision>[0]) => adminRequest(queryClient, () => splitDivision(input)),
    onSuccess: () => succeeded(t('screen.split.done')),
    onError: failed,
  });
  const mergeMutation = useMutation({
    mutationFn: (input: { source: string; target: string }) => adminRequest(queryClient, () => mergeDivisions(input.source, input.target)),
    onSuccess: () => succeeded(t('screen.merge.done')),
    onError: failed,
  });
  const busy = createMutation.isPending || renameMutation.isPending || splitMutation.isPending || mergeMutation.isPending;

  // After Escape or a finished action, focus goes back to the button that opened the form.
  useEffect(() => {
    if (open === null && returnFocusTo.current) {
      document.getElementById(returnFocusTo.current)?.focus();
      returnFocusTo.current = null;
    }
  }, [open]);

  const divisions = useMemo(() => sortDivisions(divisionsQuery.data ?? []), [divisionsQuery.data]);
  const members = useMemo(() => membersByDivision(membershipQuery.data ?? []), [membershipQuery.data]);
  const smallCount = divisions.filter((division) => isTooSmall(members.get(division.id)?.length ?? 0)).length;
  const playerTotal = divisions.reduce((sum, division) => sum + (members.get(division.id)?.length ?? 0), 0);

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = checkDivisionForm({ name: newName, minAge: newMin, maxAge: newMax });
    setCreateProblem(problem);
    if (problem) return;
    setNotice(null);
    createMutation.mutate({ name: newName.trim(), minAge: Number(newMin), maxAge: Number(newMax), sexRule: newSex });
  }

  function openAction(kind: ActionKind, divisionId: string, triggerId: string) {
    setNotice(null);
    returnFocusTo.current = triggerId;
    setOpen({ kind, divisionId });
  }

  function closeAction() {
    setOpen(null);
  }

  const divisionsLoaded = divisionsQuery.data !== undefined;
  const loadFailed = divisionsQuery.isError && !divisionsLoaded;
  const stale = divisionsQuery.isError && divisionsLoaded;

  return (
    <div className="admin-screen-content admin-divisions">
      <div className="admin-toolbar">
        <form className="admin-create-division" onSubmit={submitCreate} noValidate>
          <div className="admin-create-fields">
            <label className="admin-field">
              <span className="sr-only">{t('screen.create.label')}</span>
              <input
                id="new-division"
                placeholder={t('screen.create.placeholder')}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                aria-invalid={createProblem === 'nameRequired' ? true : undefined}
              />
            </label>
            <label className="admin-field">
              <span>{t('screen.create.minAge')}</span>
              <input type="number" inputMode="numeric" min={0} max={120} value={newMin} onChange={(event) => setNewMin(event.target.value)} />
            </label>
            <label className="admin-field">
              <span>{t('screen.create.maxAge')}</span>
              <input type="number" inputMode="numeric" min={0} max={120} value={newMax} onChange={(event) => setNewMax(event.target.value)} />
            </label>
            <label className="admin-field">
              <span>{t('screen.create.sex')}</span>
              <select value={newSex} onChange={(event) => setNewSex(event.target.value as AdminDivision['sexRule'])}>
                <option value="any">{t('screen.sex.any')}</option>
                <option value="male">{t('screen.sex.male')}</option>
                <option value="female">{t('screen.sex.female')}</option>
              </select>
            </label>
          </div>
          <button className="admin-primary-button" type="submit" disabled={createMutation.isPending}>
            <Plus aria-hidden="true" />
            {t('screen.create.submit')}
          </button>
        </form>
        {createProblem && (
          <p className="admin-field-error" role="alert">
            {t(`screen.validation.${createProblem}`)}
          </p>
        )}
      </div>

      <div className="admin-stat-row">
        <StatCard label={t('screen.stats.divisions')} value={divisions.length} icon={<Braces aria-hidden="true" />} meta={t('screen.stats.divisionsMeta')} />
        <StatCard label={t('screen.stats.players')} value={playerTotal} icon={<Users aria-hidden="true" />} meta={t('screen.stats.playersMeta')} />
        <StatCard label={t('screen.stats.small')} value={smallCount} icon={<CircleAlert aria-hidden="true" />} meta={t('screen.stats.smallMeta')} />
      </div>

      {notice && (
        <p className={notice.tone === 'error' ? 'admin-notice admin-notice-error' : 'admin-notice'} role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}

      <section className="admin-panel">
        <PanelHeading eyebrow={t('screen.list.eyebrow')} title={t('screen.list.title')} />

        {divisionsQuery.isPending && (
          <p className="admin-loading" role="status" aria-busy="true">
            {t('screen.loading')}
          </p>
        )}

        {loadFailed && (
          <div className="admin-load-error">
            <EmptyState title={t('screen.loadError.title')} detail={`${t('screen.loadError.detail')} ${describeError(divisionsQuery.error, t).text}`} />
            <button className="admin-secondary-button" type="button" onClick={() => void divisionsQuery.refetch()}>
              <RefreshCw aria-hidden="true" />
              {t('screen.refresh')}
            </button>
          </div>
        )}

        {stale && (
          <div className="admin-notice admin-notice-stale" role="alert">
            <span>{t('screen.stale')}</span>
            <button className="admin-secondary-button" type="button" onClick={() => void divisionsQuery.refetch()}>
              <RefreshCw aria-hidden="true" />
              {t('screen.refresh')}
            </button>
          </div>
        )}

        {divisionsLoaded && divisions.length === 0 && <EmptyState title={t('screen.empty.title')} detail={t('screen.empty.detail')} />}

        {divisionsLoaded && divisions.length > 0 && (
          <div className="admin-division-list">
            {divisions.map((division) => {
              const pool = divisions.filter((other) => other.id !== division.id && !isDivisionLocked(other));
              const openKind = open?.divisionId === division.id ? open.kind : null;
              return (
                <DivisionCard
                  key={division.id}
                  division={division}
                  memberCount={members.get(division.id)?.length ?? 0}
                  targets={pool}
                  openKind={openKind}
                  busy={busy}
                  onOpen={(kind, triggerId) => openAction(kind, division.id, triggerId)}
                  onClose={closeAction}
                  onRename={(name) => {
                    setNotice(null);
                    renameMutation.mutate({ id: division.id, name });
                  }}
                  onSplit={(name) => {
                    setNotice(null);
                    splitMutation.mutate({
                      sourceDivisionId: division.id,
                      newName: name,
                      minAge: division.minAge,
                      maxAge: division.maxAge,
                      sexRule: division.sexRule,
                      playerIds: splitPlayerIds(members.get(division.id) ?? []),
                    });
                  }}
                  onMerge={(targetId) => {
                    setNotice(null);
                    mergeMutation.mutate({ source: division.id, target: targetId });
                  }}
                />
              );
            })}
          </div>
        )}
      </section>

      <div className="admin-info-strip">
        <CircleAlert aria-hidden="true" />
        <span>{t('screen.info')}</span>
      </div>
    </div>
  );
}
