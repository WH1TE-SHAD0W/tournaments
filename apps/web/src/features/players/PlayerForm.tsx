import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { createPlayer, updatePlayer, type AdminPlayer, type NewPlayerInput, type PlayerEditInput, type PlayerSex } from './players-api';

export type PlayerFormMode = { kind: 'add' } | { kind: 'edit'; player: AdminPlayer };

/** What a save did, for the list's notice. */
export type SaveResult = { kind: 'added'; isDuplicate: boolean } | { kind: 'edited' };

type FieldName = 'name' | 'age' | 'sex' | 'phone' | 'email' | 'parentConsent';

interface Values {
  name: string;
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

function initialValues(mode: PlayerFormMode): Values {
  if (mode.kind === 'add') return { name: '', age: '', sex: '', phone: '', email: '', parentConsent: false };
  const { player } = mode;
  return {
    name: player.name,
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
 * field and button parts. It offers exactly the fields the routes accept. The save sends one request with a request
 * id from the RPC client, so a retry after a lost answer keeps the id and a double tap is one save.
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
  const nameInput = useRef<HTMLInputElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);

  const isEdit = mode.kind === 'edit';
  const age = parseAge(values.age);
  const isMinor = age !== null && age < PARENT_AGE;
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);

  // REG-007 AC1: the form opens with the focus in it.
  useEffect(() => {
    nameInput.current?.focus();
  }, []);
  useEffect(() => {
    if (askDiscard) keepEditing.current?.focus();
  }, [askDiscard]);

  const save = useMutation({
    mutationFn: async (plan: { kind: 'add'; body: NewPlayerInput } | { kind: 'edit'; id: string; body: PlayerEditInput }): Promise<SaveResult> => {
      if (plan.kind === 'add') {
        const { isDuplicate } = await adminRequest(queryClient, () => createPlayer(plan.body));
        return { kind: 'added', isDuplicate };
      }
      await adminRequest(queryClient, () => updatePlayer(plan.id, plan.body));
      return { kind: 'edited' };
    },
    onSuccess: (result) => onSaved(result),
    onError: (error) => setFormError(serverText(error)),
    onSettled: () => {
      inFlight.current = false;
    },
  });

  /** Text for a refusal: the field's own text when the server names the field, else the code's text. */
  function serverText(error: unknown): string {
    if (error instanceof RpcNetworkError) return t('states.error.network');
    if (error instanceof RpcError) {
      const field = error.field as FieldName | undefined;
      if (error.code === 'VALIDATION_ERROR' && field && field in fieldMessages) {
        setErrors((current) => ({ ...current, [field]: fieldMessages[field] }));
        return t('form.checkFields');
      }
      return translateErrorCode(error.code);
    }
    return t('form.errors.general');
  }

  const fieldMessages: Record<FieldName, string> = {
    name: t('form.errors.name'),
    age: t('form.errors.age'),
    sex: t('form.errors.sex'),
    phone: t('form.errors.phone'),
    email: t('form.errors.email'),
    parentConsent: t('form.errors.parentConsent'),
  };

  /** Client checks that mirror the routes; the server checks again. Returns the field errors found. */
  function check(): Partial<Record<FieldName, string>> {
    const found: Partial<Record<FieldName, string>> = {};
    const name = values.name.trim();
    if (name === '' || name.length > NAME_MAX) found.name = fieldMessages.name;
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
    if (phone !== '' && (phone.length < 6 || phone.length > 20 || !PHONE_PATTERN.test(phone))) found.phone = fieldMessages.phone;
    const email = values.email.trim();
    if (email !== '' && (email.length > 254 || !EMAIL_PATTERN.test(email))) found.email = fieldMessages.email;
    if (!isEdit && isMinor && !values.parentConsent) found.parentConsent = fieldMessages.parentConsent;
    return found;
  }

