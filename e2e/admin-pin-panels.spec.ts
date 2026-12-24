import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// ADM-004 item 11 and BUF-001 item 7 (#1264): the two PIN panels of the setup screen at phone (390x844) and TV
// (1920x1080) size. Nothing of our own server is faked (#733): the route sweep's stack runs the real server against a
// fresh, migrated Postgres database seeded with one tournament (`current`) whose referee PIN and buffet PIN are both
// set. The "no PIN set" state ("Uložiť PIN", no show button) is covered by the component test PinPanels.test.tsx; item
// 11 f (#1276, #1285: one centred column) also checks its layout here on a tournament created through the real console
// API.

const expect = baseExpect.configure({ timeout: 15000 });
const SETUP = '/admin/t/current/setup';

const panel = (page: Page, heading: string) =>
  page.locator('section.admin-setup-pin').filter({ has: page.getByRole('heading', { name: heading }) });
/**
 * ADM-004 item 11 f (#1285): each line of the action buttons, top to bottom, as its text, the gaps from the group's
 * edges (the panel's content box) to the line's first and last button, and its width. A line is the buttons whose tops
 * match within 1 px.
 */
const buttonLines = (section: Locator) =>
  section.locator('.admin-setup-pin-actions').evaluate((group) => {
    const box = group.getBoundingClientRect();
    const lines: { top: number; left: number; right: number; count: number; text: string }[] = [];
    for (const child of Array.from(group.children)) {
      const r = child.getBoundingClientRect();
      const text = (child.textContent ?? '').trim();
      const line = lines.find((l) => Math.abs(l.top - r.top) <= 1);
      if (line) Object.assign(line, { left: Math.min(line.left, r.left), right: Math.max(line.right, r.right), count: line.count + 1, text: `${line.text} ${text}` });
      else lines.push({ top: r.top, left: r.left, right: r.right, count: 1, text });
    }
    return lines
      .sort((x, y) => x.top - y.top)
      .map((l) => ({ count: l.count, text: l.text, leftGap: l.left - box.left, rightGap: box.right - l.right, width: l.right - l.left, groupWidth: box.width }));
  });
/** Item 11 f: three lines, one button each, in this order (show, generate, save), each centred within 1 px at its own width. */
const expectColumn = async (section: Locator, order: readonly RegExp[]) => {
  const lines = await buttonLines(section);
  const seen = JSON.stringify(lines);
  expect(lines.map((l) => l.count), seen).toEqual([1, 1, 1]);
  lines.forEach((line, i) => {
    expect(line.text, seen).toMatch(order[i]!);
    expect(Math.abs(line.leftGap - line.rightGap), seen).toBeLessThanOrEqual(1);
    // Default (item 11 f): each button keeps its natural width, so none fills the panel.
    expect(line.width, seen).toBeLessThan(line.groupWidth - 2);
  });
};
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

  test('ADM-004 AC11 (f), BUF-001 AC7: the action buttons stack in one centred column (show, generate, save), in both panels, PIN set and not set', async ({ page }) => {
    await signInAdminPage(page, stack.fixture.web);
    // PIN set: the seeded tournament. PIN not set: a tournament created now through the real console API (ADM-011).
    const created = await page.request.post(`${stack.fixture.web}/api/admin/tournaments`, {
      headers: { 'x-request-id': randomUUID(), origin: stack.fixture.web },
      data: { name: 'Zimný turnaj Žilina', date: '2027-01-16', venue: 'Žilina' },
    });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    for (const state of [
      { url: SETUP, status: ['PIN je nastavený. Nový PIN ho nahradí.', 'PIN bufetu je nastavený. Nový PIN ho nahradí.'], save: /^Zmeniť PIN/ },
      { url: `/admin/t/${id}/setup`, status: ['PIN zatiaľ nie je nastavený', 'PIN bufetu zatiaľ nie je nastavený'], save: /^Uložiť PIN/ },
    ]) {
      await page.goto(`${stack.fixture.web}${state.url}`);
      for (const [i, heading] of ['Spoločný PIN rozhodcov', 'Spoločný PIN bufetu'].entries()) {
        const section = panel(page, heading);
        await expect(section.getByText(state.status[i]!)).toBeVisible();
        await expect(section.getByRole('button', { name: state.save })).toBeVisible();
        await expectColumn(section, [/^Zobraziť PIN/, /^Vygenerovať PIN/, state.save]);
      }
      expect(await overflow(page)).toBeLessThanOrEqual(0);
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

  test('ADM-004 AC5, BUF-001 AC2: "Show current PIN" waits while the PIN change is saving, then shows the new PIN (#1222)', async ({ page }, testInfo) => {
    const phone = testInfo.project.name === 'phone-webkit';
    await signInAdminPage(page, stack.fixture.web);
    // A slow connection: the save reaches the real server only when the test lets it.
    let release = () => {};
    await page.route('**/api/admin/t/current/tournament', async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      await new Promise<void>((resolve) => (release = resolve));
      return route.continue();
    });
    await page.goto(`${stack.fixture.web}${SETUP}`);
    for (const kind of [
      { heading: 'Spoločný PIN rozhodcov', field: 'SPOLOČNÝ PIN ROZHODCOV', change: 'Zmeniť PIN', confirm: 'Áno, zmeniť PIN', reveal: 'Zobraziť aktuálny PIN', pin: phone ? '50917263' : '50917264' },
      { heading: 'Spoločný PIN bufetu', field: 'SPOLOČNÝ PIN BUFETU', change: 'Zmeniť PIN bufetu', confirm: 'Áno, zmeniť PIN bufetu', reveal: 'Zobraziť aktuálny PIN bufetu', pin: phone ? '60917263' : '60917264' },
    ]) {
      const section = panel(page, kind.heading);
      const change = section.getByRole('button', { name: kind.change, exact: true });
      const reveal = section.getByRole('button', { name: kind.reveal, exact: true });
      await section.getByLabel(kind.field).fill(kind.pin);
      if (phone) {
        await change.tap();
        await expect(section.getByRole('tooltip')).toBeVisible();
        await change.tap();
      } else {
        await change.click();
      }
      const sent = page.waitForRequest((req) => req.url().endsWith('/api/admin/t/current/tournament') && req.method() === 'PATCH');
      await section.getByRole('button', { name: kind.confirm, exact: true }).click();
      await sent;
      await expect(reveal).toBeDisabled();
      release();
      await expect(reveal).toBeEnabled();
      await reveal.click();
      await expect(section.locator('output')).toHaveText(kind.pin);
    }
  });
});
