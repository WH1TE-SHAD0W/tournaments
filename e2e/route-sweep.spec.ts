import { expect, test } from '@playwright/test';
import {
  openRoute,
  routeTreeCoverage,
  sizeName,
  startSweepStack,
  SWEEP_ROUTES,
  type SweepStack,
} from './route-sweep';

// #338, PLT-010 item 1: every route loads at phone (390x844) and TV (1920x1080) size in WebKit, signed in as its
// audience needs, with no console error, no uncaught error and no failed request, against the real server and Postgres.

/**
 * Real defects this sweep found, by route path: the test is marked `test.fail()` so CI stays green while the defect
 * stays visible, and turns red once the defect is fixed (remove the entry then). Each names the issue to file.
 */
const KNOWN_DEFECTS: Record<string, string> = {};

test('PLT-010 AC1: the sweep names every route of the router tree, or skips it with a reason', () => {
  expect(routeTreeCoverage()).toEqual({ missing: [], twice: [], stale: [] });
});

test.describe('PLT-010 AC1: every route loads without errors', () => {
  test.describe.configure({ mode: 'default' });
  let stack: SweepStack | null = null;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
    stack = null;
  });

  for (const route of SWEEP_ROUTES) {
    test(`PLT-010 AC1: ${route.path} (${route.audience}) loads with no console error or failed request`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(60_000);
      if (KNOWN_DEFECTS[route.path]) test.fail(true, KNOWN_DEFECTS[route.path]);
      const size = sizeName(testInfo.project.name);
      expect(page.viewportSize(), 'the project size').toEqual(
        size === '390x844' ? { width: 390, height: 844 } : { width: 1920, height: 1080 },
      );
      const problems = await openRoute(page, route, stack!.fixture);
      expect(problems, `${route.path} at ${size}`).toEqual({ console: [], page: [], requests: [] });
    });
  }
});
