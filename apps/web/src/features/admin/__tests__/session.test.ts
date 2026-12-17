import { describe, it, expect } from 'vitest';
import { safeAdminPath } from '../session';

describe('ADM-001 AC2: where a sign-in may return to', () => {
  it('ADM-001 AC2: accepts only paths inside /admin', () => {
    expect(safeAdminPath('/admin')).toBe('/admin');
    expect(safeAdminPath('/admin/players?division=kids#top')).toBe('/admin/players?division=kids#top');
  });

  it('ADM-001 AC2: refuses another site, protocol-relative, backslash and look-alike paths', () => {
    for (const bad of [
      'https://evil.example/admin',
      '//evil.example/admin',
      '/\\evil.example',
      '/admin\\..\\evil',
      '/admin//evil.example',
      '/administrator',
      '/admin/../x',
      '/player',
      'admin',
      '',
      '/admin\n/x',
      'javascript:alert(1)',
      42,
      null,
      undefined,
    ]) {
      expect(safeAdminPath(bad), String(bad)).toBeNull();
    }
  });

  it('ADM-001 AC2: never returns to a sign-in, reset or verification screen', () => {
    for (const p of ['/admin/sign-in', '/admin/forgot-password', '/admin/reset-password?token=x', '/admin/verify-email']) {
      expect(safeAdminPath(p), p).toBeNull();
    }
  });
});
