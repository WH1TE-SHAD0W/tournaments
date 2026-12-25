import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { nicknameProblem } from '@tournaments/rules';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { createPlayer, playersListPrefix, updatePlayer, type AdminPlayer, type NewPlayerInput, type PersonalLink, type PlayerEditInput, type PlayerSex, type PlayerStatus } from './players-api';

/** One save: an add or an edit, as the routes take it. */
type Plan = { kind: 'add'; body: NewPlayerInput } | { kind: 'edit'; id: string; body: PlayerEditInput };

export type PlayerFormMode = { kind: 'add' } | { kind: 'edit'; player: AdminPlayer };

/** What a save did, for the list's notice. */
export type SaveResult = { kind: 'added'; player: AdminPlayer; isDuplicate: boolean; status: PlayerStatus; link: PersonalLink } | { kind: 'edited' };

type FieldName = 'name' | 'showName' | 'nickname' | 'age' | 'sex' | 'phone' | 'email' | 'parentConsent';

interface Values {
  name: string;
  /** REG-008 item 1: ticked means the real name is public and there is no nickname (item 14). */
  showName: boolean;
  nickname: string;
  age: string;
  sex: '' | PlayerSex;
  phone: string;
  email: string;
  parentConsent: boolean;
}

/** Limits of the routes (REG-002 AC1, REG-007 AC1); the server checks them again. */
const NAME_MAX = 80;
const AGE_MIN = 4;
const AGE_MAX = 100;
const PARENT_AGE = 16;
const PHONE_PATTERN = /^[0-9 +()-]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELD_ORDER: readonly FieldName[] = ['name', 'nickname', 'age', 'sex', 'phone', 'email', 'parentConsent'];

function initialValues(mode: PlayerFormMode): Values {
  if (mode.kind === 'add') return { name: '', showName: true, nickname: '', age: '', sex: '', phone: '', email: '', parentConsent: false };
  const { player } = mode;
  return {
    name: player.name,
    showName: player.showName !== false,
    nickname: player.nickname ?? '',
    age: player.age === null ? '' : String(player.age),
    sex: player.sex ?? '',
    phone: player.phone ?? '',
    email: player.email ?? '',
    parentConsent: false,
  };
}

/** The age as a number, or `null` when the text is not a whole number. */
function parseAge(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  return Number(trimmed);
}

/**
 * The add and edit form (REG-007 AC1), an inline panel of the players list composed from the prototype's panel,
 * field and button parts. It offers the fields of this issue: name, the public name or nickname (REG-008), age, sex, phone and email, and the parent or
 * guardian confirmation on add. Status and division belong to their own issues. A save sends one request with an
 * id from the RPC client; a retry after a lost answer repeats the same body, so the server saves it once.
 */
