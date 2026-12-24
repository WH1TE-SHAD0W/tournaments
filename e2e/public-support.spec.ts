import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { openRoute, signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1492: the public "Podpora" tab (SPN-012), at phone (390x844, and 320 px) and TV (1920x1080) size, against the real
// server and a fresh, migrated database. A published example IBAN and an invented recipient, never a real account.

const expect = baseExpect.configure({ timeout: 15000 });
const IBAN = 'SK3112000000198742637541';
const tabsOf = (page: Page) => page.getByRole('navigation', { name: 'Pohľady prehľadu' });

/** Six tabs in one row without any sideways scroll, each at least 44 px high. */
async function expectTabsFit(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await tabsOf(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const boxes = await tabsOf(page).getByRole('link').evaluateAll((links) => links.map((link) => link.getBoundingClientRect()));
  expect(boxes).toHaveLength(6);
  expect(boxes.every((box) => box.height >= 44 && box.width >= 44)).toBe(true);
  expect(new Set(boxes.map((box) => Math.round(box.top))).size).toBe(1);
}

test.describe('SPN-012: the public support tab', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });

  const open = (page: Page, tab: string) => openRoute(page, { path: tab, audience: 'public', url: () => `/t/current/${tab}` }, stack.fixture);

  async function setSupport(page: Page, support: Record<string, unknown>) {
    const { web } = stack.fixture;
    const admin = await page.context().browser()!.newContext();
    try {
      await signInAdminPage(await admin.newPage(), web);
      const res = await admin.request.patch(`${web}/api/admin/t/current/tournament`, {
        headers: { origin: web, 'x-request-id': randomUUID() },
        data: { settings: { support } },
      });
      expect(res.status(), 'support saved').toBe(200);
    } finally {
      await admin.close();
    }
  }

  test('SPN-012 AC1: while support is off there is no tab and the address leads to the tables', async ({ page }) => {
    await openRoute(page, { path: 'support', audience: 'public', url: () => '/t/current/support', landsOn: /\/t\/current\/tables$/ }, stack.fixture);
    await expect(tabsOf(page).getByRole('link')).toHaveCount(5);
    await expect(tabsOf(page).getByRole('link', { name: 'Podpora' })).toHaveCount(0);
  });

  test('SPN-012 AC1-AC4: the tab, the page and the QR code, fitting the phone down to 320 px, in both themes', async ({ page }, info) => {
    await setSupport(page, { enabled: true, iban: IBAN, recipient: 'Klub Príklad', text: 'Ďakujeme za podporu.' });
    await page.addInitScript(() => {
      // WebKit has no clipboard permission to grant: the test records what the page writes.
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text: string) => void ((window as unknown as { copied: string }).copied = text) },
      });
    });
    await open(page, 'tables');
    await tabsOf(page).getByRole('link', { name: 'Podpora' }).click();
    await expect(page).toHaveURL(/\/t\/current\/support$/);
    await expect(page.getByRole('heading', { name: 'Podpor nás' })).toBeVisible();
    const qr = page.getByRole('img', { name: 'QR kód na platbu prevodom' });
    await expect(page.getByText('SK31 1200 0000 1987 4263 7541')).toBeVisible();
    await page.getByRole('button', { name: 'Kopírovať IBAN' }).click();
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(IBAN);

    const widths = info.project.name.startsWith('phone') ? [390, 320] : [1920];
    for (const width of widths) {
      await page.setViewportSize({ width, height: page.viewportSize()!.height });
      await expectTabsFit(page);
      const box = (await qr.boundingBox())!;
      // The code itself, without its white margin of 4 modules on each side, is at least 240 px.
      const modules = await qr.evaluate((el) => Number(el.getAttribute('viewBox')!.split(' ')[2]));
      expect((box.width * (modules - 8)) / modules, `QR at ${width}`).toBeGreaterThanOrEqual(240);
      for (const name of ['Kopírovať IBAN', 'Kopírovať meno príjemcu']) {
        expect((await page.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.screenshot({ path: info.outputPath(`support-${width}.png`), fullPage: true });
    }
    // Dark on white in both themes: what the browser paints, not only what the SVG says.
    const painted = () =>
      qr.evaluate((svg) => ({
        fills: [...svg.querySelectorAll('path')].map((path) => getComputedStyle(path).fill),
        filter: getComputedStyle(svg).filter,
      }));
    const darkOnWhite = { fills: ['rgb(255, 255, 255)', 'rgb(11, 11, 16)'], filter: 'none' };
    const background = () => page.locator('main.app-shell').evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await background();
    expect(await painted()).toEqual(darkOnWhite);
    await page.getByRole('button', { name: /vzhľad/ }).click();
    await expect.poll(background).not.toBe(before);
    expect(await painted()).toEqual(darkOnWhite);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
