import { expect as baseExpect, test, type Page } from '@playwright/test';

// DSH-012 and PLT-014: the header's sign-in links of one tournament and its new routes, at phone (390x844) and TV
// (1920x1080) size. Every read is a route mock; names are synthetic (docs/05-slovak.md).

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

const ID = 'pohar2026a';

async function site(page: Page) {
  await page.route('**/api/config', (route) => route.fulfill({ json: { turnstileSiteKey: null, sentryDsn: null } }));
  await page.route(`**/api/public/tournaments/${ID}`, (route) =>
    route.fulfill({ json: { id: ID, name: 'Vianočný pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Running' } }),
  );
  await page.route(`**/api/public/t/${ID}/tournament`, (route) =>
    route.fulfill({ json: { name: 'Vianočný pohár', venue: 'Bratislava', date: '2026-12-29', divisions: [] } }),
  );
  await page.route(new RegExp(`/api/public/t/${ID}/tables(\\?|$)`), (route) => route.fulfill({ json: { tables: [] } }));
  // The admin console's session check: signed out.
  await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: null }));
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('DSH-012 AC1, AC2: the three links sit in the header, quieter than the main tabs; on a phone they fold into "Prihlásenie"', async ({ page }, testInfo) => {
  await site(page);
  await page.goto(`/t/${ID}/tables`);
  await expect(page.getByRole('heading', { level: 1, name: 'Vianočný pohár' })).toBeVisible();
  const header = page.locator('header.topbar');
  const phone = testInfo.project.name.startsWith('phone');
  if (phone) {
    const summary = header.locator('summary[aria-label="Prihlásenie"]');
    await expect(summary).toBeVisible();
    await expect(header.getByRole('link', { name: 'Bufet' })).toBeHidden();
    expect((await summary.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await summary.click();
    for (const name of ['Bufet', 'Rozhodca', 'Admin']) {
      const link = header.getByRole('link', { name });
      await expect(link).toBeVisible();
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  } else {
    await expect(header.locator('summary[aria-label="Prihlásenie"]')).toBeHidden();
    const links = ['Bufet', 'Rozhodca', 'Admin'].map((name) => header.getByRole('link', { name }));
    for (const link of links) await expect(link).toBeVisible();
    // Before the live badge, and quieter than the main tabs: smaller type, the muted colour.
    const badge = header.locator('.event-date');
    expect((await links[2]!.boundingBox())!.x).toBeLessThan((await badge.boundingBox())!.x);
    const style = (el: Element) => ({ size: parseFloat(getComputedStyle(el).fontSize), color: getComputedStyle(el).color });
    const quiet = await links[0]!.evaluate(style);
    const tab = await header.getByRole('link', { name: 'Živý prehľad' }).first().evaluate(style);
    expect(quiet.size).toBeLessThan(tab.size);
  }
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('DSH-012 AC1, PLT-014 AC1: "Bufet" opens the buffet page and "Admin" the admin sign-in with this tournament chosen', async ({ page }, testInfo) => {
  await site(page);
  const phone = testInfo.project.name.startsWith('phone');
  const open = async (name: string) => {
    await page.goto(`/t/${ID}/tables`);
    await expect(page.getByRole('heading', { level: 1, name: 'Vianočný pohár' })).toBeVisible();
    if (phone) await page.locator('header.topbar summary[aria-label="Prihlásenie"]').click();
    await page.locator('header.topbar').getByRole('link', { name }).click();
  };
  await open('Bufet');
  await expect(page).toHaveURL(new RegExp(`/t/${ID}/buffet$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await open('Admin');
  await expect(page).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin%2Ft%2Fpohar2026a%2Fsetup$/);
});

test('DSH-012 AC2: the registration page header keeps the links and does not scroll sideways', async ({ page }, testInfo) => {
  await site(page);
  await page.route(`**/api/public/t/${ID}/registration**`, (route) => route.fulfill({ json: { open: false } }));
  await page.goto(`/t/${ID}/register`);
  await expect(page.locator('header.player-flow-header')).toBeVisible();
  // One of the two forms is shown: the menu on a phone, the row of links on the TV.
  const phone = testInfo.project.name.startsWith('phone');
  await expect(page.locator(`header.player-flow-header ${phone ? 'summary[aria-label="Prihlásenie"]' : '.sign-in-links-wide'}`)).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('DSH-012 AC2: the player page and the referee PIN page keep the links and do not scroll sideways', async ({ page }, testInfo) => {
  await site(page);
  await page.route(/\/api\/(public\/t\/[^/]+\/)?player\?/, (route) =>
    route.fulfill({
      json: {
        player: { id: 'p-self', name: 'Jakub Kováč', withdrawn: false },
        division: null, group: null, matches: [], nextMatch: null, called: null,
      },
    }),
  );
  const phone = testInfo.project.name.startsWith('phone');
  const links = phone ? 'summary[aria-label="Prihlásenie"]' : '.sign-in-links-wide';
  for (const path of [`/t/${ID}/player?token=e2e_personal_token_links_01`, `/t/${ID}/referee/pin`]) {
    await page.goto(path);
    const header = page.locator('header').first();
    await expect(header.locator(links)).toBeVisible();
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
  if (phone) {
    // The menu closes on Escape.
    const summary = page.locator('header summary[aria-label="Prihlásenie"]');
    await summary.click();
    await expect(page.locator('header .sign-in-menu-list').getByRole('link', { name: 'Admin' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('header .sign-in-menu-list').getByRole('link', { name: 'Admin' })).toBeHidden();
  }
});
