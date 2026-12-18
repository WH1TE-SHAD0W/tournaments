import { expect, test, type Page } from '@playwright/test';
import {
  openRoute,
  routeTreeCoverage,
  startSweepStack,
  SWEEP_ROUTES,
  type SweepStack,
} from './route-sweep';

// #393, PLT-010 item 3: at 390x844, every interactive element of the referee, registration and player screens is at
// least 44x44 CSS pixels. Real server, real Postgres, synthetic seed (route-sweep.ts). Phone size only.

/**
 * Real defects this check found, by route path: marked `test.fail()` so CI stays green while the defect stays visible;
 * the test turns red once the defect is fixed (remove the entry then). Each names the issue to file.
 */
const KNOWN_DEFECTS: Record<string, string> = {
  // Finding F5 (issue to be filed, see the PR's Questions): on the registration form the "RALLY." brand link
  // (about 105x28), the "Živý turnaj" back link (about 87x20) and the name, age and sex fields (292x39) are under 44 px
  // high. The closed form that an old confirmation link lands on has the same two links.
  '/register': 'F5: /register brand link, back link and fields are under 44 px high',
  '/register/confirmation/$':
    'F5: the registration page it lands on has the brand and back links under 44 px',
  // Finding F6 (issue to be filed): on the confirmation the brand link, the "Späť" back link (about 51x20) and the
  // "Skopírovať osobný odkaz" button (32x32) are under 44 px.
  '/register/confirmation':
    'F6: /register/confirmation brand link, back link and copy button are under 44 px',
  // Finding F7 (issue to be filed): on the referee PIN screen the "Rally — Slovenský pohár" brand link is about 71x23.
  '/referee/pin': 'F7: /referee/pin brand link is under 44 px',
};

const MIN = 44;

interface Target {
  what: string;
  width: number;
  height: number;
}

/**
 * Every visible interactive element and its size. A checkbox or radio that the design hides behind its label is
 * measured by the label, the thing the finger touches.
 */
async function targets(page: Page): Promise<Target[]> {
  return page.evaluate(() => {
    const selector =
      'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [tabindex]:not([tabindex="-1"])';
    const round = (v: number) => Math.round(v * 100) / 100;
    const describe = (el: Element) => {
      const text = (el.getAttribute('aria-label') ?? el.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40);
      const id = el.id ? `#${el.id}` : '';
      const cls =
        typeof el.className === 'string' && el.className
          ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
          : '';
      return `<${el.tagName.toLowerCase()}${id}${cls}> "${text}"`;
    };
    const shown = (el: Element) => {
      const style = getComputedStyle(el);
      return (
        style.visibility !== 'hidden' && style.display !== 'none' && el.getClientRects().length > 0
      );
    };
    const out: Array<{ what: string; width: number; height: number }> = [];
    const seen = new Set<Element>();
    for (const el of Array.from(document.body.querySelectorAll(selector))) {
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      let measured: Element = el;
      if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) {
        const label = el.closest('label') ?? el.labels?.[0] ?? null;
        const r = el.getBoundingClientRect();
        if (label && (r.width < 44 || r.height < 44 || !shown(el))) measured = label;
      }
      if (!shown(measured) || seen.has(measured)) continue;
      seen.add(measured);
      const r = measured.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      out.push({ what: describe(el), width: round(r.width), height: round(r.height) });
    }
    return out;
  });
}

test('PLT-010 AC3: the sweep names every route of the router tree, or skips it with a reason', () => {
  expect(routeTreeCoverage()).toEqual({ missing: [], twice: [], stale: [] });
});

test.describe('PLT-010 AC3: tap targets on the phone screens', () => {
  test.describe.configure({ mode: 'default' });
  let stack: SweepStack | null = null;

  test.beforeAll(async () => {
    if (test.info().project.name !== 'phone-webkit') return;
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
    stack = null;
  });

  for (const route of SWEEP_ROUTES.filter((r) => r.phoneTapScreen)) {
    test(`PLT-010 AC3: every interactive element of ${route.path} (${route.audience}) is at least 44x44 at 390x844`, async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
      test.setTimeout(60_000);
      if (KNOWN_DEFECTS[route.path]) test.fail(true, KNOWN_DEFECTS[route.path]);
      expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
      await openRoute(page, route, stack!.fixture);
      const all = await targets(page);
      expect(all.length, `${route.path}: the screen has interactive elements`).toBeGreaterThan(0);
      const small = all
        .filter((t) => t.width < MIN || t.height < MIN)
        .map((t) => `${t.what}: ${t.width}x${t.height}`);
      expect(small, `${route.path}: targets under ${MIN}x${MIN} CSS px`).toEqual([]);
    });
  }
});
