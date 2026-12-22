import { expect, test } from '@playwright/test';

/**
 * DSH-011: `/navod`, the "How to use it" page for the whole site (WebKit, phone and TV size). Only `/api/config`
 * is stubbed, as on the start page; the page itself must call no endpoint (the header checks the organiser session).
 */
test.beforeEach(async ({ page }) => {
  await page.route('**/api/config', (route) => route.fulfill({ json: { turnstileSiteKey: null, sentryDsn: null } }));
});

test('DSH-011 AC1: /navod needs no login and calls no endpoint beyond the app config and the header\'s session check', async ({ page }) => {
  const calls: string[] = [];
  const errors: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith('/api/') && path !== '/api/config') calls.push(path);
  });
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/navod');
  await expect(page.getByRole('heading', { level: 1, name: 'Ako sa používa Choppa' })).toBeVisible();
  await expect(page).toHaveURL(/\/navod$/);
  // No PIN or registration key on the page: neither word appears with a value, and nothing was fetched.
  await expect(page.locator('input')).toHaveCount(0);
  // DSH-011 item 1: the steps name both PINs but no number that could be one.
  await expect(page.locator('.guide-wrap')).not.toContainText(/\d{4,8}/);
  // DSH-014 item 3: the header asks once whether an organiser is signed in.
  expect(calls).toEqual(['/api/auth/get-session']);
  expect(errors).toEqual([]);
});

test('DSH-011 AC2: four numbered walkthroughs in order: organiser (10 steps), player (7), referee (7), buffet (7), in Slovak', async ({ page }) => {
  await page.goto('/navod');
  const titles = page.getByRole('heading', { level: 2 });
  await expect(titles).toHaveText(['Organizátor', 'Hráč', 'Rozhodca', 'Bufet']);
  const steps = (id: string) => page.locator(`#${id} ol > li`);
  await expect(steps('organizator')).toHaveCount(10);
  await expect(steps('hrac')).toHaveCount(7);
  await expect(steps('rozhodca')).toHaveCount(7);
  await expect(steps('bufet')).toHaveCount(7);
  await expect(steps('organizator').first()).toContainText('Prihláste sa do administrácie e-mailom a heslom.');
  await expect(steps('organizator').last()).toContainText('vytlačte diplomy pre prvých troch');
  await expect(steps('hrac').first()).toContainText('rodič alebo zákonný zástupca');
  await expect(steps('hrac').last()).toContainText('obráťte sa na organizátora');
  await expect(steps('rozhodca').first()).toContainText('spoločný PIN a napíšte svoje meno');
  await expect(steps('rozhodca').nth(5)).toContainText('kontumácia');
  // The two PINs are shared one after the other; the player shows the QR code before playing.
  await expect(steps('organizator').nth(5)).toContainText('Dajte rozhodcom spoločný PIN.');
  await expect(steps('organizator').nth(6)).toContainText('Dajte obsluhe bufetu PIN bufetu.');
  await expect(steps('hrac').nth(4)).toContainText('Pri bufete ukážte QR kód');
  await expect(steps('hrac').nth(5)).toContainText('Hrajte');
  for (const [i, text] of ['PIN bufetu', 'v hlavičke ťuknite na Bufet', 'napíšte svoje meno', 'Naskenujte QR kód', 'potvrďte, že dostal jedlo', 'zrušte posledné potvrdenie', 'odhláste sa'].entries()) {
    await expect(steps('bufet').nth(i)).toContainText(text);
  }
  await expect(page.locator('#bufet')).toContainText('Prihlásenie do bufetu odhlási rozhodcu, preto rozhodca na tom istom telefóne najprv dokončí alebo odovzdá zápas a odhlási sa.');
  await expect(steps('rozhodca').first().locator('span').first()).toHaveText('1');
});

test('DSH-011 AC3: the start page links to /navod', async ({ page }) => {
  await page.goto('/');
  const link = page.getByRole('link', { name: 'Návod na použitie' });
  await expect(link).toHaveAttribute('href', '/navod');
  await link.click();
  await expect(page).toHaveURL(/\/navod$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Ako sa používa Choppa' })).toBeVisible();
});

test('DSH-011 AC4: the links at the top jump to each walkthrough on the same page', async ({ page }) => {
  await page.goto('/navod');
  const nav = page.getByRole('navigation', { name: 'Prejsť na návod' });
  for (const [name, id] of [['Bufet', 'bufet'], ['Rozhodca', 'rozhodca'], ['Hráč', 'hrac'], ['Organizátor', 'organizator']] as const) {
    await nav.getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`/navod#${id}$`));
    await expect(page.locator(`#${id}`).getByRole('heading', { level: 2 })).toBeInViewport();
  }
});

test('DSH-011 AC5: on a phone (390×844) the page needs no horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/navod');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
