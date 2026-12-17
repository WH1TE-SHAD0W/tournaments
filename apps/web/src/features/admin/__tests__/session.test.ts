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
      '/admin/%2e%2e/x',
      '/admin/%2E%2E%2Fx',
      '/admin%2fevil',
      '/admin/%5cevil.example',
      '/admin/%2f%2fevil.example',
      '/admin/%00x',
      '/admin/%E0%A4%A',
      42,
      null,
      undefined,
    ]) {
      expect(safeAdminPath(bad), String(bad)).toBeNull();
    }
  });

  it('ADM-001 AC2: never returns to a sign-in, reset or verification screen', () => {
    for (const p of ['/admin/sign-in', '/admin/forgot-password', '/admin/reset-password?token=x', '/admin/verify-email', '/admin/%73ign-in', '/admin/Sign-In', '/admin/sign-in/']) {
      expect(safeAdminPath(p), p).toBeNull();
    }
  });
});
