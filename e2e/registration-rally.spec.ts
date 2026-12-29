import { expect, test, type Page } from '@playwright/test';

import { startSweepStack, type SweepStack } from './route-sweep';

// REG-002 (#1652): the decoration beside the form is a moving rally that never changes the box's size. The sweep stack
// runs the real server with the registration window open (#733); only Cloudflare's Turnstile script is answered locally.
let stack: SweepStack;

test.beforeAll(async () => {
  test.setTimeout(240_000);
  stack = await startSweepStack();
});

test.afterAll(async () => {
  await stack?.stop();
});

/** The size of the box now, with every animation of the decoration moved to `ms`. */
async function sizeAt(page: Page, ms: number) {
  return page.locator('.registration-graphic').evaluate((box, time) => {
    for (const animation of box.getAnimations({ subtree: true })) {
      animation.pause();
      animation.currentTime = time;
    }
    const { width, height } = box.getBoundingClientRect();
    return { width, height, scrollWidth: document.documentElement.scrollWidth };
  }, ms);
}

/** Puts the theme's class on the page's root, the way the app's theme toggle does. */
async function openIn(page: Page, theme: 'dark' | 'light') {
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: `window.turnstile = { render: function() { return 'w1'; }, reset: function() {}, remove: function() {} };` }),
  );
  await page.goto(`${stack.fixture.web}/t/current/register`);
  await expect(page.locator('.registration-graphic')).toBeVisible();
  await page.evaluate((t) => {
    document.documentElement.classList.remove('dark', 'light');
    document.documentElement.classList.add(t);
  }, theme);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`REG-002: the rally graphic, ${theme} theme`, () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('rally-theme', t), theme);
    });

    test(`REG-002: the box keeps its size through the whole loop (${theme})`, async ({ page }) => {
      await openIn(page, theme);
      const box = page.locator('.registration-graphic');
      await expect(box).toHaveAttribute('aria-hidden', 'true');
      expect(await box.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(3);
      const first = await sizeAt(page, 0);
      expect(first.height).toBe(96);
      expect(first.scrollWidth).toBeLessThanOrEqual(390);
      // The smash lands, then the ball has flown off the table.
      for (const ms of [1000, 3200, 3400]) expect(await sizeAt(page, ms)).toEqual(first);
    });

    test(`REG-002: with reduced motion nothing moves and the ball rests on the table (${theme})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await openIn(page, theme);
      const box = page.locator('.registration-graphic');
      expect(await box.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
      const ball = (await page.locator('.rally-ball').boundingBox())!;
      const table = (await page.locator('.rally-table').boundingBox())!;
      expect(ball.x).toBeGreaterThanOrEqual(table.x);
      expect(ball.x + ball.width).toBeLessThanOrEqual(table.x + table.width);
      expect(ball.y).toBeGreaterThanOrEqual(table.y);
      expect(ball.y + ball.height).toBeLessThanOrEqual(table.y + table.height);
    });
  });
}
