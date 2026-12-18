// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '@/routeTree.gen';

// ADM-009 item 1 adds the organiser sign-up and the page its verification link ends on.
const OPEN_SCREENS = [
  '/admin_/sign-in',
  '/admin_/sign-up',
  '/admin_/forgot-password',
  '/admin_/reset-password',
  '/admin_/verify-email',
  '/admin_/email-verified',
];

const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/'] }) });
const routes = Object.values(router.routesById) as Array<{
  id: string;
  fullPath: string;
  parentRoute?: { id: string };
  options: { loader?: unknown; beforeLoad?: unknown };
}>;
const adminRoutes = routes.filter((r) => r.fullPath === '/admin' || r.fullPath.startsWith('/admin/'));

describe('ADM-001 AC2: every /admin path is behind the session guard', () => {
  it('ADM-001 AC2: every /admin path lies under the guarded /admin layout, except the named sign-in and sign-up screens', () => {
    expect(adminRoutes.length).toBeGreaterThanOrEqual(6);
    // Walks up all parents, so a route nested deeper is judged too.
    const underGuard = (r: (typeof routes)[number]): boolean => {
      for (let p = r.parentRoute as (typeof routes)[number] | undefined; p; p = p.parentRoute as (typeof routes)[number] | undefined) {
        if (p.id === '/admin') return true;
      }
      return false;
    };
    const outside = adminRoutes.filter((r) => r.id !== '/admin' && !underGuard(r) && !OPEN_SCREENS.includes(r.id));
    expect(outside.map((r) => r.id)).toEqual([]);
    expect(adminRoutes.filter((r) => OPEN_SCREENS.includes(r.id)).map((r) => r.id).sort()).toEqual([...OPEN_SCREENS].sort());
  });

  it('ADM-001 AC2: no admin route has a loader, and only the index redirect has a beforeLoad (no requests before the guard)', () => {
    const withLoader = adminRoutes.filter((r) => r.options.loader).map((r) => r.id);
    expect(withLoader).toEqual([]);
    const withBeforeLoad = adminRoutes.filter((r) => r.options.beforeLoad).map((r) => r.id);
    // Only the index may have one: it redirects to the first section and sends no request.
    expect(withBeforeLoad.filter((id) => id !== '/admin/')).toEqual([]);
  });
});
