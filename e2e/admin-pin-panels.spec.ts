import { expect as baseExpect, test, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// ADM-004 item 11 and BUF-001 item 7 (#1264): the two PIN panels of the setup screen at phone (390x844) and TV
// (1920x1080) size. Nothing of our own server is faked (#733): the route sweep's stack runs the real server against a
// fresh, migrated Postgres database seeded with one tournament (`current`) whose referee PIN and buffet PIN are both
// set. The "no PIN set" state ("Uložiť PIN", no show button) is covered by the component test PinPanels.test.tsx.

const expect = baseExpect.configure({ timeout: 15000 });
const SETUP = '/admin/t/current/setup';

const panel = (page: Page, heading: string) =>
  page.locator('section.admin-setup-pin').filter({ has: page.getByRole('heading', { name: heading }) });
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('PIN panels on the setup screen', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-004 AC11 (a, b), BUF-001 AC7: the panels sit side by side on a wide screen and stack referee-first on the phone; the status line is 23 px under the heading', async ({ page }, testInfo) => {
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${SETUP}`);
    const referee = panel(page, 'Spoločný PIN rozhodcov');
    const buffet = panel(page, 'Spoločný PIN bufetu');
    await expect(referee.getByText('PIN je nastavený. Nový PIN ho nahradí.')).toBeVisible();
    await expect(buffet.getByText('PIN bufetu je nastavený. Nový PIN ho nahradí.')).toBeVisible();
    const [r, b] = [(await referee.boundingBox())!, (await buffet.boundingBox())!];
    if (testInfo.project.name === 'phone-webkit') {
      expect(Math.abs(r.x - b.x)).toBeLessThanOrEqual(1);
      expect(b.y).toBeGreaterThanOrEqual(r.y + r.height);
    } else {
      expect(Math.abs(r.y - b.y)).toBeLessThanOrEqual(1);
      expect(b.x).toBeGreaterThanOrEqual(r.x + r.width);
    }
    for (const [section, status] of [
      [referee, 'PIN je nastavený. Nový PIN ho nahradí.'],
      [buffet, 'PIN bufetu je nastavený. Nový PIN ho nahradí.'],
    ] as const) {
      const heading = (await section.locator('.admin-panel-heading').boundingBox())!;
      const line = (await section.getByText(status).boundingBox())!;
      expect(Math.round(line.y - (heading.y + heading.height))).toBe(23);
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('ADM-004 AC11 (c, d, e), BUF-001 AC7: with a PIN set the buttons read "Zmeniť PIN", there is no warning box, and the warning is a popup (hover and focus on TV, first tap on the phone)', async ({ page }, testInfo) => {
    const phone = testInfo.project.name === 'phone-webkit';
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${SETUP}`);
    for (const kind of [
      { heading: 'Spoločný PIN rozhodcov', field: 'SPOLOČNÝ PIN ROZHODCOV', change: 'Zmeniť PIN', reveal: 'Zobraziť aktuálny PIN', warning: 'Zmena PIN-u odhlási všetkých rozhodcov naraz' },
      { heading: 'Spoločný PIN bufetu', field: 'SPOLOČNÝ PIN BUFETU', change: 'Zmeniť PIN bufetu', reveal: 'Zobraziť aktuálny PIN bufetu', warning: 'Zmena PIN-u odhlási celú obsluhu bufetu naraz' },
    ]) {
      const section = panel(page, kind.heading);
      await expect(section.getByRole('button', { name: kind.reveal, exact: true })).toBeVisible();
      await expect(section.getByRole('button', { name: /^Uložiť PIN/ })).toHaveCount(0);
      const change = section.getByRole('button', { name: kind.change, exact: true });
      await expect(change).toBeVisible();
      const tip = section.getByRole('tooltip');
      await expect(tip).toBeHidden();
      await expect(section.getByText(kind.warning)).toBeHidden();
      await section.getByLabel(kind.field).fill('51830276');
      if (phone) {
        expect((await change.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await change.tap();
        await expect(tip).toBeVisible();
        await expect(tip).toContainText(kind.warning);
        await expect(section.getByText('Naozaj zmeniť PIN?')).toHaveCount(0);
        expect(await overflow(page)).toBeLessThanOrEqual(0);
        // A tap outside closes it.
        await section.getByRole('heading', { name: kind.heading }).tap();
        await expect(tip).toBeHidden();
      } else {
        await change.hover();
        await expect(tip).toBeVisible();
        await expect(tip).toContainText(kind.warning);
        await page.mouse.move(0, 0);
        await expect(tip).toBeHidden();
        await change.focus();
        await expect(tip).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(tip).toBeHidden();
      }
      await section.getByLabel(kind.field).fill('');
    }
  });

  test('BUF-001 AC7, ADM-004 AC11 Default: a change of the buffet PIN goes through the popup (phone: first tap) and the confirmation question, and the real server saves it', async ({ page }, testInfo) => {
    const phone = testInfo.project.name === 'phone-webkit';
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${SETUP}`);
    const section = panel(page, 'Spoločný PIN bufetu');
    const change = section.getByRole('button', { name: 'Zmeniť PIN bufetu', exact: true });
    await section.getByLabel('SPOLOČNÝ PIN BUFETU').fill(phone ? '40817263' : '40817264');
    if (phone) {
      await change.tap();
      await expect(section.getByRole('tooltip')).toBeVisible();
      await change.tap();
    } else {
      await change.click();
    }
    await expect(section.getByText(/Naozaj zmeniť PIN\?/)).toBeVisible();
    const saved = page.waitForResponse((res) => res.url().endsWith('/api/admin/t/current/tournament') && res.request().method() === 'PATCH');
    await section.getByRole('button', { name: 'Áno, zmeniť PIN bufetu', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(/PIN je zmenený\. Celá obsluha bufetu bola odhlásená/)).toBeVisible();
  });
});
