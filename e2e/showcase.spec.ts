import { expect, test } from '@playwright/test';

/**
 * DSH-013: the start page `/` as a showcase in full-screen sections (WebKit, phone and TV size). Only
 * `/api/config` is stubbed, as on the other static pages; the showcase itself calls no endpoint.
 */
test.beforeEach(async ({ page }) => {
  await page.route('**/api/config', (route) => route.fulfill({ json: { turnstileSiteKey: null, sentryDsn: null } }));
});

const sections = (page: import('@playwright/test').Page) => page.locator('.showcase > section');
const currentDot = (page: import('@playwright/test').Page) => page.locator('.showcase-dot[aria-current="step"]');

test('DSH-013 AC1, AC2: / shows the seven sections in order, stays on /, and calls no endpoint', async ({ page }) => {
  const calls: string[] = [];
  const errors: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith('/api/') && path !== '/api/config') calls.push(path);
  });
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(sections(page).locator('h1, h2')).toHaveText([
    'Turnaje v stolnom tenise na jednom mieste',
    'Prihlásenie cez QR kód',
    'Skóre ťuknutím',
    'Naživo všade',
    'Od skupín po finále',
    'Celý deň pod kontrolou',
    'Pozrite sa, ako to funguje',
  ]);
  expect(calls).toEqual([]);
  expect(errors).toEqual([]);
});

test('DSH-013 AC3: the next and previous buttons and the arrow keys step through the sections', async ({ page }) => {
  await page.goto('/');
  await expect(currentDot(page)).toHaveAttribute('aria-label', /^Sekcia 1 zo 7/);
  await page.getByRole('button', { name: 'Ďalšia sekcia' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Prihlásenie cez QR kód' })).toBeInViewport();
  await expect(currentDot(page)).toHaveAttribute('aria-label', /^Sekcia 2 zo 7/);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('heading', { level: 2, name: 'Skóre ťuknutím' })).toBeInViewport();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('heading', { level: 2, name: 'Naživo všade' })).toBeInViewport();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('heading', { level: 2, name: 'Skóre ťuknutím' })).toBeInViewport();
  await page.getByRole('button', { name: 'Predchádzajúca sekcia' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Prihlásenie cez QR kód' })).toBeInViewport();
  await expect(currentDot(page)).toHaveAttribute('aria-label', /^Sekcia 2 zo 7/);
});

test('DSH-013 AC3: normal scrolling brings the next section into view and the indicator follows', async ({ page }) => {
  await page.goto('/');
  await page.locator('.showcase').evaluate((el) => el.scrollTo({ top: el.clientHeight * 3, behavior: 'instant' }));
  await expect(page.getByRole('heading', { level: 2, name: 'Naživo všade' })).toBeInViewport();
  await expect(currentDot(page)).toHaveAttribute('aria-label', /^Sekcia 4 zo 7/);
});

test('DSH-013 AC4: the buttons and the indicator are reached by keyboard and labelled', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Prechádzanie sekcií' });
  await expect(nav.getByRole('button', { name: /^Sekcia \d zo 7: / })).toHaveCount(7);
  await nav.getByRole('button', { name: 'Sekcia 6 zo 7: Celý deň pod kontrolou' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Celý deň pod kontrolou' })).toBeInViewport();
});

test('DSH-013 AC4: with prefers-reduced-motion the page moves between sections without animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.showcase')).toHaveCSS('scroll-behavior', 'auto');
  await page.getByRole('button', { name: 'Sekcia 7 zo 7: Pozrite sa, ako to funguje' }).click();
  // Without animation the jump is done at once: the closing section is in view on the next frame.
  await expect(page.getByRole('heading', { level: 2, name: 'Pozrite sa, ako to funguje' })).toBeInViewport({ timeout: 500 });
  // The live demo's pulse stands still too.
  await expect(page.locator('.showcase .live-pulse')).toHaveCSS('animation-name', 'none');
});

test('DSH-013 AC5: the closing section links to /turnaje, /navod and /admin/sign-in, and has no registration button', async ({ page }) => {
  await page.goto('/');
  const closing = sections(page).last();
  await expect(closing.getByRole('link')).toHaveCount(3);
  await expect(closing.getByRole('link', { name: 'Turnaje naživo' })).toHaveAttribute('href', '/turnaje');
  await expect(closing.getByRole('link', { name: 'Návod na použitie' })).toHaveAttribute('href', '/navod');
  await expect(closing.getByRole('link', { name: 'Pre organizátorov' })).toHaveAttribute('href', '/admin/sign-in');
  await expect(page.locator('a[href*="regist"]')).toHaveCount(0);
});

test('DSH-013 AC6: the pictures show synthetic names and no age or sex', async ({ page }) => {
  await page.goto('/');
  const text = (await page.locator('.showcase').textContent()) ?? '';
  expect(text).toContain('Lucia Szabová');
  expect(text).not.toMatch(/\d+\s*(rokov|roky)|\bvek\b|pohlavie/i);
});

test('DSH-013 AC7: no horizontal scrolling, and each section fills the viewport', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const sizes = await page.evaluate(() => ({
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    pageOverflowY: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    showcase: (document.querySelector('.showcase') as HTMLElement).getBoundingClientRect().height,
    viewport: window.innerHeight,
    sections: [...document.querySelectorAll('.showcase > section')].map((s) => ({
      height: s.getBoundingClientRect().height,
      overflow: s.scrollWidth - s.clientWidth,
    })),
  }));
  expect(sizes.pageOverflow).toBeLessThanOrEqual(0);
  // The page itself never scrolls: only the showcase does, so no section is cut off under a second scroller.
  expect(sizes.pageOverflowY).toBeLessThanOrEqual(0);
  for (const section of sizes.sections) {
    expect(section.overflow).toBeLessThanOrEqual(0);
    expect(section.height).toBeGreaterThanOrEqual(sizes.showcase - 1);
  }
  // The showcase fills the viewport below the top bar (60 px on a phone, 69 px from 621 px wide).
  expect(sizes.viewport - sizes.showcase).toBeLessThanOrEqual(69);
});

test('DSH-013 AC4: every button of the section nav is a tap target of at least 44×44 and fits the screen', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Prechádzanie sekcií' });
  await expect(nav.getByRole('button')).toHaveCount(9);
  const boxes = await nav.getByRole('button').evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes).toHaveLength(9);
  const width = page.viewportSize()!.width;
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(width);
  }
});

test('DSH-013 AC2: the hero carries the app\'s name and logo', async ({ page }) => {
  await page.goto('/');
  const hero = sections(page).first();
  await expect(hero.locator('.showcase-brand')).toHaveText('RALLY.');
  await expect(hero.locator('.showcase-brand .brand-mark')).toBeVisible();
});

test('DSH-013 AC6: the demo pictures are hidden from screen readers; the text beside them carries the meaning', async ({ page }) => {
  await page.goto('/');
  const demos = page.locator('.showcase-demo, .showcase-bracket');
  await expect(demos).toHaveCount(6);
  for (const demo of await demos.all()) {
    expect(await demo.locator('xpath=ancestor-or-self::*[@aria-hidden="true"]').count()).toBeGreaterThanOrEqual(1);
  }
  // Role queries skip aria-hidden content: the admin demo's list is not in the accessibility tree.
  await expect(page.getByRole('region', { name: 'Čo Rally robí' }).getByRole('listitem')).toHaveCount(0);
});
