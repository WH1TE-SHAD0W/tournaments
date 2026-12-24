import { isValidIban, normalizeIban } from '@tournaments/rules';

/**
 * The support details of the tournament (SPN-011). The limits mirror the server (`checkSupport`); the server stays
 * the check.
 */
export interface SupportForm {
  enabled: boolean;
  iban: string;
  recipient: string;
  text: string;
}

export const MAX_RECIPIENT_LENGTH = 70;
export const MAX_SUPPORT_TEXT_LENGTH = 300;

export type SupportField = 'iban' | 'recipient' | 'text';

/** The stored details; a missing or broken value is off and empty. */
export function supportFormOf(settings: unknown): SupportForm {
  const record = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).support : null;
  const stored = record && typeof record === 'object' ? (record as Record<string, unknown>) : {};
  const string = (value: unknown) => (typeof value === 'string' ? value : '');
  return { enabled: stored.enabled === true, iban: string(stored.iban), recipient: string(stored.recipient), text: string(stored.text) };
}

/** The form as the server stores it. */
export function tidySupport(form: SupportForm): SupportForm {
  return { enabled: form.enabled, iban: normalizeIban(form.iban), recipient: form.recipient.trim(), text: form.text.trim() };
}

/** The first wrong field, or null. While support is off, an empty IBAN or name is allowed. */
export function checkSupportForm(form: SupportForm): SupportField | null {
  const { enabled, iban, recipient, text } = tidySupport(form);
  if (iban === '' ? enabled : !isValidIban(iban)) return 'iban';
  const badName = [...recipient].length > MAX_RECIPIENT_LENGTH || /\p{Cc}/u.test(recipient) || !/[\p{L}\p{N}]/u.test(recipient);
  if (recipient === '' ? enabled : badName) return 'recipient';
  if ([...text].length > MAX_SUPPORT_TEXT_LENGTH) return 'text';
  return null;
}

/** The `settings` change, or null when nothing differs from what is stored. */
export function supportPatch(saved: SupportForm, form: SupportForm): { support: SupportForm } | null {
  const next = tidySupport(form);
  const same = next.enabled === saved.enabled && next.iban === saved.iban && next.recipient === saved.recipient && next.text === saved.text;
  return same ? null : { support: next };
}
