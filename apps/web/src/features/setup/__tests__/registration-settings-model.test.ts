import { describe, it, expect } from 'vitest';
import {
  checkRegistrationForm,
  parsePlayerCap,
  registrationSettingsOf,
  registrationSettingsPatch,
  toRegistrationForm,
  type RegistrationSettingsForm,
} from '../registration-settings-model';

// Synthetic values only.
const stored = registrationSettingsOf({ playerCap: 40, waitlistEnabled: true, approvalMode: false, phoneEnabled: false, emailEnabled: true });
const form = (over: Partial<RegistrationSettingsForm> = {}): RegistrationSettingsForm => ({ ...toRegistrationForm(stored), ...over });

describe('REG-005: the player cap and the waitlist', () => {
  it('REG-005 AC1: an empty cap is no cap; a whole number from 1 is the cap; anything else is refused', () => {
    expect(parsePlayerCap('')).toBeNull();
    expect(parsePlayerCap('  ')).toBeNull();
    expect(parsePlayerCap('1')).toBe(1);
    expect(parsePlayerCap('72')).toBe(72);
    expect(parsePlayerCap('0')).toBeUndefined();
    expect(parsePlayerCap('-3')).toBeUndefined();
    expect(parsePlayerCap('2.5')).toBeUndefined();
    expect(parsePlayerCap('dvanast')).toBeUndefined();
  });

  it('REG-005 AC1: the form refuses a cap that the server would refuse, and accepts an empty one', () => {
    expect(checkRegistrationForm(form({ playerCap: '0' }))).toBe('capInvalid');
    expect(checkRegistrationForm(form({ playerCap: '' }))).toBeNull();
    expect(checkRegistrationForm(form({ playerCap: '70' }))).toBeNull();
  });

  it('REG-005 AC1: the stored cap shows as text, and no stored cap shows as empty', () => {
    expect(toRegistrationForm(stored).playerCap).toBe('40');
    expect(toRegistrationForm(registrationSettingsOf({})).playerCap).toBe('');
    expect(registrationSettingsOf({ playerCap: 0 }).playerCap).toBeNull();
  });

  it('ADM-002 AC1: a change sends only the keys that differ from the stored values', () => {
    expect(registrationSettingsPatch(stored, form({ playerCap: '50' }))).toEqual({ playerCap: 50 });
    expect(registrationSettingsPatch(stored, form({ playerCap: '' }))).toEqual({ playerCap: null });
    expect(registrationSettingsPatch(stored, form({ waitlistEnabled: false }))).toEqual({ waitlistEnabled: false });
  });

  it('ADM-002 AC1: nothing typed differently from the stored values is no change at all', () => {
    expect(registrationSettingsPatch(stored, form())).toBeNull();
    expect(registrationSettingsPatch(stored, form({ playerCap: '40' }))).toBeNull();
  });
});

describe('REG-005: the approval mode and the optional contact fields', () => {
  it('REG-005 AC2: approval mode is off unless stored on, so the default is instant entry', () => {
    expect(registrationSettingsOf({}).approvalMode).toBe(false);
    expect(registrationSettingsOf({ approvalMode: true }).approvalMode).toBe(true);
    expect(registrationSettingsOf({ approvalMode: 'yes' }).approvalMode).toBe(false);
  });

  it('ADM-002 AC1: the phone and email fields are off unless stored on, and a change of one sends only that switch', () => {
    expect(registrationSettingsOf({})).toMatchObject({ phoneEnabled: false, emailEnabled: false });
    expect(registrationSettingsPatch(stored, form({ phoneEnabled: true }))).toEqual({ phoneEnabled: true });
    expect(registrationSettingsPatch(stored, form({ approvalMode: true }))).toEqual({ approvalMode: true });
  });
});