  function buildPlan(): { kind: 'add'; body: NewPlayerInput } | { kind: 'edit'; id: string; body: PlayerEditInput } | null {
    const phone = values.phone.trim() === '' ? null : values.phone.trim();
    const email = values.email.trim() === '' ? null : values.email.trim();
    if (mode.kind === 'add') {
      return {
        kind: 'add',
        body: {
          name: values.name.trim(),
          age: age as number,
          sex: values.sex as PlayerSex,
          phone,
          email,
          ...(isMinor ? { parentConsent: values.parentConsent } : {}),
        },
      };
    }
    // Edit: only the fields the admin changed; an unchanged field is not sent.
    const body: PlayerEditInput = {};
    if (values.name.trim() !== initial.name.trim()) body.name = values.name.trim();
    if (values.age.trim() !== initial.age.trim() && age !== null) body.age = age;
    if (values.sex !== initial.sex && values.sex !== '') body.sex = values.sex;
    if (values.phone.trim() !== initial.phone.trim()) body.phone = phone;
    if (values.email.trim() !== initial.email.trim()) body.email = email;
    if (Object.keys(body).length === 0) return null;
    return { kind: 'edit', id: mode.player.id, body };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A double tap is one save: the second submit is ignored while the first is on its way.
    if (inFlight.current || save.isPending) return;
    setFormError(null);
    const found = check();
    setErrors(found);
    const firstField = (['name', 'age', 'sex', 'phone', 'email', 'parentConsent'] as const).find((field) => found[field]);
    if (firstField) {
      setFormError(t('form.checkFields'));
      document.getElementById(`player-form-${firstField}`)?.focus();
      return;
    }
    const plan = buildPlan();
    if (plan === null) {
      onClose();
      return;
    }
    inFlight.current = true;
    save.mutate(plan);
  }

  function requestClose() {
    if (dirty && !save.isPending) {
      setAskDiscard(true);
      return;
    }
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      requestClose();
    }
  }

  const heading = isEdit ? t('form.edit.title') : t('form.add.title');
  const eyebrow = isEdit ? t('form.edit.eyebrow') : t('form.add.eyebrow');
  const describedBy = (field: FieldName) => (errors[field] ? `player-form-${field}-error` : undefined);

  return (
    <section className="admin-panel admin-player-form" aria-labelledby="player-form-heading" onKeyDown={onKeyDown}>
      <PanelHeading
        eyebrow={eyebrow}
        title={heading}
        action={
          <button type="button" className="admin-icon-button" aria-label={t('form.close')} onClick={requestClose}>
            <X aria-hidden="true" />
          </button>
        }
      />
      <h2 id="player-form-heading" className="sr-only">
        {heading}
      </h2>
      <form className="admin-form-grid" onSubmit={submit} noValidate>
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
            onChange={(event) => setValues({ ...values, name: event.target.value })}
          />
          {errors.name && <small id="player-form-name-error" role="alert">{errors.name}</small>}
        </label>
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
            onChange={(event) => setValues({ ...values, age: event.target.value })}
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
            onChange={(event) => setValues({ ...values, sex: event.target.value as Values['sex'] })}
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
            onChange={(event) => setValues({ ...values, phone: event.target.value })}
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
            onChange={(event) => setValues({ ...values, email: event.target.value })}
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
              onChange={(event) => setValues({ ...values, parentConsent: event.target.checked })}
            />
            <span>{t('form.parentConsent.label')}</span>
            {errors.parentConsent && <small id="player-form-parentConsent-error" role="alert">{errors.parentConsent}</small>}
          </label>
        )}
        <p className="admin-field-wide admin-form-note">{isEdit ? t('form.edit.note') : t('form.add.note')}</p>
        {formError && (
          <p className="admin-field-wide admin-form-error" role="alert">
            {formError}
          </p>
        )}
        {askDiscard && (
          <div className="admin-field-wide admin-discard" role="group" aria-label={t('form.discard.label')}>
            <span>{t('form.discard.text')}</span>
            <button type="button" className="admin-secondary-button" onClick={onClose}>
              {t('form.discard.confirm')}
            </button>
            <button type="button" className="admin-primary-button" ref={keepEditing} onClick={() => setAskDiscard(false)}>
              {t('form.discard.keep')}
            </button>
          </div>
        )}
        <div className="admin-field-wide admin-form-actions">
          <button type="button" className="admin-secondary-button" onClick={requestClose}>
            {t('form.cancel')}
          </button>
          <button type="submit" className="admin-primary-button" disabled={save.isPending}>
            <Check aria-hidden="true" />
            {save.isPending ? t('form.saving') : isEdit ? t('form.edit.submit') : t('form.add.submit')}
          </button>
        </div>
      </form>
    </section>
  );
}
