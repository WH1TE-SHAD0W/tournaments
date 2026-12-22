import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { logoPng } from './logo-png';
import { openRoute, setSweepRegistration, signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1393: the public card "Partneri turnaja" (SPN-007), at phone (390x844) and TV (1920x1080) size. Nothing of our own
// server is faked (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres database, and
// logos go to its in-memory file store (SPN-003 item 6), never to R2. Sponsor names and logos are synthetic.

const expect = baseExpect.configure({ timeout: 15000 });
const cardOf = (page: Page) => page.getByRole('region', { name: 'Partneri turnaja', exact: true });
const TABS = ['tables', 'matches', 'groups', 'playoffs'];

/** The card fits its page: nothing sticks out, no sideways scroll, and every link is a 44 px target. */
async function expectFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const bad = await cardOf(page).evaluate((el) => {
    const edge = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('a, li, strong, span, img'))
      .map((node) => ({ what: `${node.tagName} ${node.textContent ?? ''}`, box: node.getBoundingClientRect() }))
      .filter(({ what, box }) => box.left < edge.left || box.right > edge.right + 0.5 || (what.startsWith('A ') && box.height < 44))
      .map(({ what }) => what);
  });
  expect(bad).toEqual([]);
}

test.describe('SPN-007: the public sponsors card', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });
  const open = (page: Page, tab: string) =>
    openRoute(page, { path: tab, audience: 'public', url: () => `/t/current/${tab}` }, stack.fixture);

  test('SPN-007 AC2: a tournament without sponsors has no card', async ({ page }) => {
    const answered = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/public/t/current/sponsors');
    await open(page, 'tables');
    expect(await (await answered).json()).toEqual({ sponsors: [] });
    await expect(page.locator('h1')).not.toBeEmpty();
    await expect(cardOf(page)).toHaveCount(0);
  });

  test('SPN-007 AC1, AC3, AC4: the card ends every public tab, grouped by category, with a logo from our server', async ({ page, browser }, info) => {
    const { web } = stack.fixture;
    const admin = await browser.newContext();
    try {
      await signInAdminPage(await admin.newPage(), web);
      const add = async (data: Record<string, unknown>) => {
        const res = await admin.request.post(`${web}/api/admin/t/current/sponsors`, { headers: { origin: web, 'x-request-id': randomUUID() }, data });
        expect(res.status(), 'sponsor added').toBe(201);
        return ((await res.json()) as { id: string }).id;
      };
      await add({ name: 'Sklo Tóth', category: 'other' });
      await add({ name: 'Mäsiarstvo Horný', category: 'catering', cateringItem: 'Klobása' });
      await add({ name: 'N'.repeat(80), category: 'other', publicText: 'Najdlhší povolený názov bez medzier' });
      const id = await add({ name: 'Pekáreň Kováč', category: 'main', publicText: 'Chlieb a pečivo z Bratislavy', websiteUrl: 'https://pekaren-kovac.example/' });
      const logo = await admin.request.put(`${web}/api/admin/t/current/sponsors/${id}/logo`, {
        headers: { origin: web, 'x-request-id': randomUUID() },
        multipart: { logo: { name: 'logo.png', mimeType: 'image/png', buffer: logoPng(200, 80, 20) } },
      });
      expect(logo.status(), 'logo saved').toBe(200);
    } finally {
      await admin.close();
    }

    for (const tab of TABS) {
      const context = await browser.newContext({ viewport: page.viewportSize() });
      const visitor = await context.newPage();
      const problems = await open(visitor, tab);
      const card = cardOf(visitor);
      await expect(card.getByRole('heading', { level: 3 })).toHaveText(['Hlavný partner', 'Partner občerstvenia', 'Partneri']);
      await expect(card.locator('strong')).toHaveText(['Pekáreň Kováč', 'Mäsiarstvo Horný', 'Sklo Tóth', 'N'.repeat(80)]);
      const link = card.getByRole('link');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', 'https://pekaren-kovac.example/');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(link).toHaveAttribute('target', '_blank');
      const image = card.locator('img');
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      expect(new URL(await image.evaluate((img: HTMLImageElement) => img.src)).origin).toBe(new URL(stack.fixture.web).origin);
      await expectFits(visitor);
      await visitor.screenshot({ path: info.outputPath(`sponsors-${tab}.png`), fullPage: true });
      expect(problems).toEqual({ console: [], page: [], requests: [] });
      await context.close();
    }

    // The Hráč tab has none, also when reached from a tab that has it.
    await open(page, 'tables');
    await expect(cardOf(page)).toBeVisible();
    await page.getByRole('navigation', { name: 'Pohľady prehľadu' }).getByRole('link', { name: 'Hráč' }).click();
    await expect(page).toHaveURL(/\/player-view$/);
    await expect(cardOf(page)).toHaveCount(0);
  });

  test('SPN-007 AC1, AC5: the registration page has the card while open, on the confirmation and while closed', async ({ page }, info) => {
    await open(page, 'register');
    await expect(page.getByLabel(/Meno/).first()).toBeVisible();
    await expect(cardOf(page)).toContainText('Pekáreň Kováč');
    await expectFits(page);
    await page.screenshot({ path: info.outputPath('sponsors-register.png'), fullPage: true });

    // The page a player lands on after submitting, opened by its address: this stack has no Turnstile secret, so its
    // server refuses a submission. The form's own submit is in registration-flow.spec.ts.
    await page.goto(`${stack.fixture.web}/t/current/register/confirmation`);
    await expect(page.locator('.confirmation-shell')).toBeVisible();
    await expect(cardOf(page)).toContainText('Pekáreň Kováč');
    await expectFits(page);
    await page.screenshot({ path: info.outputPath('sponsors-confirmation.png'), fullPage: true });

    await setSweepRegistration(stack.fixture.web, 'close');
    await page.goto(`${stack.fixture.web}/t/current/register`);
    await expect(page.locator('.registration-blocked')).toBeVisible();
    await expect(cardOf(page)).toContainText('Pekáreň Kováč');
    await expectFits(page);
  });
});
