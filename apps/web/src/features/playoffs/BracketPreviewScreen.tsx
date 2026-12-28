import './bracket-preview.css';
import '../admin/admin-dialog.css';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronDown, CircleAlert, Dices, ListOrdered } from 'lucide-react';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey, adminRequest } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { fetchDivisions } from '../groups/api';
import { BracketBoard } from './BracketBoard';
import { ConfirmBracketDialog } from './ConfirmBracketDialog';
import { FinalPlacingsPanel } from './FinalPlacingsPanel';
import { PlayoffMatchesPanel } from './PlayoffMatchesPanel';
import { OneGroupRuleForm, QualifierRuleForm } from './QualifierRuleForm';
import { fetchMembership, membershipKey } from '../divisions/divisions-api';
import { listedDivisions, membersByDivision } from '../divisions/divisions-model';
import { QualifiersPanel } from './QualifiersPanel';
import { TieNotice, TieResolution } from './TieResolution';
import { UnplayedMatchesPanel } from './UnplayedMatchesPanel';
import {
  chooseTieDecider,
  confirmBracket,
  drawSeedTies,
  fetchBracketPreview,
  fetchQualifiers,
  previewKey,
  qualifiersKey,
  type BracketMode,
  type DeciderChoice,
} from './playoffs-api';
import { confirmBlock, countText, drawPending, openTies, seedLabel } from './playoffs-model';
import { PlayerName } from '@/components/PlayerName';
import type { NamedPlayer } from '@/lib/player-name';

const MODES: readonly BracketMode[] = ['byes', 'play_in'];

/**
 * The admin bracket preview (BRK-002 items 1 and 2, BRK-003 item 1, BRK-004 items 1 and 3), ported from the prototype's
 * `BracketView` (admin-screens.tsx): the toolbar with the division filter, then one division's section. The prototype's
 * seed swap is left out here: BRK-004 item 2 is retired, the seeds come only from the group results. Once the bracket is
 * confirmed, the final placings and completing the division follow it (BRK-006 item 1, FinalPlacingsPanel). While the
 * group stage is not complete, the unplayed group matches can be forced (BRK-001 item 2, UnplayedMatchesPanel).
 */
export function BracketPreviewScreen({
  division: shownDivision,
  onChooseDivision,
}: {
  /** The division to show (the bracket section's `?division=`, #1118); the screen's own choice when not given. */
  division?: string | null;
  onChooseDivision?: (divisionId: string) => void;
} = {}) {
  const { t } = useTranslation('playoffs');
  const queryClient = useQueryClient();
  const [ownChoice, setOwnChoice] = useState<string | null>(null);
  const chosenDivision = shownDivision !== undefined ? shownDivision : ownChoice;
  const setChosenDivision = (id: string) => (onChooseDivision ? onChooseDivision(id) : setOwnChoice(id));

  const divisionsQuery = useQuery({ queryKey: adminKey('divisions'), queryFn: () => fetchDivisions(queryClient) });
  // DIV-015 item 8: both pools, the normal ones first, an SSTZ category named with its pool.
  const divisions = listedDivisions(divisionsQuery.data ?? []);
  const divisionId = divisions.some((d) => d.id === chosenDivision) ? chosenDivision : (divisions[0]?.id ?? null);
  const division = divisions.find((d) => d.id === divisionId);

  return (
    <div id="bracket-preview" tabIndex={-1} className="admin-screen-content bracket-screen outline-none">
      <section className="admin-bracket-toolbar">
        <div>
          <span className="admin-muted-count">{t('preview.toolbarCount')}</span>
          <p>{t('preview.toolbarHint')}</p>
        </div>
        <div className="bracket-toolbar-tools">
          <label className="admin-select-wrap">
            <span className="sr-only">{t('preview.divisionLabel')}</span>
            <select value={divisionId ?? ''} onChange={(event) => setChosenDivision(event.target.value)} disabled={divisions.length === 0}>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          <button
            type="button"
            className="admin-secondary-button"
            disabled={divisionId === null}
            onClick={() => {
              void queryClient.invalidateQueries({ queryKey: adminKey('divisions') });
              if (divisionId) void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', divisionId) });
            }}
          >
            {t('preview.refresh')}
          </button>
        </div>
      </section>

      {divisionsQuery.isPending && (
        <p className="bracket-muted" role="status">
          {t('preview.loading')}
        </p>
      )}
      {divisionsQuery.isError && <ErrorState onRetry={() => void divisionsQuery.refetch()} />}
      {divisionsQuery.isSuccess && divisions.length === 0 && (
        <EmptyState title={t('preview.noDivisionTitle')} detail={t('preview.noDivisionDetail')} />
      )}
      {divisionId !== null && division && <DivisionPreview key={divisionId} divisionId={divisionId} divisionName={division.name} />}
    </div>
  );
}

