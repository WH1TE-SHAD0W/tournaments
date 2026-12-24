import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, TriangleAlert, X } from 'lucide-react';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';
import {
  fetchEditableMatch,
  matchEditorKey,
  previewMatchEdit,
  saveMatchEdit,
  type EditBody,
  type EditStatus,
  type EditableMatch,
  type KnockOnPreview,
} from './match-editor-api';
import '../admin/admin-dialog.css';
import './match-editor.css';
import { PlayerName } from '@/components/PlayerName';
import { playerNameText } from '@/lib/player-name';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';
/** A point count the form takes; the server checks the set rules (RUL-001) and its own limit. */
const POINTS_MAX = 99;
const STATUSES: EditStatus[] = ['completed', 'walkover', 'retired'];

type Row = { a: string; b: string };

/**
 * ADM-006 (#427): the admin sets any match's result: its status (completed, walkover, retired), its set scores and, where
 * the sets do not decide it, the winner. A change that alters who advances is refused with KNOCK_ON_CONFIRM_REQUIRED; the
 * dialog then reads its knock-on effect (`edit/preview`, ADM-006 item 2, SCO-012 item 3) and shows it: who advances and
 * who no longer does, a group's new order, a moved seed order and the later bracket matches it changes (those that
 * started or finished are played again). The button then sends the same body with `confirm`. Changing any value drops
 * the shown effect.
 *
 * No v0 design covers the editor (#64 closed without an export): it is composed from the admin dialog (`admin-dialog*`,
 * as PlayoffsConfirmDialog), the players screen's form fields (`admin-field`) and the referee sheet's knock-on notice
 * (ADR 0015).
 */
export function MatchEditorDialog({ matchId, onClose, onSaved }: { matchId: string; onClose: () => void; onSaved: (text: string) => void }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: matchEditorKey(matchId), queryFn: () => fetchEditableMatch(queryClient, matchId) });
  const dialog = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialog.current) return;
      const items = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} className="admin-dialog match-editor" role="dialog" aria-modal="true" aria-labelledby="match-editor-title" tabIndex={-1}>
        <header className="admin-dialog-heading">
          <Pencil aria-hidden="true" />
          <h2 id="match-editor-title">{t('matchEditor.title')}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('matchEditor.close')} disabled={busy} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        {query.isPending && <p role="status">{t('matchEditor.loading')}</p>}
        {query.isError && (
          <>
            <p className="admin-form-error" role="alert">{t('matchEditor.loadFailed')}</p>
            <div className="admin-dialog-actions">
              <button type="button" className="admin-secondary-button" onClick={() => void query.refetch()}>{t('matchEditor.retry')}</button>
            </div>
          </>
        )}
        {query.isSuccess && (
          <EditorForm
            key={query.data.version}
            match={query.data}
            busy={busy}
            setBusy={setBusy}
            onClose={onClose}
            onSaved={(text) => {
              void queryClient.invalidateQueries({ queryKey: adminKey() });
              onSaved(text);
            }}
            onStale={() => void queryClient.invalidateQueries({ queryKey: matchEditorKey(matchId) })}
          />
        )}
      </section>
    </div>
  );
}

