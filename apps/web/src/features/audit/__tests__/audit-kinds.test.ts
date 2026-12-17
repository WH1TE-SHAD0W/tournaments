import { describe, it, expect } from 'vitest';
import { skResources } from '@/locales/sk';
import { AUDIT_KINDS, isAuditKind, kindLocaleKey } from '../audit-kinds';

describe('ADM-005 AC2: the kind filter', () => {
  it('ADM-005 AC2: every kind the filter offers has a Slovak label in the audit locale', () => {
    const labels = skResources.audit.kind as Record<string, string>;
    for (const kind of AUDIT_KINDS) {
      expect(labels[kindLocaleKey(kind)], kind).toBeTypeOf('string');
    }
  });

  it('ADM-005 AC2: the kind list has no duplicates', () => {
    expect(new Set(AUDIT_KINDS).size).toBe(AUDIT_KINDS.length);
  });

  it('ADM-005 AC2: an unknown kind is not offered as a known one', () => {
    expect(isAuditKind('division.create')).toBe(true);
    expect(isAuditKind('made.up_kind')).toBe(false);
  });
});
