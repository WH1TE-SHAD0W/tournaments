// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRouter } from '@tanstack/react-router';
import { routeTree } from '../routeTree.gen';

// I18N-001 AC1: every screen the app serves is Slovak. The English developer page `/fonts-test` (#1020 F1) is not
// part of the app any more: no route file, no route in the generated tree, so production builds never serve it.
describe('I18N-001 AC1: no English developer page is a route', () => {
  it('I18N-001 AC1: the router has no /fonts-test route and the route file is gone', () => {
    const router = createRouter({ routeTree });
    expect(Object.keys(router.routesByPath)).not.toContain('/fonts-test');
    expect(Object.keys(router.routesByPath)).toContain('/t/$tournamentId/referee/pin');
    expect(existsSync(resolve(__dirname, 'fonts-test.tsx'))).toBe(false);
  });
});