function EditorForm({
  match,
  busy,
  setBusy,
  onClose,
  onSaved,
  onStale,
}: {
  match: EditableMatch;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onClose: () => void;
  onSaved: (text: string) => void;
  onStale: () => void;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const initialStatus: EditStatus = STATUSES.includes(match.status as EditStatus) ? (match.status as EditStatus) : 'completed';
  const [status, setStatus] = useState<EditStatus>(initialStatus);
  const [winner, setWinner] = useState<'A' | 'B' | ''>(match.winner ?? '');
  const [rows, setRows] = useState<Row[]>(match.sets.length > 0 ? match.sets.map((s) => ({ a: String(s.pointsA), b: String(s.pointsB) })) : [{ a: '', b: '' }]);
  const [error, setError] = useState('');
  const [knock, setKnock] = useState<KnockOnPreview | null>(null);
  const [retry, setRetry] = useState(false);
  const first = useRef<HTMLSelectElement>(null);

  useEffect(() => first.current?.focus(), []);

  const nameA = match.playerA?.name ?? t('matchEditor.noPlayer');
  const nameB = match.playerB?.name ?? t('matchEditor.noPlayer');
  const changed = () => {
    setKnock(null);
    setError('');
    setRetry(false);
  };
  const setRow = (index: number, side: 'a' | 'b', value: string) => {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [side]: value } : row)));
    changed();
  };

  const body = (): EditBody | null => {
    const sets = status === 'walkover' ? [] : rows.filter((row) => row.a.trim() !== '' || row.b.trim() !== '').map((row) => ({ pointsA: Number(row.a), pointsB: Number(row.b) }));
    const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= POINTS_MAX;
    if (status !== 'walkover' && rows.some((row) => (row.a.trim() === '') !== (row.b.trim() === ''))) return null;
    if (sets.some((s) => !valid(s.pointsA) || !valid(s.pointsB))) return null;
    if (sets.length > match.bestOf) return null;
    if (status === 'completed' && sets.length === 0) return null;
    if (status !== 'completed' && winner === '') return null;
    return { version: match.version, status, sets, ...(status !== 'completed' && winner !== '' ? { winner } : {}) };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const input = body();
    if (!input) {
      setError(t(status !== 'completed' && winner === '' ? 'matchEditor.winnerRequired' : 'matchEditor.invalidSets'));
      return;
    }
    const confirm = knock !== null;
    setBusy(true);
    setError('');
    try {
      await saveMatchEdit(queryClient, match.id, confirm ? { ...input, confirm: true } : input);
      onSaved(t('matchEditor.saved'));
      return;
    } catch (err) {
      if (err instanceof RpcNetworkError) {
        setRetry(true);
        setError(t('matchEditor.noAnswer'));
        return;
      }
      const code = err instanceof RpcError ? err.code : '';
      setRetry(false);
      if (code === 'KNOCK_ON_CONFIRM_REQUIRED') {
        try {
          setKnock(await previewMatchEdit(queryClient, match.id, input));
        } catch {
          setError(t('matchEditor.previewFailed'));
        }
        return;
      }
      if (code === 'STALE_VERSION') {
        setError(t('matchEditor.stale'));
        onStale();
        return;
      }
      setError(
        t(
          code === 'CORRECTION_WINNER_BLOCKED'
            ? 'matchEditor.blocked'
            : code === 'VALIDATION_ERROR'
              ? 'matchEditor.invalidSets'
              : code === 'INVALID_STATE' || code === 'NOT_FOUND'
                ? 'matchEditor.notPossible'
                : 'matchEditor.failed',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="admin-dialog-text match-editor-form" onSubmit={(event) => void submit(event)} noValidate>
      <p>
        <strong>{match.playerA ? <PlayerName player={match.playerA} /> : nameA}</strong> {t('matchEditor.versus')} <strong>{match.playerB ? <PlayerName player={match.playerB} /> : nameB}</strong>
      </p>
      <label className="admin-field">
        <span>{t('matchEditor.status')}</span>
        <select ref={first} value={status} disabled={busy} onChange={(event) => { setStatus(event.target.value as EditStatus); changed(); }}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{t(`matchEditor.statusOption.${s}`)}</option>
          ))}
        </select>
      </label>
      {status !== 'completed' && (
        <label className="admin-field">
          <span>{t('matchEditor.winner')}</span>
          <select value={winner} disabled={busy} onChange={(event) => { setWinner(event.target.value as 'A' | 'B' | ''); changed(); }}>
            <option value="">{t('matchEditor.chooseWinner')}</option>
            <option value="A">{match.playerA ? playerNameText(match.playerA) : nameA}</option>
            <option value="B">{match.playerB ? playerNameText(match.playerB) : nameB}</option>
          </select>
        </label>
      )}
      {status === 'walkover' ? (
        <p>{t('matchEditor.walkoverHint')}</p>
      ) : (
        <fieldset className="match-editor-sets">
          <legend>{t('matchEditor.sets')}</legend>
          {rows.map((row, index) => (
            <div className="match-editor-set" key={index}>
              <span>{t('matchEditor.setLabel', { n: index + 1 })}</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={POINTS_MAX}
                aria-label={t('matchEditor.pointsOf', { n: index + 1, name: nameA })}
                value={row.a}
                disabled={busy}
                onChange={(event) => setRow(index, 'a', event.target.value)}
              />
              <i aria-hidden="true">{t('matchEditor.setSeparator')}</i>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={POINTS_MAX}
                aria-label={t('matchEditor.pointsOf', { n: index + 1, name: nameB })}
                value={row.b}
                disabled={busy}
                onChange={(event) => setRow(index, 'b', event.target.value)}
              />
            </div>
          ))}
          <div className="match-editor-set-actions">
            <button
              type="button"
              className="admin-secondary-button"
              disabled={busy || rows.length >= match.bestOf}
              onClick={() => { setRows((current) => [...current, { a: '', b: '' }]); changed(); }}
            >
              <Plus aria-hidden="true" />
              {t('matchEditor.addSet')}
            </button>
            <button
              type="button"
              className="admin-secondary-button"
              disabled={busy || rows.length <= 1}
              onClick={() => { setRows((current) => current.slice(0, -1)); changed(); }}
            >
              {t('matchEditor.removeSet')}
            </button>
          </div>
        </fieldset>
      )}
      {knock && <KnockOnNotice knock={knock} />}
      {error && <p className="admin-form-error" role="alert">{error}</p>}
      <div className="admin-dialog-actions">
        <button type="button" className="admin-secondary-button" disabled={busy} onClick={onClose}>
          {t('matchEditor.cancel')}
        </button>
        <button type="submit" className="admin-small-primary" disabled={busy} aria-busy={busy}>
          {busy ? t('matchEditor.saving') : retry ? t('matchEditor.retry') : knock ? t('matchEditor.confirm') : t('matchEditor.save')}
        </button>
      </div>
    </form>
  );
}

