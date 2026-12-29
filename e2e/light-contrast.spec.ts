import { expect as baseExpect, test, type Page } from '@playwright/test';
import { SWEEP_ROUTES, openRoute, startSweepStack, type SweepStack } from './route-sweep';

// PLT-012 (#1713): in the light theme every text on the referee, control-room and registration screens reaches 4.5:1
// against what is painted behind it (web rule 4). Measured on the real screens (the route sweep's server, #733), with
// gradients counted at their worst stop.

const expect = baseExpect.configure({ timeout: 15000 });

/** Every visible text below 4.5:1. Left out: the logo's word, disabled controls and what is hidden from sight. */
const lowContrast = (page: Page) =>
  page.evaluate(() => {
    type Rgba = [number, number, number, number];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const parse = (colour: string): Rgba => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const over = (top: Rgba, under: Rgba): Rgba =>
      [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Rgba;
    const lum = (c: Rgba) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: Rgba, b: Rgba) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    /** The colours that can lie behind the element's text. */
    const backgrounds = (el: Element): Rgba[] => {
      const style = getComputedStyle(el);
      const own = parse(style.backgroundColor);
      const stops = style.backgroundImage.match(/(?:rgba?|color|oklab|oklch|color-mix)\([^()]*\)|#[0-9a-f]{3,8}/gi)?.map(parse) ?? [];
      const below = own[3] >= 1 ? [own] : (el.parentElement ? backgrounds(el.parentElement) : [[255, 255, 255, 1] as Rgba]).map((b) => over(own, b));
      return stops.length ? below.flatMap((b) => stops.map((s) => over(s, b))) : below;
    };
    const found = new Set<string>();
    let texts = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement!;
      const text = walker.currentNode.textContent!.trim();
      if (!text || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (el.closest('.brand, :disabled, [aria-disabled="true"], script, style')) continue;
      const box = el.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      texts += 1;
      let alpha = 1;
      for (let e: Element | null = el; e; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
      const colour = parse(getComputedStyle(el).color);
      colour[3] *= alpha;
      const worst = Math.min(...backgrounds(el).map((b) => ratio(over(colour, b), b)));
      if (worst < 4.5) found.add(`${worst.toFixed(2)} <${el.tagName.toLowerCase()} class="${el.className}"> in "${el.parentElement?.className}": ${text.slice(0, 40)}`);
    }
    return { texts, low: [...found] };
  });

async function expectReadable(page: Page, where: string) {
  // Colours fade in after a hover or a change of the theme.
  await page.waitForTimeout(400);
  const { texts, low } = await lowContrast(page);
  expect(texts, `${where}: texts measured`).toBeGreaterThanOrEqual(2);
  expect.soft(low, where).toEqual([]);
}

test.describe('PLT-012: small text on the light theme', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rally-theme', 'light'));
  });

  const open = async (page: Page, path: string) => {
    await openRoute(page, SWEEP_ROUTES.find((r) => r.path === path)!, stack.fixture);
    await expect(page.locator('html')).toHaveClass('light');
  };

  test('PLT-012: the registration form, its errors and the confirmation reach 4.5:1', async ({ page }) => {
    await open(page, '/t/$tournamentId/register');
    await expectReadable(page, 'form');
    await page.locator('.registration-submit').click();
    await expect(page.locator('.field-error').first()).toBeVisible();
    await expectReadable(page, 'form with errors');
    await page.goto(`${stack.fixture.web}/t/current/player?token=nie-je-platny`);
    await expect(page.locator('.registration-blocked h1')).toBeVisible();
    await expect(page.locator('header .theme-button')).toBeVisible();
    await expectReadable(page, 'link not valid');
    await open(page, '/t/$tournamentId/register/confirmation');
    await expectReadable(page, 'confirmation');
  });

  test('PLT-012: the referee\'s PIN screen, list and scoring screen reach 4.5:1', async ({ page }) => {
    await open(page, '/t/$tournamentId/referee/pin');
    await expectReadable(page, 'PIN');
    await open(page, '/t/$tournamentId/referee');
    await expect(page.locator('.ref-table-queue-label').first()).toBeVisible();
    await expectReadable(page, 'list');
    await open(page, '/t/$tournamentId/referee/match/$id');
    await expect(page.locator('.ref-score-player').first()).toBeVisible();
    await expectReadable(page, 'scoring');
    for (const name of [/^Oddychový čas: /, 'Zaznamenať odstúpenie']) {
      await page.getByRole('button', { name, exact: true }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectReadable(page, `scoring, dialog ${name}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await page.context().setOffline(true);
    await expect(page.locator('header .ref-offline-badge')).toBeVisible();
    await expectReadable(page, 'scoring, offline');
    await page.context().setOffline(false);
  });

  test('PLT-012: the control room reaches 4.5:1', async ({ page }) => {
    await open(page, '/admin/t/$tournamentId/control');
    await expect(page.locator('.admin-floor-card').first()).toBeVisible();
    await expectReadable(page, 'control room');
    await page.getByRole('button', { name: 'Prevziať zápas', exact: true }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectReadable(page, 'control room, takeover dialog');
    for (const button of await page.getByRole('dialog').getByRole('button').all()) {
      await button.hover();
      await expectReadable(page, 'control room, takeover dialog, a button under the pointer');
    }
  });
});
