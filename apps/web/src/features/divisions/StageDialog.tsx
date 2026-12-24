import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Play, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { adminKey } from '../admin/admin-api';
import { fetchGroupSizes, fetchGroups } from '../groups/api';
import type { AdminDivision } from './divisions-model';
import { StartLeftOut, StartPreview } from './StartPreview';
import { useStartPreview } from './use-start-preview';
import { confirmLines, lockSizeSummary, type ConfirmLine, type SentMove } from './stage-model';
import type { LeftOutPlayer } from './start-preview-api';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The stage confirmation (DIV-004 AC2, DIV-008 AC1), a real dialog modelled on the withdraw dialog: the focus starts on the safe
 * default, Cancel; Tab and Shift+Tab stay inside; Escape closes it unless the move is on its way. The lines say only
 * what the server does (stage-model.ts `confirmLines`). A lock also says how many groups and players there are, and
 * names the groups that will have no match: the dialog reads the groups itself, so the card and the groups board show the
 * same text, and the confirmation waits for them. `failure` is the text of a lost answer: the dialog stays open so
 * the same move is sent again with the same request id.
 */
export function StageDialog({
  divisionId,
  name,
  move,
  failure,
  busy,
  onCancel,
  onConfirm,
  division,
}: {
  divisionId: string;
  name: string;
  move: SentMove;
  /** The text of a lost answer, or null. Other refusals close the dialog and show their text on the page. */
  failure: string | null;
  busy: boolean;
  onCancel: () => void;
  /** `seeds`: the players picked in the start preview (DIV-011), best first; empty for a lock. */
  onConfirm: (seeds: string[]) => void;
  /** The division, for the start preview (#1113); without it the start shows only its lines. */
  division?: AdminDivision;
}) {
  const { t } = useTranslation('divisions');
  const queryClient = useQueryClient();
  // #1113: the seeds picked in the start preview; kept while the dialog is open, so a retry sends the same request.
  const [picked, setPicked] = useState<string[]>([]);
  const preview = useStartPreview(division, picked, move === 'start' && division !== undefined);
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const Icon = move === 'start' ? Play : Lock;
  // The group sizes are read for a lock only. A cached answer is not shown as current: the summary and Confirm wait for the
  // read made after this opening, and a failed read leaves no summary (the error and retry show instead).
  const sizes = useQuery({
    queryKey: adminKey('groups', divisionId),
    queryFn: () => fetchGroups(queryClient, divisionId),
    enabled: move === 'lock',
    refetchOnMount: 'always',
    retry: false,
    select: (groups) => groups.map((group) => ({ name: group.name, players: group.members.length })),
  });
  const summary = sizes.isSuccess && sizes.isFetchedAfterMount ? lockSizeSummary(sizes.data) : null;
  // DIV-004 item 3: the real count the start takes (the server's start set, `group-sizes`), shown before confirming.
  const smallReading = useQuery({
    queryKey: adminKey('divisions', divisionId, 'small-choice'),
    queryFn: () => fetchGroupSizes(queryClient, divisionId) as Promise<{ playerCount: number; absent?: LeftOutPlayer[] }>,
    enabled: move === 'start',
    refetchOnMount: 'always',
    retry: false,
  });
  // A start does not wait for its preview (nothing can be picked before it loads, so it sends no seeds); only seeds
  // without a free place block it, since the server would refuse them.
  const startReady = division === undefined || preview.failed || (!preview.noRoom && !preview.plan.blocked);
  // DIV-004 item 6: who the start leaves out, and that it would be refused because nobody it could take is present.
  const counted = move === 'start' && smallReading.isSuccess && smallReading.isFetchedAfterMount ? smallReading.data : undefined;
  // When that read failed, the preview's own players answer by the same rule.
  const ownCount = move === 'start' && smallReading.isError && !preview.loading && !preview.failed;
  const leftOut = counted?.absent ?? (ownCount ? preview.absent : []);
  const nobodyPresent = (counted?.playerCount ?? (ownCount ? preview.players.length : undefined)) === 0 && leftOut.length > 0;
  // A start waits for its real count (or its failed read, which shows the preview's own count).
  const confirmReady = move === 'start' ? (smallReading.isSuccess || smallReading.isError) && startReady && !nobodyPresent : summary !== null;
  const loadingSizes = move === 'lock' && summary === null && !sizes.isError;
  // Every line is a literal key, so the translation keys are checked (i18n types).
  const lineText: Record<ConfirmLine, string> = {
    'start.draws': t('screen.stage.dialog.start.draws'),
    'start.time': t('screen.stage.dialog.start.time'),
    'start.stillEditable': t('screen.stage.dialog.start.stillEditable'),
    'start.noRename': t('screen.stage.dialog.start.noRename'),
    'start.format': t('screen.stage.dialog.start.format'),
    'lock.locks': t('screen.stage.dialog.lock.locks'),
    'lock.matches': t('screen.stage.dialog.lock.matches'),
    'lock.queues': t('screen.stage.dialog.lock.queues'),
    'lock.everyPlayer': t('screen.stage.dialog.lock.everyPlayer'),
    noBack: t('screen.stage.dialog.noBack'),
  };

  // The focus moves into the dialog, onto the safe default.
  useEffect(() => {
    cancel.current?.focus();
  }, []);

  // While the move is on its way every button is off, so the focus stays on the dialog itself. When it ends with a failure
  // (a lost answer keeps the dialog open), the focus goes to Cancel, from where Tab reaches the retry.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      dialog.current?.focus();
    } else if (wasBusy.current) {
      wasBusy.current = false;
      cancel.current?.focus();
    }
  }, [busy]);

  // Escape and Tab are read at the document: the focus can be on the body while the move runs, and Tab must stay inside.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onCancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const sheet = dialog.current;
      if (!sheet) return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      // The section itself is an edge too: Shift+Tab from it must not leave the dialog (as WithdrawDialog does).
      if (event.shiftKey && (active === first || active === sheet || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="stage-title" aria-describedby="stage-text">
        <header className="admin-dialog-heading">
          <Icon aria-hidden="true" />
          <h2 id="stage-title">{t(move === 'start' ? 'screen.stage.dialog.startTitle' : 'screen.stage.dialog.lockTitle', { name })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('screen.stage.dialog.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        {move === 'start' && division !== undefined && <StartPreview preview={preview} picked={picked} onPick={setPicked} busy={busy} playerCount={counted?.playerCount} />}
        {move === 'start' && <StartLeftOut players={leftOut} nobodyPresent={nobodyPresent} />}
        <ul id="stage-text" className="admin-dialog-text">
          {summary && (
            <>
              <li>{t('screen.stage.dialog.lock.groupsCount', { count: summary.groups })}</li>
              <li>{t('screen.stage.dialog.lock.playersCount', { count: summary.players })}</li>
              {summary.withoutMatches.map((group) => (
                <li key={group.name}>
                  {t(group.kind === 'empty' ? 'screen.stage.dialog.lock.emptyGroup' : 'screen.stage.dialog.lock.oneGroup', { name: group.name })}
                </li>
              ))}
            </>
          )}
          {confirmLines(move).map((line) => (
            <li key={line}>{lineText[line]}</li>
          ))}
        </ul>
        {loadingSizes && (
          <p className="admin-field-hint" role="status">
            {t('screen.stage.dialog.lock.loading')}
          </p>
        )}
        {move === 'lock' && sizes.isError && (
          <div>
            <p className="admin-form-error" role="alert">
              {t('screen.stage.dialog.lock.loadError')}
            </p>
            <button type="button" className="admin-text-button" onClick={() => void sizes.refetch()} disabled={busy}>
              {t('screen.stage.dialog.lock.retry')}
            </button>
          </div>
        )}
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-text-button" onClick={onCancel} disabled={busy}>
            {t('screen.stage.dialog.cancel')}
          </button>
          <button type="button" className="admin-primary-button" onClick={() => onConfirm(move === 'start' && !preview.failed ? preview.seeds : [])} disabled={busy || !confirmReady}>
            {t(move === 'start' ? 'screen.stage.dialog.startConfirm' : 'screen.stage.dialog.lockConfirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
