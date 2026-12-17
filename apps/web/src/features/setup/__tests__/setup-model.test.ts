import { describe, it, expect } from 'vitest';
import { changedDetails, checkSetupForm, formatSlovakDate, isCalendarDate, isSameDetails, MAX_TEXT_LENGTH, trimmedDetails } from '../setup-model';

// Synthetic details only: a made-up tournament name and venue.
const base = { name: 'Jesenný pohár', venue: 'Košice', date: '2027-01-16' };

describe('ADM-002 AC1: tournament details form rules', () => {
  it('ADM-002 AC1: a complete form with a real calendar day can be saved', () => {
    expect(checkSetupForm(base)).toBeNull();
  });

  it('ADM-002 AC1: a blank name or venue is refused, a blank-after-trim name counts as blank', () => {
    expect(checkSetupForm({ ...base, name: '   ' })).toBe('nameRequired');
    expect(checkSetupForm({ ...base, venue: '' })).toBe('venueRequired');
  });

  it('ADM-002 AC1: the name and the venue may hold exactly 120 characters and not 121', () => {
    expect(checkSetupForm({ ...base, name: 'a'.repeat(MAX_TEXT_LENGTH) })).toBeNull();
    expect(checkSetupForm({ ...base, name: 'a'.repeat(MAX_TEXT_LENGTH + 1) })).toBe('nameTooLong');
    expect(checkSetupForm({ ...base, venue: 'ž'.repeat(MAX_TEXT_LENGTH + 1) })).toBe('venueTooLong');
  });

  it('ADM-002 AC1: a missing date and an impossible date are refused', () => {
    expect(checkSetupForm({ ...base, date: '' })).toBe('dateRequired');
    expect(checkSetupForm({ ...base, date: '2027-02-30' })).toBe('dateInvalid');
    expect(checkSetupForm({ ...base, date: '16.1.2027' })).toBe('dateInvalid');
    expect(checkSetupForm({ ...base, date: '1999-12-31' })).toBe('dateInvalid');
    expect(checkSetupForm({ ...base, date: '2000-01-01' })).toBeNull();
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2027-02-29')).toBe(false);
  });

  it('ADM-002 AC1: the saved values are trimmed, and a save with the same values is recognised as unchanged', () => {
    expect(trimmedDetails({ ...base, name: '  Jesenný pohár ' }).name).toBe('Jesenný pohár');
    expect(isSameDetails({ ...base, venue: ' Košice ' }, base)).toBe(true);
    expect(isSameDetails({ ...base, date: '2027-01-17' }, base)).toBe(false);
  });
});

describe('ADM-002 AC1: only the fields the admin typed are sent', () => {
  it('ADM-002 AC1: a field the admin did not type is not sent, so it never overwrites another admin change', () => {
    const saved = { name: 'Rally — Slovenský pohár', venue: 'Žilina', date: '2026-12-29' };
    // The screen's copy of the venue is the old one; only the name was typed.
    const form = { name: 'Jesenný pohár', venue: 'Bratislava', date: '2026-12-29' };
    expect(changedDetails(saved, form, ['name'])).toEqual({ name: 'Jesenný pohár' });
    expect(changedDetails(saved, form, ['venue'])).toEqual({ venue: 'Bratislava' });
  });

  it('ADM-002 AC1: a typed value equal to the saved one (after trimming) is not a change', () => {
    const saved = { name: 'Rally — Slovenský pohár', venue: 'Košice', date: '2027-01-16' };
    expect(changedDetails(saved, { ...saved, venue: ' Košice ' }, ['venue'])).toEqual({});
  });
});

describe('ADM-002 AC1: the date in Slovak format, never shifted by the time zone', () => {
  it('ADM-002 AC1: a date is shown in Slovak words and keeps its calendar day', () => {
    // The day is built in UTC, so the first and the last day of a month are shown as saved in every time zone.
    expect(formatSlovakDate('2026-12-29')).toBe('29. decembra 2026');
    expect(formatSlovakDate('2027-01-01')).toBe('1. januára 2027');
    expect(formatSlovakDate('2027-02-28')).toBe('28. februára 2027');
  });

  it('ADM-002 AC1: an empty or impossible date has no Slovak text', () => {
    expect(formatSlovakDate('')).toBe('');
    expect(formatSlovakDate('2027-02-30')).toBe('');
  });
});
