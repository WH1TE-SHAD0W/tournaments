import './sponsors-panel.css';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ImageOff, ImagePlus, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { currentConsoleTournamentId } from '@/lib/console-scope';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, RpcNetworkError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { EmptyState, PanelHeading } from '../admin/shared';
import { PanelNotice } from '../setup/PanelNotice';
import { SetupConfirmDialog } from '../setup/SetupConfirmDialog';
import { usePanelNotice, type ShownNotice } from '../setup/panel-notice';
import {
  createSponsor,
  deleteSponsor,
  fetchSponsors,
  logoAddress,
  orderSponsors,
  removeLogo,
  sponsorsKey,
  updateSponsor,
  uploadLogo,
} from './sponsors-api';
import {
  FORM_FIELDS,
  LOGO_ACCEPT,
  LOGO_MAX_BYTES,
  MAX_SPONSORS,
  SPONSOR_CATEGORIES,
  SPONSOR_LIMITS,
  bodyOf,
  formOf,
  groupByCategory,
  invalidFields,
  movedOrder,
  type Sponsor,
  type SponsorBody,
  type SponsorCategory,
  type SponsorField,
  type SponsorForm,
} from './sponsors-model';

/** One change of the list. */
type Operation =
  | { kind: 'save'; id: string | null; body: SponsorBody }
  | { kind: 'delete'; sponsor: Sponsor }
  | { kind: 'move'; id: string; name: string; step: -1 | 1; ids: string[] }
  | { kind: 'logo'; sponsor: Sponsor; file: File }
  | { kind: 'logoRemove'; sponsor: Sponsor };
type Sent = Operation & { requestId: string };

/** The sponsor a result is about; a new sponsor has no row yet. */
const rowOf = (op: Operation) => (op.kind === 'save' || op.kind === 'move' ? op.id : op.sponsor.id);

/** The control that was pressed: it gets the focus back after a refusal, because a disabled control loses it. */
function pressedId(op: Operation): string {
  if (op.kind === 'save') return SAVE_ID;
  if (op.kind === 'move') return moveId(op.id, op.step);
  return op.kind === 'delete' ? deleteId(op.sponsor.id) : logoId(op.sponsor.id);
}

/** What makes two presses the same request. A logo has none: every upload is a new request. */
function sameRequest(op: Operation): string | null {
  if (op.kind === 'logo') return null;
  const { kind } = op;
  return JSON.stringify(kind === 'save' ? [kind, op.id, op.body] : kind === 'move' ? [kind, op.ids] : [kind, op.sponsor.id]);
}

/** The open form: a new sponsor (`id` null) or an edit. The panel holds it, so a refreshed list never drops what was typed. */
interface Editor {
  id: string | null;
  form: SponsorForm;
  refused: readonly SponsorField[];
}

const fieldId = (field: SponsorField) => `sponsor-form-${field}`;
const SAVE_ID = 'sponsor-save';
const ADD_ID = 'sponsor-add';
const editId = (id: string) => `sponsor-edit-${id}`;
const logoId = (id: string) => `sponsor-logo-${id}`;
const deleteId = (id: string) => `sponsor-delete-${id}`;
const moveId = (id: string, step: -1 | 1) => `sponsor-${step === -1 ? 'up' : 'down'}-${id}`;

/**
 * The setup screen's panel **Sponzori** (SPN-006), composed from the screen's panels and form parts (ADR 0015). It keeps no
 * tournament version: sponsors are saved on their own routes, so the panel never waits for the other forms.
 */
export function SponsorsPanel() {
  const tournamentId = currentConsoleTournamentId();
  // Sponsors belong to one tournament; outside a chosen tournament's console address there are none to show.
  if (tournamentId === null) return null;
  return <Panel key={tournamentId} tournamentId={tournamentId} />;
}

