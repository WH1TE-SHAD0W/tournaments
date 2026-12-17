/**
 * The registration settings of the tournament (REG-005 item 1 and 2, REG-002 item 1): the player cap, the waitlist, the
 * approval mode and the two optional contact fields. Pure functions, so the panel and the tests share one set of rules.
 * The limits mirror the server (`registrationSettingsSchema` and `resolveContactFields`); the server stays the check.
 */

/** What the panel shows and saves. `playerCap` is the typed text: empty means no cap. */
export interface RegistrationSettingsForm {
  playerCap: string;
  waitlistEnabled: boolean;
  approvalMode: boolean;
  phoneEnabled: boolean;
  emailEnabled: boolean;
}

/** The stored values as the server reads them: `playerCap` is a positive whole number, or null for no cap. */
export interface RegistrationSettings {
  playerCap: number | null;
  waitlistEnabled: boolean;
  approvalMode: boolean;
  phoneEnabled: boolean;
  emailEnabled: boolean;
}

export type RegistrationProblem = 'capInvalid';

/** The stored settings, as the server means them: a missing or broken value is the default (no cap, all switches off). */
export function registrationSettingsOf(settings: unknown): RegistrationSettings {
  const record = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {};
  const cap = record.playerCap;
  return {
    playerCap: typeof cap === 'number' && Number.isSafeInteger(cap) && cap >= 1 ? cap : null,
    waitlistEnabled: record.waitlistEnabled === true,
    approvalMode: record.approvalMode === true,
    phoneEnabled: record.phoneEnabled === true,
    emailEnabled: record.emailEnabled === true,
  };
}

/** The form as the stored values show it. */
export function toRegistrationForm(saved: RegistrationSettings): RegistrationSettingsForm {
  return {
    playerCap: saved.playerCap === null ? '' : String(saved.playerCap),
    waitlistEnabled: saved.waitlistEnabled,
    approvalMode: saved.approvalMode,
    phoneEnabled: saved.phoneEnabled,
    emailEnabled: saved.emailEnabled,
  };
}

/** The cap as the server takes it: empty is null (no cap); otherwise a whole number from 1 (the server's `positive()`). */
export function parsePlayerCap(text: string): number | null | undefined {
  const value = text.trim();
  if (value === '') return null;
  if (!/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : undefined;
}

/** The first problem with the form; `null` when it can be saved. */
export function checkRegistrationForm(form: RegistrationSettingsForm): RegistrationProblem | null {
  return parsePlayerCap(form.playerCap) === undefined ? 'capInvalid' : null;
}

/**
 * The settings the admin changed, as the server patch takes them: only the keys that differ from the stored values, so a
 * key the admin did not touch never overwrites another admin's change. `null` when nothing changed.
 */
export function registrationSettingsPatch(saved: RegistrationSettings, form: RegistrationSettingsForm): Record<string, unknown> | null {
  const cap = parsePlayerCap(form.playerCap);
  if (cap === undefined) return null;
  const patch: Record<string, unknown> = {};
  if (cap !== saved.playerCap) patch.playerCap = cap;
  if (form.waitlistEnabled !== saved.waitlistEnabled) patch.waitlistEnabled = form.waitlistEnabled;
  if (form.approvalMode !== saved.approvalMode) patch.approvalMode = form.approvalMode;
  if (form.phoneEnabled !== saved.phoneEnabled) patch.phoneEnabled = form.phoneEnabled;
  if (form.emailEnabled !== saved.emailEnabled) patch.emailEnabled = form.emailEnabled;
  return Object.keys(patch).length === 0 ? null : patch;
}
