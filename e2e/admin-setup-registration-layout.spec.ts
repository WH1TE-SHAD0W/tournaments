import { expect as baseExpect, test, type Locator } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1329 (layout and typography only; no spec line covers it): the Nastavenie registrácie panel on the setup screen. The cap
// input is narrow with its hint to its right on the TV/desktop size; every checkbox is the same size, on the left, with its
// label on the same line; the control labels use the row-label font of the match format table ("Skupinová fáza"), and the
// hints keep their font. At 390x844 nothing overflows. Nothing of our own server is faked (#733): the route sweep's stack
// runs the real server against a fresh, migrated Postgres database seeded with one tournament (`current`).

const expect = baseExpect.configure({ timeout: 15000 });
const SETUP = '/admin/t/current/setup';

const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not rendered');
  return found;
};
const font = (locator: Locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      family: style.fontFamily,
      size: style.fontSize,
      weight: style.fontWeight,
      color: style.color,
    };
  });

test.describe('registration settings layout', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('#1329 (layout of REG-005 and REG-002 controls): narrow cap with its hint beside it, left checkboxes of one size, the row-label font', async ({
    page,
  }, testInfo) => {
    const phone = testInfo.project.name === 'phone-webkit';
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${SETUP}`);
    const panel = page.locator('section.admin-panel[aria-label="Nastavenie registrácie"]');
    await expect(panel).toBeVisible();
    await panel.scrollIntoViewIfNeeded();

    // Item 1: a narrow cap input; its hint on the same line to its right (on the phone it may wrap under the input).
    const cap = panel.locator('#setup-reg-cap');
    const capHint = panel.locator('#setup-reg-cap-hint');
    const capBox = await box(cap);
    const hintBox = await box(capHint);
    expect(capBox.width).toBeLessThanOrEqual(120);
    if (!phone) {
      expect(hintBox.x).toBeGreaterThan(capBox.x + capBox.width);
      expect(hintBox.y).toBeLessThan(capBox.y + capBox.height);
      expect(hintBox.y + hintBox.height).toBeGreaterThan(capBox.y);
    }

    // Items 2 to 4: every checkbox the same size, on the left of its label, the label on the same line.
    const names = [
      'Čakacia listina, keď je limit naplnený',
      'Schvaľovať nových hráčov',
      'Telefónne číslo',
      'E-mail',
    ];
    const boxes = panel.locator('input[type="checkbox"]');
    await expect(boxes).toHaveCount(names.length);
    const first = await box(boxes.first());
    for (const [index, name] of names.entries()) {
      const checkbox = boxes.nth(index);
      const checkboxBox = await box(checkbox);
      expect(checkboxBox.width).toBeCloseTo(first.width, 0);
      expect(checkboxBox.height).toBeCloseTo(first.height, 0);
      expect(checkboxBox.x).toBeCloseTo(first.x, 0);
      const label = panel.locator('.admin-setup-reg-check .admin-setup-reg-label', {
        hasText: name,
      });
      const labelBox = await box(label);
      expect(labelBox.x).toBeGreaterThanOrEqual(checkboxBox.x + checkboxBox.width);
      const middle = labelBox.y + Math.min(labelBox.height, 20) / 2;
      expect(middle).toBeGreaterThan(checkboxBox.y);
      expect(middle).toBeLessThan(checkboxBox.y + checkboxBox.height);
    }
    // The explanation stays under its label.
    const waitlistLabel = await box(panel.locator('.admin-setup-reg-label', { hasText: names[0] }));
    const waitlistHint = await box(panel.locator('#setup-reg-waitlist-hint'));
    expect(waitlistHint.y).toBeGreaterThanOrEqual(waitlistLabel.y + waitlistLabel.height - 1);

    // Item 5: the control labels use the match format table's row-label font; the hints keep theirs.
    const rowLabel = await font(
      page
        .locator(
          'section.admin-setup-formats[aria-label="Počet setov v zápasoch"] .admin-best-of-table tbody th',
        )
        .first(),
    );
    const labels = panel.locator('.admin-setup-reg-label');
    await expect(labels).toHaveCount(6);
    for (let index = 0; index < 6; index += 1)
      expect(await font(labels.nth(index))).toEqual(rowLabel);
    const hintFont = await font(capHint);
    expect(hintFont.size).toBe('13px');
    expect(hintFont.weight).toBe('500');

    // Nothing in the panel overflows it, and the page has no sideways scroll.
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
});