function Panel({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation('sponsors');
  const queryClient = useQueryClient();
  const key = sponsorsKey(tournamentId);
  const query = useQuery({ queryKey: key, queryFn: () => fetchSponsors(queryClient, tournamentId), staleTime: 0, retry: false });
  const sponsors = query.data ?? [];

  const [editor, setEditor] = useState<Editor | null>(null);
  // The result shows in the row it is about, or at the panel's end when it has no row (ADM-002 item 1 Default).
  const [notice, setNotice] = usePanelNotice();
  const [noticeRow, setNoticeRow] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<{ id: string; text: string } | null>(null);
  const [deleting, setDeleting] = useState<{ sponsor: Sponsor; opener: HTMLElement } | null>(null);

  // Another admin may have deleted the sponsor being edited: then there is no form to show.
  const editing = editor && (editor.id === null || sponsors.some((s) => s.id === editor.id)) ? editor : null;
  const lostEdit = editor !== null && editing === null;
  useEffect(() => {
    if (lostEdit) document.getElementById(ADD_ID)?.focus();
  }, [lostEdit]);
  /** The last write, while its answer is not known: only a repeat of that same write sends its request id again. */
  const [unanswered, setUnanswered] = useState<{ request: string; requestId: string } | null>(null);

  // The element that gets the focus once nothing is being saved: a disabled control cannot take it earlier.
  const nextFocus = useRef<string | null>(null);
  const put = (saved: Sponsor) =>
    queryClient.setQueryData<Sponsor[]>(key, (list = []) =>
      list.some((s) => s.id === saved.id) ? list.map((s) => (s.id === saved.id ? saved : s)) : [...list, saved],
    );

  const mutation = useMutation({
    mutationFn: async (op: Sent): Promise<{ text: string; focus: string }> => {
      switch (op.kind) {
        case 'save': {
          const saved = op.id === null ? await createSponsor(queryClient, tournamentId, op.body, op.requestId) : await updateSponsor(queryClient, tournamentId, op.id, op.body, op.requestId);
          put(saved);
          // The last place taken: there is no add button to go back to.
          const full = op.id === null && sponsors.length + 1 >= MAX_SPONSORS;
          return { text: t(op.id === null ? 'panel.added' : 'panel.saved', { name: saved.name }), focus: op.id === null && !full ? ADD_ID : editId(saved.id) };
        }
        case 'delete':
          await deleteSponsor(queryClient, tournamentId, op.sponsor.id, op.requestId);
          queryClient.setQueryData<Sponsor[]>(key, (list = []) => list.filter((s) => s.id !== op.sponsor.id));
          return { text: t('panel.deleted', { name: op.sponsor.name }), focus: ADD_ID };
        case 'move':
          queryClient.setQueryData<Sponsor[]>(key, await orderSponsors(queryClient, tournamentId, op.ids, op.requestId));
          return { text: t('panel.moved', { name: op.name }), focus: moveId(op.id, op.step) };
        case 'logo':
          put(await uploadLogo(queryClient, tournamentId, op.sponsor.id, op.file, op.requestId));
          return { text: t('panel.logoSaved', { name: op.sponsor.name }), focus: logoId(op.sponsor.id) };
        case 'logoRemove':
          put(await removeLogo(queryClient, tournamentId, op.sponsor.id, op.requestId));
          return { text: t('panel.logoRemoved', { name: op.sponsor.name }), focus: logoId(op.sponsor.id) };
      }
    },
    onSuccess: ({ text, focus }, op) => {
      setUnanswered(null);
      if (op.kind === 'save') setEditor(null);
      setDeleting(null);
      setNotice({ tone: 'status', text });
      nextFocus.current = focus;
    },
    onError: (error, op) => {
      if (!isUnanswered(error)) setUnanswered(null);
      setDeleting(null);
      const field = error instanceof RpcError && error.code === 'VALIDATION_ERROR' ? FORM_FIELDS.find((f) => f === error.field) : undefined;
      if (op.kind === 'save' && field) {
        refuse([field]);
        return;
      }
      const text = op.kind === 'logoRemove' && error instanceof RpcError && error.code === 'NOT_FOUND' ? t('panel.refused.logoGone') : failureText(error);
      // The edited sponsor is gone: its form goes with it.
      const gone = error instanceof RpcError && error.code === 'NOT_FOUND';
      if (op.kind === 'save' && gone) setEditor(null);
      if (op.kind === 'logo' && !(error instanceof RpcError && error.code === 'NOT_FOUND')) {
        setLogoError({ id: op.sponsor.id, text });
        nextFocus.current = logoId(op.sponsor.id);
      } else {
        setNotice({ tone: 'error', text });
        nextFocus.current = gone && op.kind !== 'logoRemove' ? ADD_ID : pressedId(op);
      }
    },
    // The answer may have been lost after a save, or another admin may have changed the list: read it again.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
  const busy = mutation.isPending;
  const running = busy ? mutation.variables : null;

  // Every step that moves the focus also changes the state, so this runs after the render that shows its element.
  useEffect(() => {
    if (busy || nextFocus.current === null) return;
    document.getElementById(nextFocus.current)?.focus();
    nextFocus.current = null;
  });

  function failureText(error: unknown): string {
    // These two are answers, not lost ones: too many requests, and a server without file storage.
    const answered = error instanceof RpcError && (error.status === 429 || error.code === 'SPONSOR_LOGO_UNAVAILABLE');
    if (!answered && (isUnanswered(error) || error instanceof RpcNetworkError)) return t('panel.refused.noAnswer');
    if (!(error instanceof RpcError)) return translateErrorCode('INTERNAL_ERROR');
    if (error.code === 'NOT_FOUND') return t('panel.refused.gone');
    if (error.code === 'CONFLICT') return t('panel.refused.conflict');
    return translateErrorCode(error.code);
  }

  function send(op: Operation) {
    if (busy) return;
    setNotice(null);
    setNoticeRow(rowOf(op));
    setLogoError(null);
    if (lostEdit) setEditor(null);
    const request = sameRequest(op);
    const requestId = request !== null && unanswered?.request === request ? unanswered.requestId : randomRequestId();
    setUnanswered(request === null ? null : { request, requestId });
    mutation.mutate({ ...op, requestId });
  }

  function refuse(fields: SponsorField[]) {
    setEditor((current) => current && { ...current, refused: fields });
    nextFocus.current = fieldId(fields[0]!);
  }

  function open(sponsor: Sponsor | null) {
    setNotice(null);
    setLogoError(null);
    setEditor({ id: sponsor?.id ?? null, form: formOf(sponsor), refused: [] });
    nextFocus.current = fieldId('name');
  }

  function close() {
    const id = editor?.id;
    setEditor(null);
    setNotice(null);
    nextFocus.current = id ? editId(id) : ADD_ID;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy) return;
    const body = bodyOf(editing.form);
    const refused = invalidFields(body);
    if (refused.length > 0) refuse(refused);
    else send({ kind: 'save', id: editing.id, body });
  }

  function chooseLogo(sponsor: Sponsor, file: File | undefined) {
    if (!file) return;
    if (file.size > LOGO_MAX_BYTES) {
      setNotice(null);
      setLogoError({ id: sponsor.id, text: translateErrorCode('SPONSOR_LOGO_INVALID') });
      return;
    }
    send({ kind: 'logo', sponsor, file });
  }

  const inRow = noticeRow !== null && sponsors.some((s) => s.id === noticeRow);
  const lost: ShownNotice = lostEdit ? { id: 0, tone: 'error', text: t('panel.refused.gone') } : null;
  const clearNotice = () => setNotice(null);
  const form = editing && (
    <SponsorFormView
      editor={editing}
      busy={busy}
      saving={running?.kind === 'save'}
      onChange={(field, value) =>
        setEditor({ ...editing, form: { ...editing.form, [field]: value }, refused: editing.refused.filter((f) => f !== field) })
      }
      onSubmit={submit}
      onCancel={close}
    />
  );

  const row = (sponsor: Sponsor, index: number, group: Sponsor[]) => (
    <li key={sponsor.id} className="admin-division-format-row">
      <div className="admin-sponsor-head">
        <SponsorLogo address={logoAddress(tournamentId, sponsor)} alt={t('panel.logoAlt', { name: sponsor.name })} />
        <div className="admin-sponsor-text">
          <strong>{sponsor.name}</strong>
          {sponsor.cateringItem && <span>{sponsor.cateringItem}</span>}
          {sponsor.publicText && <span>{sponsor.publicText}</span>}
        </div>
      </div>
      {editing?.id === sponsor.id ? (
        form
      ) : (
        <>
          <div className="admin-pin-tools">
            <button
              id={editId(sponsor.id)}
              type="button"
              className="admin-secondary-button"
              aria-label={t('panel.editLabel', { name: sponsor.name })}
              disabled={busy || editing !== null}
              onClick={() => open(sponsor)}
            >
              <Pencil aria-hidden="true" />
              {t('panel.edit')}
            </button>
            {group.length > 1 &&
              ([-1, 1] as const).map((step) => {
                // The button stays focusable at the end of its category and while the move is saved, so the keyboard keeps its place.
                const off = busy || editing !== null || !group[index + step];
                return (
                  <button
                    key={step}
                    id={moveId(sponsor.id, step)}
                    type="button"
                    className="admin-secondary-button"
                    aria-label={t(step === -1 ? 'panel.upLabel' : 'panel.downLabel', { name: sponsor.name })}
                    aria-disabled={off || undefined}
                    onClick={() => {
                      const ids = off ? null : movedOrder(sponsors, sponsor.id, step);
                      if (ids) send({ kind: 'move', id: sponsor.id, name: sponsor.name, step, ids });
                    }}
                  >
                    {step === -1 ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
                    {t(step === -1 ? 'panel.up' : 'panel.down')}
                  </button>
                );
              })}
            <LogoPicker
              sponsor={sponsor}
              disabled={busy || editing !== null}
              uploading={running?.kind === 'logo' && running.sponsor.id === sponsor.id}
              errorId={logoError?.id === sponsor.id ? `sponsor-logo-error-${sponsor.id}` : undefined}
              onChoose={(file) => chooseLogo(sponsor, file)}
            />
            {sponsor.logo && (
              <button
                type="button"
                className="admin-secondary-button"
                aria-label={t('panel.logoRemoveLabel', { name: sponsor.name })}
                disabled={busy || editing !== null}
                onClick={() => send({ kind: 'logoRemove', sponsor })}
              >
                <ImageOff aria-hidden="true" />
                {t('panel.logoRemove')}
              </button>
            )}
            <button
              id={deleteId(sponsor.id)}
              type="button"
              className="admin-danger-button"
              aria-label={t('panel.deleteLabel', { name: sponsor.name })}
              disabled={busy || editing !== null}
              onClick={(event) => {
                setNotice(null);
                setLogoError(null);
                setDeleting({ sponsor, opener: event.currentTarget });
              }}
            >
              <Trash2 aria-hidden="true" />
              {t('panel.delete')}
            </button>
          </div>
          {logoError?.id === sponsor.id && (
            <p id={`sponsor-logo-error-${sponsor.id}`} className="admin-field-error" role="alert">
              {logoError.text}
            </p>
          )}
        </>
      )}
      <PanelNotice notice={noticeRow === sponsor.id ? notice : null} onDone={clearNotice} />
    </li>
  );

  const list = (): ReactNode => {
    if (query.isPending) {
      return (
        <p className="admin-loading" role="status" aria-busy="true">
          {t('panel.loading')}
        </p>
      );
    }
    if (query.data === undefined) {
      return (
        <div className="admin-load-error">
          <EmptyState title={t('panel.loadError.title')} detail={t('panel.loadError.detail')} />
          <button className="admin-secondary-button" type="button" onClick={() => void query.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('panel.refresh')}
          </button>
        </div>
      );
    }
    const full = sponsors.length >= MAX_SPONSORS;
    return (
      <>
        {query.isError && (
          <div className="admin-notice admin-notice-stale" role="alert">
            <span>{t('panel.refreshFailed')}</span>
            <button className="admin-secondary-button" type="button" onClick={() => void query.refetch()}>
              <RefreshCw aria-hidden="true" />
              {t('panel.refresh')}
            </button>
          </div>
        )}
        {sponsors.length === 0 && <p className="admin-field-hint">{t('panel.empty')}</p>}
        {groupByCategory(sponsors).map((group) => (
          <section key={group.category} className="admin-sponsor-group" aria-labelledby={`sponsor-group-${group.category}`}>
            <h3 id={`sponsor-group-${group.category}`}>{t(`category.${group.category}`)}</h3>
            <ul className="admin-division-format-list">{group.sponsors.map((s, i) => row(s, i, group.sponsors))}</ul>
          </section>
        ))}
        {editing?.id === null ? (
          <div className="admin-division-format-row">{form}</div>
        ) : full ? (
          <p className="admin-field-hint">{t('panel.full', { max: MAX_SPONSORS })}</p>
        ) : (
          <button id={ADD_ID} type="button" className="admin-secondary-button" disabled={busy || editing !== null} onClick={() => open(null)}>
            <Plus aria-hidden="true" />
            {t('panel.add')}
          </button>
        )}
      </>
    );
  };

  return (
    <section className="admin-panel admin-sponsors" aria-label={t('panel.title')}>
      <PanelHeading eyebrow={t('panel.eyebrow')} title={t('panel.title')} />
      <p className="admin-field-hint">{t('panel.hint')}</p>
      <p className="admin-field-hint">{t('panel.logoHint')}</p>
      {list()}
      <PanelNotice notice={inRow ? null : (notice ?? lost)} onDone={clearNotice} />
      {deleting && (
        <SetupConfirmDialog
          idPrefix="sponsor-delete"
          title={t('panel.deleteDialog.title')}
          text={t('panel.deleteDialog.text', { name: deleting.sponsor.name })}
          confirmLabel={t('panel.deleteDialog.confirm')}
          busyLabel={t('panel.deleteDialog.busy')}
          cancelLabel={t('panel.deleteDialog.cancel')}
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => send({ kind: 'delete', sponsor: deleting.sponsor })}
          returnTo={deleting.opener}
        />
      )}
    </section>
  );
}

/** The logo on a white plate (a dark logo must show on the dark theme); one that does not load leaves the icon. */
function SponsorLogo({ address, alt }: { address: string | null; alt: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (address === null || broken === address) {
    return (
      <span className="admin-sponsor-logo admin-sponsor-logo-none">
        <ImageOff aria-hidden="true" />
      </span>
    );
  }
  return <img className="admin-sponsor-logo" src={address} alt={alt} onError={() => setBroken(address)} />;
}

/** The file picker of the players import. The same file can be chosen again after a refusal. */
function LogoPicker({
  sponsor,
  disabled,
  uploading,
  errorId,
  onChoose,
}: {
  sponsor: Sponsor;
  disabled: boolean;
  uploading: boolean;
  errorId: string | undefined;
  onChoose: (file: File | undefined) => void;
}) {
  const { t } = useTranslation('sponsors');
  const visible = uploading ? t('panel.logoUploading') : t(sponsor.logo ? 'panel.logoReplace' : 'panel.logoAdd');
  return (
    <div className="admin-sponsor-file">
      <label className="admin-secondary-button" data-off={disabled || undefined}>
        <ImagePlus aria-hidden="true" />
        {visible}
        <input
          id={logoId(sponsor.id)}
          type="file"
          accept={LOGO_ACCEPT}
          aria-label={t(sponsor.logo ? 'panel.logoReplaceLabel' : 'panel.logoAddLabel', { name: sponsor.name })}
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
          disabled={disabled}
          onChange={(event) => {
            onChoose(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </label>
    </div>
  );
}

function SponsorFormView({
  editor,
  busy,
  saving,
  onChange,
  onSubmit,
  onCancel,
}: {
  editor: Editor;
  busy: boolean;
  saving: boolean;
  onChange: (field: SponsorField, value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('sponsors');
  const { form, refused } = editor;

  const field = (name: SponsorField, options: { wide?: boolean; hint?: string; url?: boolean; required?: boolean } = {}) => {
    const wrong = refused.includes(name);
    const described = [wrong ? `${fieldId(name)}-error` : null, options.hint ? `${fieldId(name)}-hint` : null].filter(Boolean).join(' ');
    const common = {
      id: fieldId(name),
      value: form[name],
      disabled: busy,
      'aria-invalid': wrong || undefined,
      'aria-describedby': described || undefined,
    };
    return (
      <div className={options.wide ? 'admin-field admin-field-wide' : 'admin-field'}>
        <label htmlFor={fieldId(name)}>{t(`panel.form.${name}`)}</label>
        {name === 'category' ? (
          <select {...common} onChange={(event) => onChange(name, event.target.value as SponsorCategory)}>
            {SPONSOR_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {t(`category.${category}`)}
              </option>
            ))}
          </select>
        ) : (
          <input
            {...common}
            autoComplete="off"
            aria-required={options.required || undefined}
            {...(options.url ? { inputMode: 'url' as const, autoCapitalize: 'none', spellCheck: false, placeholder: 'https://' } : {})}
            onChange={(event) => onChange(name, event.target.value)}
          />
        )}
        {options.hint && (
          <span id={`${fieldId(name)}-hint`} className="admin-field-hint">
            {options.hint}
          </span>
        )}
        {wrong && (
          <p id={`${fieldId(name)}-error`} className="admin-field-error" role="alert">
            {name === 'category' ? t('panel.invalid.category') : t(`panel.invalid.${name}`, { max: SPONSOR_LIMITS[name] })}
          </p>
        )}
      </div>
    );
  };

  return (
    <form className="admin-setup-form" onSubmit={onSubmit} noValidate aria-label={t(editor.id === null ? 'panel.form.addTitle' : 'panel.form.editTitle')}>
      <div className="admin-form-grid">
        {field('name', { required: true })}
        {field('category')}
        {form.category === 'catering' && field('cateringItem', { required: true, hint: t('panel.form.cateringItemHint') })}
        {form.category === 'catering' && field('thankYouText')}
        {field('publicText', { wide: true })}
        {field('websiteUrl', { wide: true, url: true })}
      </div>
      <div className="admin-pin-tools">
        <button id={SAVE_ID} className="admin-primary-button" type="submit" disabled={busy}>
          {saving ? t('panel.form.saving') : t('panel.form.save')}
          <Check aria-hidden="true" />
        </button>
        <button className="admin-secondary-button" type="button" disabled={busy} onClick={onCancel}>
          {t('panel.form.cancel')}
        </button>
      </div>
    </form>
  );
}
