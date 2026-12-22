import { expect as baseExpect, test, type Page } from '@playwright/test';

// DSH-012 and PLT-014: the header's links of one tournament and its new routes, at phone (390x844) and TV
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

test('DSH-012 AC1, AC2: the five links sit in the header, quieter than the main tabs; on a phone they fold into "Menu"', async ({ page }, testInfo) => {
  await site(page);
  await page.goto(`/t/${ID}/tables`);
  await expect(page.getByRole('heading', { level: 1, name: 'Vianočný pohár' })).toBeVisible();
  const header = page.locator('header.topbar');
  const phone = testInfo.project.name.startsWith('phone');
  if (phone) {
    const summary = header.locator('summary[aria-label="Menu"]');
    await expect(summary).toBeVisible();
    await expect(header.getByRole('link', { name: 'Bufet' })).toBeHidden();
    expect((await summary.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await summary.click();
    for (const name of ['Turnaje', 'Návod', 'Bufet', 'Rozhodca', 'Admin']) {
      const link = header.getByRole('link', { name });
      await expect(link).toBeVisible();
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  } else {
    await expect(header.locator('summary[aria-label="Menu"]')).toBeHidden();
    const links = ['Turnaje', 'Návod', 'Bufet', 'Rozhodca', 'Admin'].map((name) => header.getByRole('link', { name }));
    for (const link of links) await expect(link).toBeVisible();
    // Before the live badge, and quieter than the main tabs: smaller type, the muted colour.
    const badge = header.locator('.event-date');
    expect((await links[4]!.boundingBox())!.x).toBeLessThan((await badge.boundingBox())!.x);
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
    if (phone) await page.locator('header.topbar summary[aria-label="Menu"]').click();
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
  await expect(page.locator(`header.player-flow-header ${phone ? 'summary[aria-label="Menu"]' : '.sign-in-links-wide'}`)).toBeVisible();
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
  const links = phone ? 'summary[aria-label="Menu"]' : '.sign-in-links-wide';
  for (const path of [`/t/${ID}/player?token=e2e_personal_token_links_01`, `/t/${ID}/referee/pin`]) {
    await page.goto(path);
    const header = page.locator('header').first();
    await expect(header.locator(links)).toBeVisible();
    await expect(header.locator('.brand')).toHaveAttribute('href', '/');
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
  if (phone) {
    // The menu closes on Escape.
    const summary = page.locator('header summary[aria-label="Menu"]');
    await summary.click();
    await expect(page.locator('header .sign-in-menu-list').getByRole('link', { name: 'Admin' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('header .sign-in-menu-list').getByRole('link', { name: 'Admin' })).toBeHidden();
  }
});

// One test, and so one fresh page, per destination: in WebKit a page.goto right after a click collides with its navigation.
for (const [name, url] of [['Turnaje', /\/turnaje$/], ['Návod', /\/navod$/], ['logo', /:\d+\/$/]] as const) {
  test(`DSH-012 AC1: "${name}" in the header leaves the tournament for the platform page`, async ({ page }, testInfo) => {
    await site(page);
    await page.route('**/api/public/tournaments', (route) => route.fulfill({ json: { tournaments: [] } }));
    await page.goto(`/t/${ID}/tables`);
    await expect(page.getByRole('heading', { level: 1, name: 'Vianočný pohár' })).toBeVisible();
    const header = page.locator('header.topbar');
    if (name === 'logo') await header.locator('.brand').click();
    else {
      if (testInfo.project.name.startsWith('phone')) await header.locator('summary[aria-label="Menu"]').click();
      await header.getByRole('link', { name }).click();
    }
    await expect(page).toHaveURL(url);
  });
}

test('DSH-012 AC2: no header overflows at any width between a phone and a desktop', async ({ page }) => {
  await site(page);
  await page.route(`**/api/public/t/${ID}/registration**`, (route) => route.fulfill({ json: { open: false } }));
  for (const path of [`/t/${ID}/tables`, `/t/${ID}/register`, `/t/${ID}/referee/pin`, `/t/${ID}/buffet`]) {
    await page.goto(path);
    const header = page.locator('header').first();
    await expect(header).toBeVisible();
    for (const width of [360, 390, 621, 768, 1024, 1199, 1200, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const row = header.locator(width < 1200 ? 'summary[aria-label="Menu"]' : '.sign-in-links-wide');
      await expect(row, `${path} at ${width}`).toBeVisible();
      expect(await overflow(page), `${path} at ${width}`).toBeLessThanOrEqual(0);
      // One row: the logo and the links share a line and nothing is drawn over anything else.
      const boxes = await header.locator(':is(a, summary, button, .event-date, .register-top-label)').filter({ visible: true }).evaluateAll((els) =>
        els.map((el) => { const b = el.getBoundingClientRect(); return { x: b.left, r: b.right, name: el.textContent ?? '' }; }).sort((a, b) => a.x - b.x));
      for (let i = 1; i < boxes.length; i += 1) expect(boxes[i]!.x, `${path} at ${width}: ${boxes[i - 1]!.name} / ${boxes[i]!.name}`).toBeGreaterThanOrEqual(boxes[i - 1]!.r - 1);
    }
  }
});