export function PlayerForm({
  mode,
  onClose,
  onSaved,
}: {
  mode: PlayerFormMode;
  onClose: () => void;
  onSaved: (result: SaveResult) => void;
}) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const initial = initialValues(mode);
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [askDiscard, setAskDiscard] = useState(false);
  // A new object per request, so the same field can be named again after the focus has moved away.
  const [focusField, setFocusField] = useState<{ field: FieldName } | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  /** The body of an add whose answer never came: a changed add asks first, since the player may already be saved. */
  const unansweredAdd = useRef<NewPlayerInput | null>(null);
  const [addConflict, setAddConflict] = useState<Plan | null>(null);
  const conflictBack = useRef<HTMLButtonElement>(null);
  /** Fields of an edit whose answer never came: the next save sends them again, even if they are back to the start. */
  const triedFields = useRef<Set<FieldName>>(new Set());

  const isEdit = mode.kind === 'edit';
  const age = parseAge(values.age);
  const isMinor = age !== null && age < PARENT_AGE;
  // A nickname typed before the box was ticked again is not part of the choice (REG-008 item 14).
  const choiceChanged = values.showName !== initial.showName || (!values.showName && values.nickname.trim() !== initial.nickname);
  const withoutChoice = (all: typeof values) => JSON.stringify({ ...all, showName: true, nickname: '' });
  const dirty = choiceChanged || withoutChoice(values) !== withoutChoice(initial);

  // REG-007 AC1: the form opens with the focus in it.
  useEffect(() => {
    nameInput.current?.focus();
  }, []);
  useEffect(() => {
    if (askDiscard) keepEditing.current?.focus();
  }, [askDiscard]);
  useEffect(() => {
    if (addConflict) conflictBack.current?.focus();
  }, [addConflict]);
  // A field named by a refusal gets the focus, so the admin sees what to correct.
  useEffect(() => {
    if (focusField) document.getElementById(`player-form-${focusField.field}`)?.focus();
  }, [focusField]);

  const save = useMutation({
    gcTime: 0, // the answer of an add holds the player's link: not kept after the form has closed (REG-007 item 8)
    mutationFn: async (plan: Plan): Promise<SaveResult> => {
      if (plan.kind === 'add') {
        const { player, isDuplicate, link } = await adminRequest(queryClient, () => createPlayer(plan.body));
        return { kind: 'added', player, isDuplicate, status: player.status, link };
      }
      await adminRequest(queryClient, () => updatePlayer(plan.id, plan.body));
      return { kind: 'edited' };
    },
    onSuccess: (result) => {
      unansweredAdd.current = null;
      triedFields.current = new Set();
      onSaved(result);
    },
    onError: (error) => {
      if (isNoAnswer(error)) {
        // No answer: the list may already show the save, so it is read again. The tried fields stay for the retry.
        void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
      } else {
        // The server answered and refused: no player was saved, so a changed add needs no question.
        unansweredAdd.current = null;
      }
      setFormError(serverText(error));
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  // Nothing can be closed or changed while the save is on its way.
  const busy = save.isPending;

  const fieldMessages: Record<FieldName, string> = {
    name: t('form.errors.name'),
    showName: t('form.checkFields'),
    // The length is checked before the send, so the server's refusal is about a word it does not allow (REG-008 item 2).
    nickname: t('form.errors.nicknameNotAllowed'),
    age: t('form.errors.age'),
    sex: t('form.errors.sex'),
    phone: t('form.errors.phone'),
    email: t('form.errors.email'),
    parentConsent: t('form.errors.parentConsent'),
  };

  /** Text for a refusal: the field's own text and focus when the server names the field, else the code's text. */
  function serverText(error: unknown): string {
    if (isNoAnswer(error)) return t('states.error.network');
    if (error instanceof RpcError) {
      const field = error.field as FieldName | undefined;
      if (error.code === 'VALIDATION_ERROR' && field && field in fieldMessages) {
        setErrors((current) => ({ ...current, [field]: fieldMessages[field] }));
        setFocusField({ field });
        return t('form.checkFields');
      }
      if (error.code === 'NICKNAME_TAKEN') {
        setErrors((current) => ({ ...current, nickname: t('form.errors.nicknameTaken') }));
        setFocusField({ field: 'nickname' });
        return t('form.checkFields');
      }
      return translateErrorCode(error.code);
    }
    return t('form.errors.general');
  }

  /** Client checks that mirror the routes; the server checks again. Phone and email are checked only when they changed. */
  function check(): Partial<Record<FieldName, string>> {
    const found: Partial<Record<FieldName, string>> = {};
    const name = values.name.trim();
    if (name === '' || name.length > NAME_MAX) found.name = fieldMessages.name;
    // REG-008 items 2 and 12: the server's own checks; only whether the nickname is free is left to it.
    if (!values.showName && (!isEdit || choiceChanged)) {
      const problem = nicknameProblem(values.nickname);
      if (problem) found.nickname = t(problem === 'offensive' ? 'form.errors.nicknameNotAllowed' : 'form.errors.nickname');
    }
    if (isEdit) {
      // The routes cannot clear an age or a sex: a value that was given stays.
      if (initial.age !== '' && values.age.trim() === '') found.age = t('form.errors.cannotClearAge');
      else if (values.age.trim() !== '' && (age === null || age < AGE_MIN || age > AGE_MAX)) found.age = fieldMessages.age;
      if (initial.sex !== '' && values.sex === '') found.sex = t('form.errors.cannotClearSex');
    } else {
      if (age === null || age < AGE_MIN || age > AGE_MAX) found.age = fieldMessages.age;
      if (values.sex === '') found.sex = fieldMessages.sex;
    }
    const phone = values.phone.trim();
    if ((!isEdit || phone !== initial.phone.trim()) && phone !== '' && (phone.length < 6 || phone.length > 20 || !PHONE_PATTERN.test(phone))) {
      found.phone = fieldMessages.phone;
    }
    const email = values.email.trim();
    if ((!isEdit || email !== initial.email.trim()) && email !== '' && (email.length > 254 || !EMAIL_PATTERN.test(email))) {
      found.email = fieldMessages.email;
    }
    if (!isEdit && isMinor && !values.parentConsent) found.parentConsent = fieldMessages.parentConsent;
    return found;
  }

  function buildPlan(): Plan | null {
    const phone = values.phone.trim() === '' ? null : values.phone.trim();
    const email = values.email.trim() === '' ? null : values.email.trim();
    if (mode.kind === 'add') {
      return {
        kind: 'add',
        body: {
          name: values.name.trim(),
          ...(values.showName ? {} : { showName: false, nickname: values.nickname.trim() }),
          age: age as number,
          sex: values.sex as PlayerSex,
          phone,
          email,
          ...(isMinor ? { parentConsent: values.parentConsent } : {}),
        },
      };
    }
    // Edit: the fields the admin changed, plus every field of an earlier unanswered save (even if it is back to
    // the start), so the retry is the same request and the server saves it once.
    const tried = triedFields.current;
    const changed = (field: FieldName, differs: boolean) => differs || tried.has(field);
    const body: PlayerEditInput = {};
    if (changed('name', values.name.trim() !== initial.name.trim())) body.name = values.name.trim();
    if (changed('showName', choiceChanged)) {
      body.showName = values.showName;
      if (!values.showName) body.nickname = values.nickname.trim();
    }
    if (changed('age', values.age.trim() !== initial.age.trim()) && age !== null) body.age = age;
    if (changed('sex', values.sex !== initial.sex) && values.sex !== '') body.sex = values.sex;
    if (changed('phone', values.phone.trim() !== initial.phone.trim())) body.phone = phone;
    if (changed('email', values.email.trim() !== initial.email.trim())) body.email = email;
    if (Object.keys(body).length === 0) return null;
    return { kind: 'edit', id: mode.player.id, body };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A double tap is one save: the second submit is ignored while the first is on its way.
    if (inFlight.current || busy) return;
    setFormError(null);
    const found = check();
    setErrors(found);
    const firstField = FIELD_ORDER.find((field) => found[field]);
    if (firstField) {
      setFormError(t('form.checkFields'));
      setFocusField({ field: firstField });
      return;
    }
    const plan = buildPlan();
    if (plan === null) {
      onClose();
      return;
    }
    setAskDiscard(false);
    // An add whose answer never came may already have saved this player: a changed add asks first.
    if (plan.kind === 'add' && unansweredAdd.current !== null && JSON.stringify(unansweredAdd.current) !== JSON.stringify(plan.body)) {
      setAddConflict(plan);
      return;
    }
    send(plan);
  }

  function send(plan: Plan) {
    setAddConflict(null);
    if (plan.kind === 'edit') {
      triedFields.current = new Set(Object.keys(plan.body) as FieldName[]);
    } else {
      unansweredAdd.current = plan.body;
    }
    inFlight.current = true;
    save.mutate(plan);
  }

  function requestClose() {
    if (busy) return;
    if (dirty) {
      setAskDiscard(true);
      return;
    }
    onClose();
  }

  /** Any change to a field: the form keeps the new values, and an open question about an earlier add is closed. */
  function change(patch: Partial<Values>) {
    setValues((current) => ({ ...current, ...patch }));
    setAddConflict(null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      // While the question is open, Escape goes back to the form, not to the close check.
      if (addConflict) {
        setAddConflict(null);
        return;
      }
      requestClose();
    }
  }

  const heading = isEdit ? t('form.edit.title') : t('form.add.title');
  const eyebrow = isEdit ? t('form.edit.eyebrow') : t('form.add.eyebrow');
  const describedBy = (field: FieldName) => (errors[field] ? `player-form-${field}-error` : undefined);

  return (
    <section className="admin-panel admin-player-form" aria-labelledby="player-form-heading" onKeyDown={onKeyDown}>
      <header className="admin-panel-heading">
        <div>
          <span>{eyebrow}</span>
          <h2 id="player-form-heading">{heading}</h2>
        </div>
        <button type="button" className="admin-icon-button" aria-label={t('form.close')} onClick={requestClose} disabled={busy}>
          <X aria-hidden="true" />
        </button>
      </header>
      <form className="admin-form-grid" onSubmit={submit} noValidate>
        <fieldset className="admin-form-fields" disabled={busy}>
          <label className="admin-field">
            <span>
              {t('form.name.label')} <em>{t('form.required')}</em>
            </span>
            <input
              id="player-form-name"
              ref={nameInput}
              type="text"
              autoComplete="off"
              maxLength={200}
              placeholder={t('form.name.placeholder')}
              value={values.name}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={describedBy('name')}
              onChange={(event) => change({ name: event.target.value })}
            />
            {errors.name && <small id="player-form-name-error" role="alert">{errors.name}</small>}
          </label>
          <label className="admin-field admin-field-wide admin-consent">
            <input
              id="player-form-showName"
              type="checkbox"
              checked={values.showName}
              onChange={(event) => {
                change({ showName: event.target.checked });
                setErrors((current) => ({ ...current, nickname: undefined }));
              }}
            />
            <span>{t('form.showName.label')}</span>
          </label>
          {!values.showName && (
            <label className="admin-field">
              <span>
                {t('form.nickname.label')} <em>{t('form.required')}</em>
              </span>
              <input
                id="player-form-nickname"
                type="text"
                autoComplete="off"
                maxLength={200}
                placeholder={t('form.nickname.placeholder')}
                value={values.nickname}
                aria-invalid={errors.nickname ? true : undefined}
                aria-describedby={describedBy('nickname') ?? 'player-form-nickname-hint'}
                onChange={(event) => change({ nickname: event.target.value })}
              />
              {errors.nickname ? (
                <small id="player-form-nickname-error" role="alert">{errors.nickname}</small>
              ) : (
                <span id="player-form-nickname-hint" className="admin-field-hint">{t('form.nickname.hint')}</span>
              )}
            </label>
          )}
          <label className="admin-field">
            <span>
              {t('form.age.label')} <em>{t('form.required')}</em>
            </span>
            <input
              id="player-form-age"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder={t('form.age.placeholder')}
              value={values.age}
              aria-invalid={errors.age ? true : undefined}
              aria-describedby={describedBy('age')}
              onChange={(event) => change({ age: event.target.value })}
            />
            {errors.age && <small id="player-form-age-error" role="alert">{errors.age}</small>}
          </label>
          <label className="admin-field">
            <span>
              {t('form.sex.label')} <em>{t('form.required')}</em>
            </span>
            <select
              id="player-form-sex"
              value={values.sex}
              aria-invalid={errors.sex ? true : undefined}
              aria-describedby={describedBy('sex')}
              onChange={(event) => change({ sex: event.target.value as Values['sex'] })}
            >
              <option value="">{t('form.sex.choose')}</option>
              <option value="M">{t('sex.M')}</option>
              <option value="F">{t('sex.F')}</option>
              <option value="other">{t('sex.other')}</option>
            </select>
            {errors.sex && <small id="player-form-sex-error" role="alert">{errors.sex}</small>}
          </label>
          <label className="admin-field">
            <span>
              {t('form.phone.label')} <em>{t('form.optional')}</em>
            </span>
            <input
              id="player-form-phone"
              type="tel"
              autoComplete="off"
              placeholder={t('form.phone.placeholder')}
              value={values.phone}
              aria-invalid={errors.phone ? true : undefined}
              aria-describedby={describedBy('phone')}
              onChange={(event) => change({ phone: event.target.value })}
            />
            {errors.phone && <small id="player-form-phone-error" role="alert">{errors.phone}</small>}
          </label>
          <label className="admin-field">
            <span>
              {t('form.email.label')} <em>{t('form.optional')}</em>
            </span>
            <input
              id="player-form-email"
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              placeholder={t('form.email.placeholder')}
              value={values.email}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={describedBy('email')}
              onChange={(event) => change({ email: event.target.value })}
            />
            {errors.email && <small id="player-form-email-error" role="alert">{errors.email}</small>}
          </label>
          {!isEdit && isMinor && (
            <label className="admin-field admin-field-wide admin-consent">
              <input
                id="player-form-parentConsent"
                type="checkbox"
                checked={values.parentConsent}
                aria-invalid={errors.parentConsent ? true : undefined}
                aria-describedby={describedBy('parentConsent')}
                onChange={(event) => change({ parentConsent: event.target.checked })}
              />
              <span>{t('form.parentConsent.label')}</span>
              {errors.parentConsent && <small id="player-form-parentConsent-error" role="alert">{errors.parentConsent}</small>}
            </label>
          )}
        </fieldset>
        <p className="admin-form-note">{isEdit ? t('form.edit.note') : t('form.add.note')}</p>
        {formError && (
          <p className="admin-form-error" role="alert">
            {formError}
          </p>
        )}
        {addConflict && (
          <div className="admin-discard" role="group" aria-label={t('form.conflict.label')}>
            <span role="alert">{t('form.conflict.text')}</span>
            <button type="button" className="admin-secondary-button" ref={conflictBack} onClick={() => setAddConflict(null)}>
              {t('form.conflict.back')}
            </button>
            <button type="button" className="admin-primary-button" onClick={() => send(addConflict)}>
              {t('form.conflict.save')}
            </button>
          </div>
        )}
        {askDiscard && (
          <div className="admin-discard" role="group" aria-label={t('form.discard.label')}>
            <span>{t('form.discard.text')}</span>
            <button type="button" className="admin-secondary-button" onClick={onClose} disabled={busy}>
              {t('form.discard.confirm')}
            </button>
            <button
              type="button"
              className="admin-primary-button"
              ref={keepEditing}
              disabled={busy}
              onClick={() => {
                setAskDiscard(false);
                nameInput.current?.focus();
              }}
            >
              {t('form.discard.keep')}
            </button>
          </div>
        )}
        <div className="admin-form-actions">
          <button type="button" className="admin-secondary-button" onClick={requestClose} disabled={busy}>
            {t('form.cancel')}
          </button>
          <button type="submit" className="admin-primary-button" disabled={busy}>
            <Check aria-hidden="true" />
            {busy ? t('form.saving') : isEdit ? t('form.edit.submit') : t('form.add.submit')}
          </button>
        </div>
      </form>
    </section>
  );
}