function ErrorState({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('playoffs');
  return (
    <div className="bracket-error" role="alert">
      <EmptyState title={t('preview.errorTitle')} detail={t('preview.errorDetail')} />
      <button type="button" className="admin-secondary-button" onClick={onRetry}>
        {t('preview.retry')}
      </button>
    </div>
  );
}

/** What a failed action says: a lost answer, a stale preview, or the server's code translated. */
function failureText(t: (key: 'preview.noAnswer' | 'confirm.stale') => string, error: unknown): string {
  if (error instanceof RpcNetworkError) return t('preview.noAnswer');
  const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
  if (code === 'STALE_VERSION') return t('confirm.stale');
  return translateErrorCode(code);
}

function DivisionPreview({ divisionId, divisionName }: { divisionId: string; divisionName: string }) {
  const { t } = useTranslation('playoffs');
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<BracketMode | null>(null);
  const [showCounts, setShowCounts] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resolutionOpen, setResolutionOpen] = useState(false);
  const [focusTie, setFocusTie] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const tieHeading = useRef<HTMLHeadingElement>(null);

  const qualifiersQuery = useQuery({ queryKey: qualifiersKey(divisionId), queryFn: () => fetchQualifiers(queryClient, divisionId) });
  const previewQuery = useQuery({ queryKey: previewKey(divisionId), queryFn: () => fetchBracketPreview(queryClient, divisionId) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', divisionId) });
  // A confirmed bracket also changes the division cards above (#1118): their pairings and the division's stage.
  const refreshCards = () => {
    void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', 'overview') });
    void queryClient.invalidateQueries({ queryKey: adminKey('divisions') });
  };

  const confirmMutation = useMutation({
    mutationFn: (input: { mode: BracketMode; version: string }) => confirmBracket(queryClient, divisionId, input),
    onSuccess: () => {
      setConfirmOpen(false);
      setNotice({ tone: 'ok', text: t('confirm.done') });
      refresh();
      refreshCards();
    },
    onError: (error) => {
      // A lost answer keeps the dialog open, so the same confirmation is sent again with the same request id.
      if (error instanceof RpcNetworkError) return;
      setConfirmOpen(false);
      setNotice({ tone: 'error', text: failureText(t, error) });
      refresh();
    },
  });
  const deciderMutation = useMutation({
    mutationFn: (choice: DeciderChoice) => chooseTieDecider(queryClient, divisionId, choice),
    onSuccess: () => {
      setNotice({ tone: 'ok', text: t('tie.saved') });
      refresh();
    },
    onError: () => refresh(),
  });
  const seedDrawMutation = useMutation({
    mutationFn: () => drawSeedTies(queryClient, divisionId),
    onSuccess: () => {
      setNotice({ tone: 'ok', text: t('seedDraw.done') });
      refresh();
    },
    onError: (error) => {
      setNotice({ tone: 'error', text: failureText(t, error) });
      refresh();
    },
  });

  // BRK-002 item 4: the rule of one group counts its players and those of them who may advance (no club player).
  const oneGroup = qualifiersQuery.data?.cutLine.groups.length === 1;
  const membershipQuery = useQuery({ queryKey: membershipKey, queryFn: () => adminRequest(queryClient, fetchMembership), enabled: oneGroup, retry: false });

  // The notice opens the resolution, then brings it into view and moves the focus onto its heading.
  useEffect(() => {
    if (focusTie === 0 || !tieHeading.current) return;
    tieHeading.current.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    tieHeading.current.focus();
  }, [focusTie]);

  if (qualifiersQuery.isError || previewQuery.isError) {
    return (
      <ErrorState
        onRetry={() => {
          void qualifiersQuery.refetch();
          void previewQuery.refetch();
        }}
      />
    );
  }
  if (qualifiersQuery.isPending || previewQuery.isPending) {
    return (
      <p className="bracket-muted" role="status">
        {t('preview.loading')}
      </p>
    );
  }

  const view = qualifiersQuery.data;
  const preview = previewQuery.data;
  if (view.status === 'no_groups') return <EmptyState title={t('preview.noGroupsTitle')} detail={t('preview.noGroupsDetail')} />;
  // BRK-001 item 4, BRK-006 item 4 (#1321): under 6 players there is no bracket. Unplayed group matches can be forced
  // as for any division, and the group standings are the final placings, completed here.
  if (preview.blocker === 'small_division') {
    return (
      <>
        {notice && (
          <div className={`bracket-notice bracket-notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
            <strong>{notice.text}</strong>
          </div>
        )}
        <div className="bracket-notice bracket-notice-warn" role="status" data-testid="small-division-notice">
          <strong>{t('small.title')}</strong>
          <span>{t('small.detail')}</span>
        </div>
        {view.unfinishedMatches > 0 && (
          <UnplayedMatchesPanel
            divisionId={divisionId}
            onForced={(action) => {
              setNotice({ tone: 'ok', text: action.kind === 'walkover' ? t('unplayed.walkoverDone') : t('unplayed.cancelDone') });
              refresh();
            }}
            onFailed={(text) => {
              setNotice({ tone: 'error', text });
              refresh();
            }}
          />
        )}
        <FinalPlacingsPanel key={`${divisionId}-${view.unfinishedMatches}`} divisionId={divisionId} divisionName={divisionName} fromGroup />
      </>
    );
  }

  const members = membershipQuery.data ? membersByDivision(membershipQuery.data).get(divisionId) : undefined;
  const ties = openTies(view);
  const block = confirmBlock(view, preview);
  const activeMode = mode ?? preview.defaultMode;
  const brackets = preview.brackets;
  const playerById = new Map(preview.qualifiers.map((q) => [q.playerId, q]));
  const playerOf = (id: string): NamedPlayer => playerById.get(id) ?? { name: '' };
  const modeName = (m: BracketMode) => t(`mode.${m}`);
  const qualifierCount = view.status === 'confirmed' ? preview.qualifiers.length : view.cutLine.total;

  return (
    <>
      {notice && (
        <div className={`bracket-notice bracket-notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <strong>{notice.text}</strong>
        </div>
      )}
      {view.status === 'provisional' && (
        <div className="bracket-notice bracket-notice-warn" role="status">
          <strong>{t('preview.provisionalTitle')}</strong>
          <span>{t('preview.provisionalDetail', { n: view.unfinishedMatches })}</span>
        </div>
      )}
      {/* BRK-001 items 1 and 2: the preview stays closed until every group match is finished, or forced here. */}
      {preview.blocker === 'group_stage_incomplete' && (
        <UnplayedMatchesPanel
          divisionId={divisionId}
          onForced={(action, groupStage) => {
            const done = action.kind === 'walkover' ? t('unplayed.walkoverDone') : t('unplayed.cancelDone');
            const after = groupStage.bracketOpen ? t('unplayed.opened') : t('unplayed.left', { n: groupStage.unfinishedMatches });
            setNotice({ tone: 'ok', text: `${done} ${after}` });
            refresh();
          }}
          onFailed={(text) => {
            setNotice({ tone: 'error', text });
            refresh();
          }}
        />
      )}
      {view.status === 'confirmed' && (
        <div className="bracket-notice bracket-notice-ok" role="status">
          <strong>{t('preview.confirmedTitle')}</strong>
          <span>{t('preview.confirmedDetail')}</span>
        </div>
      )}
      {ties.length > 0 && (
        <TieNotice
          ties={ties}
          onOpen={() => {
            setResolutionOpen(true);
            setFocusTie((n) => n + 1);
          }}
        />
      )}

      {drawPending(view) && (
        <div className="admin-panel bracket-seed-draw">
          <div>
            <strong>{t('seedDraw.title')}</strong>
            <span>{t('seedDraw.detail')}</span>
          </div>
          <button type="button" className="admin-small-primary" disabled={seedDrawMutation.isPending} onClick={() => seedDrawMutation.mutate()}>
            <Dices aria-hidden="true" />
            {t('seedDraw.button')}
          </button>
        </div>
      )}

      {/* A new rule from the server starts the form again from it; a refused save keeps the typed value. */}
      {oneGroup ? (
        <OneGroupRuleForm
          key={`${view.everyone}-${view.rule.count}`}
          view={view}
          players={members?.active}
          eligible={members?.eligible}
          playersFailed={membershipQuery.isError && !membershipQuery.data}
          onRetry={() => void membershipQuery.refetch()}
          onSaved={() => {
            setNotice({ tone: 'ok', text: t('rule.saved') });
            refresh();
          }}
        />
      ) : (
        <QualifierRuleForm
          key={`${view.rule.mode}-${view.rule.count}`}
          view={view}
          onSaved={() => {
            setNotice({ tone: 'ok', text: t('rule.saved') });
            refresh();
          }}
        />
      )}

      <QualifiersPanel view={view} />

      {resolutionOpen && ties.length > 0 && (
        <TieResolution
          ref={tieHeading}
          ties={ties}
          busy={deciderMutation.isPending}
          error={deciderMutation.isError ? { tieKey: deciderMutation.variables.groupId ?? 'last-spot', text: failureText(t, deciderMutation.error) } : null}
          onChoose={(tie, decider) => deciderMutation.mutate(tie.groupId === null ? { decider } : { decider, groupId: tie.groupId })}
          onClose={() => setResolutionOpen(false)}
        />
      )}

      <section className="admin-bracket-section" aria-labelledby="bracket-title">
        <header>
          <div>
            <span className="admin-eyebrow">{t('preview.eyebrow', { division: divisionName.toUpperCase(), count: qualifierCount })}</span>
            <h2 id="bracket-title">{t('preview.title')}</h2>
          </div>
          <span className={`admin-bracket-status bracket-status-${view.status}`}>
            <i />
            {t(`preview.status.${view.status}`)}
          </span>
        </header>

        {view.status !== 'confirmed' && (
          <>
        <div className="bracket-modes" role="group" aria-label={t('mode.label')}>
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              className={m === activeMode ? 'admin-small-primary' : 'admin-secondary-button'}
              aria-pressed={m === activeMode}
              onClick={() => setMode(m)}
            >
              {modeName(m)}
              {m === preview.defaultMode ? ` · ${t('mode.default')}` : ''}
            </button>
          ))}
        </div>
        <p className="bracket-muted">{activeMode === 'byes' ? t('mode.byesDetail') : t('mode.play_inDetail')}</p>

        {brackets ? <BracketBoard bracket={brackets[activeMode]} playerOf={playerOf} /> : <p className="bracket-muted">{t('mode.notReady')}</p>}

        {preview.players.length > 0 && (
          <div className="bracket-counts">
            <button type="button" className="admin-secondary-button" aria-expanded={showCounts} onClick={() => setShowCounts((s) => !s)}>
              <ListOrdered aria-hidden="true" />
              {showCounts ? t('counts.hide') : t('counts.show')}
            </button>
            {showCounts && (
              <div className="admin-table-scroll">
                <table className="admin-data-table bracket-counts-table">
                  <caption>{t('counts.title')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('counts.seed')}</th>
                      <th scope="col">{t('counts.player')}</th>
                      {preview.countsSameInBothModes ? (
                        <th scope="col">{t('counts.matches')}</th>
                      ) : (
                        MODES.map((m) => (
                          <th scope="col" key={m}>
                            {t(`counts.${m}`)}
                          </th>
                        ))
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.players.map((p) => (
                      <tr key={p.playerId}>
                        <td>
                          <span className="admin-seed-pill">{seedLabel(p.seed)}</span>
                        </td>
                        <td><PlayerName player={playerOf(p.playerId)} /></td>
                        {preview.countsSameInBothModes ? (
                          <td>{countText(p.counts.byes)}</td>
                        ) : (
                          MODES.map((m) => <td key={m}>{countText(p.counts[m])}</td>)
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="bracket-muted">
                  {preview.countsSameInBothModes ? `${t('counts.same')} ` : ''}
                  {t('counts.note')}
                </p>
              </div>
            )}
          </div>
        )}

          </>
        )}

        {view.status !== 'confirmed' && (
          <div className="bracket-confirm">
            {block !== null && (
              <p className="bracket-confirm-why" id="bracket-confirm-why">
                <CircleAlert aria-hidden="true" />
                {t(`confirm.blocked.${block}`)}
              </p>
            )}
            <button
              type="button"
              className="admin-small-primary"
              disabled={block !== null || confirmMutation.isPending}
              aria-describedby={block !== null ? 'bracket-confirm-why' : undefined}
              onClick={() => {
                confirmMutation.reset();
                setConfirmOpen(true);
              }}
            >
              {t('confirm.button')}
            </button>
          </div>
        )}
      </section>

      {/* BRK-006 item 1: once the bracket is confirmed, its final placings and completing the division. */}
      {view.status === 'confirmed' && (
        <PlayoffMatchesPanel
          divisionId={divisionId}
          onSaved={(text) => {
            setNotice({ tone: 'ok', text });
            refresh();
          }}
        />
      )}
      {view.status === 'confirmed' && <FinalPlacingsPanel divisionId={divisionId} divisionName={divisionName} />}

      {confirmOpen && preview.version && (
        <ConfirmBracketDialog
          modeName={modeName(activeMode)}
          busy={confirmMutation.isPending}
          error={confirmMutation.isError ? failureText(t, confirmMutation.error) : null}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => confirmMutation.mutate({ mode: activeMode, version: preview.version ?? '' })}
        />
      )}
    </>
  );
}