/** What the edit would change (ADM-006 item 2, SCO-012 item 3, BRK-005 item 3). */
function KnockOnNotice({ knock }: { knock: KnockOnPreview }) {
  const { t } = useTranslation('admin');
  const { added, removed, seedsChanged, tieChanged } = knock.qualifiers;
  const slotLines = (list: KnockOnPreview['bracket']['notStarted'], key: 'slotChange' | 'slotReplay') =>
    list.flatMap((m) =>
      m.changes.map((c) => (
        <li key={`${key}-${m.matchId}-${c.slot}`}>
          {t(`matchEditor.${key}`, { round: m.round, before: c.before ? playerNameText(c.before) : '—', after: c.after ? playerNameText(c.after) : '—' })}
        </li>
      )),
    );
  const nothingListed = added.length === 0 && removed.length === 0 && !seedsChanged && knock.standings.length === 0 && knock.bracket.notStarted.length === 0 && knock.bracket.started.length === 0;
  return (
    <div className="match-editor-knock-on" role="status">
      <p>
        <TriangleAlert aria-hidden="true" />
        <span><strong>{t('matchEditor.knockOnTitle')}</strong> {t('matchEditor.knockOnHint')}</span>
      </p>
      <ul>
        {added.map((p) => <li key={`in-${p.playerId}`}>{t('matchEditor.advances', { name: playerNameText(p) })}</li>)}
        {removed.map((p) => <li key={`out-${p.playerId}`}>{t('matchEditor.drops', { name: playerNameText(p) })}</li>)}
        {knock.standings.map((g) => (
          <li key={`g-${g.groupId}`}>{t('matchEditor.groupOrder', { group: g.groupName, order: g.after.map((p, i) => `${i + 1}. ${playerNameText(p)}`).join(', ') })}</li>
        ))}
        {seedsChanged && <li>{t('matchEditor.seeds')}</li>}
        {slotLines(knock.bracket.notStarted, 'slotChange')}
        {slotLines(knock.bracket.started, 'slotReplay')}
        {nothingListed && <li>{t(tieChanged ? 'matchEditor.tie' : 'matchEditor.placing')}</li>}
      </ul>
    </div>
  );
}
