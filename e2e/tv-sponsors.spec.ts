import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { logoPng } from './logo-png';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1394: the sponsors page in the TV rotation (SPN-008, DSH-007 item 4). TV project only (1920x1080, WebKit). Nothing of
// our own server is faked (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres
// database, and logos go to its in-memory file store (SPN-003 item 6), never to R2. The rotation is stepped with
// Playwright's clock. Sponsor names and logos are synthetic.

const expect = baseExpect.configure({ timeout: 15000 });
/** 120 characters, the longest text (SPN-002 item 3). */
const LONG_TEXT = 'Už tridsať rokov staviame telocvične a športové haly a podporujeme stolný tenis na školách v Bratislave aj v jej okolí.'.padEnd(120, '!');
const longName = (i: number) => `${i}. stavebná a obchodná spoločnosť Kováč a synovia, spol. s r. o., Bratislava`;
const BASE = '/api/admin/t/current/sponsors';

/** What a viewer would see cut off: a page that scrolls, a card outside the room, or text wider or taller than its card. */
const cutOff = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const root = document.scrollingElement ?? document.documentElement;
    if (root.scrollHeight > window.innerHeight + 1 || root.scrollWidth > window.innerWidth + 1) out.push('the page scrolls');
    const inside = (el: Element, box: DOMRect) => {
      const r = el.getBoundingClientRect();
      return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    };
    const room = document.querySelector('.tv-fit')!.getBoundingClientRect();
    if (room.bottom > document.querySelector('.tv-footer')!.getBoundingClientRect().top + 1) out.push('the room runs under the footer');
    document.querySelectorAll('.tv-sponsors h2, .tv-sponsor-card').forEach((el) => {
      if (!inside(el, room)) out.push(`cut off: ${el.textContent}`);
    });
    document.querySelectorAll('.tv-sponsor-card').forEach((card) => {
      const box = card.getBoundingClientRect();
      if (Array.from(card.querySelectorAll('.tv-sponsor-logo, img, strong, span')).some((el) => el.getClientRects().length > 0 && !inside(el, box))) out.push(`overflows its card: ${card.textContent}`);
    });
    return out;
  });

/** The height of each card's logo panel as drawn, as a share of the screen. */
const logoShares = (page: Page) =>
  page.locator('.tv-sponsor-logo').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height / window.innerHeight));

/** Each look in each theme, on a screen already showing the sponsors. */
async function everyLook(page: Page, check: (name: string) => Promise<void>) {
  for (const look of ['standard', 'projector']) {
    for (const theme of ['dark', 'light']) {
      await page.addInitScript(([l, t]) => {
        localStorage.setItem('tv-look:current', l!);
        localStorage.setItem('rally-theme', t!);
      }, [look, theme]);
      await openAfterStandings(page, new URL(page.url()).origin);
      await expect(page.locator('main.tv-mode')).toHaveAttribute('data-view', 'sponsors');
      // The look and theme under test are really the ones drawn.
      await expect(page.locator('main.tv-projector')).toHaveCount(look === 'projector' ? 1 : 0);
      await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('light') || document.documentElement.dataset.theme === 'light')).toBe(theme === 'light');
      await expect.poll(() => cutOff(page)).toEqual([]);
      await check(`${look}-${theme}`);
    }
  }
}

/** A fresh screen, stepped to just after the last standings page (one locked group: 2 min of tables, then 20 s). */
async function openAfterStandings(page: Page, web: string) {
  await page.clock.install();
  const answered = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/public/t/current/sponsors');
  await page.goto(`${web}/t/current/tv`);
  await answered;
  await expect(page.locator('article.tv-court-card, .tv-wall-card').first()).toBeVisible();
  const main = page.locator('main.tv-mode');
  await page.clock.fastForward(125_000);
  await expect(main).toHaveAttribute('data-view', 'standings');
  await page.clock.fastForward(20_000);
  return main;
}

test.describe('SPN-008: the sponsors page on the TV', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'tv-webkit', 'TV size only');
  });
  let stack: SweepStack | null = null;
  test.beforeAll(async () => {
    if (test.info().project.name !== 'tv-webkit') return;
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });

  async function add(page: Page, web: string, sponsor: Record<string, unknown>, logo?: Buffer): Promise<string> {
    const headers = () => ({ origin: web, 'x-request-id': randomUUID() });
    const request = page.context().request;
    const res = await request.post(`${web}${BASE}`, { headers: headers(), data: sponsor });
    expect(res.status(), 'sponsor added').toBe(201);
    const { id } = (await res.json()) as { id: string };
    if (!logo) return id;
    const saved = await request.put(`${web}${BASE}/${id}/logo`, { headers: headers(), multipart: { logo: { name: 'logo.png', mimeType: 'image/png', buffer: logo } } });
    expect(saved.status(), 'logo saved').toBe(200);
    return id;
  }

  async function remove(page: Page, web: string, ids: string[]) {
    for (const id of ids) {
      const gone = await page.context().request.delete(`${web}${BASE}/${id}`, { headers: { origin: web, 'x-request-id': randomUUID() } });
      expect(gone.status(), 'sponsor deleted').toBe(200);
    }
  }

  test('SPN-008 AC3: without sponsors the tables follow the standings', async ({ page }) => {
    const main = await openAfterStandings(page, stack!.fixture.web);
    await expect(main).toHaveAttribute('data-view', 'tables');
  });

  test('SPN-008 AC2, DSH-007 AC1: two sponsors are two large cards side by side, logo first, in both looks and themes', async ({ page }, info) => {
    test.setTimeout(120_000);
    const { web } = stack!.fixture;
    await signInAdminPage(page, web);
    const ids = [
      await add(page, web, { name: 'Mäsiarstvo Horný', category: 'catering', cateringItem: 'Klobása', publicText: 'Domáce mäsové špeciality · Občerstvenie turnaja' }, logoPng(160, 30, 30)),
      await add(page, web, { name: 'Pekáreň Kováč', category: 'catering', cateringItem: 'Hot dog' }, logoPng(30, 120, 80)),
    ];
    await openAfterStandings(page, web);
    await everyLook(page, async (name) => {
      const boxes = await page.locator('.tv-sponsor-card').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
      expect(boxes[0]!.top).toBe(boxes[1]!.top);
      expect(boxes[0]!.width).toBeGreaterThan(1920 * 0.4);
      const shares = await logoShares(page);
      expect(shares).toHaveLength(2);
      for (const share of shares) expect(share).toBeGreaterThanOrEqual(0.35);
      await expect(page.getByText('Domáce mäsové špeciality · Občerstvenie turnaja')).toBeVisible();
      await page.screenshot({ path: info.outputPath(`tv-sponsors-2-${name}.png`) });
    });
    await remove(page, web, ids);
  });

  test('SPN-008 AC2, DSH-007 AC1: six sponsors with the longest texts still read large', async ({ page }, info) => {
    const { web } = stack!.fixture;
    await signInAdminPage(page, web);
    const ids: string[] = [];
    for (const category of ['main', 'main', 'media', 'media', 'other', 'other']) ids.push(await add(page, web, { name: longName(1), category, publicText: LONG_TEXT }, logoPng(90, 90, 160)));
    const main = await openAfterStandings(page, web);
    await expect(main).toHaveAttribute('data-view', 'sponsors');
    await expect(page.locator('.tv-sponsor-card')).toHaveCount(6);
    await expect.poll(() => cutOff(page)).toEqual([]);
    // The text as drawn, after TvFit's scale: at least 14 px on the 1080 px screen.
    const drawn = await page.locator('.tv-sponsor-card span').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize) * Number(el.closest('.tv-fit')!.getAttribute('data-scale')));
    expect(drawn).toBeGreaterThanOrEqual(14);
    await page.screenshot({ path: info.outputPath('tv-sponsors-long.png') });
    await remove(page, web, ids);
  });

  test('SPN-008 AC1, AC2, AC4: a few sponsors show large for 20 s with their logos, then the tables come back', async ({ page }, info) => {
    const { web } = stack!.fixture;
    await signInAdminPage(page, web);
    await add(page, web, { name: 'Kováčska dielňa', category: 'main', publicText: 'Kujeme od roku 1990', websiteUrl: 'https://kovacska-dielna.example/' }, logoPng(200, 80, 20));
    await add(page, web, { name: 'Pekáreň Kováč', category: 'catering', cateringItem: 'Hot dog' }, logoPng(30, 120, 80));
    await add(page, web, { name: 'Mäsiarstvo Horný', category: 'catering', cateringItem: 'Klobása' });
    const main = await openAfterStandings(page, web);
    await expect(main).toHaveAttribute('data-view', 'sponsors');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Partneri turnaja');
      // DSH-007 AC7: the progress block stands on the sponsors view too.
      await expect(page.locator('.tv-progress')).toBeVisible();
    await expect(page.locator('.tv-sponsors h2')).toHaveText(['Hlavný partner', 'Partneri občerstvenia']);
    await expect(page.locator('.tv-sponsors a')).toHaveCount(0);
    const images = page.locator('.tv-sponsors img');
    await expect(images).toHaveCount(2);
    await expect.poll(() => images.evaluateAll((all) => all.every((img) => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
    expect(await cutOff(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('tv-sponsors-few.png') });
    await page.clock.fastForward(20_000);
    await expect(main).toHaveAttribute('data-view', 'tables');
  });

  // The three above and these make 12, a middle size with ordinary texts; then 24, the rest with the longest name and
  // text. One test each: a browser may keep the list for a minute (SPN-004 item 3), and every test has a fresh one.
  for (const { from, to, name, publicText } of [
    { from: 4, to: 12, name: (i: number) => `Sponzor ${i}`, publicText: 'Podporujeme stolný tenis' },
    { from: 13, to: 24, name: (i: number) => (i === 24 ? 'N'.repeat(80) : longName(i)), publicText: LONG_TEXT },
  ]) {
    test(`SPN-008 AC2: ${to} sponsors over all categories fit one page`, async ({ page }, info) => {
      const { web } = stack!.fixture;
      await signInAdminPage(page, web);
      for (let i = from; i <= to; i += 1) {
        await add(page, web, { name: name(i), category: ['media', 'other', 'main'][i % 3], publicText }, logoPng(20 + i * 8, 90, 160));
      }
      const main = await openAfterStandings(page, web);
      await expect(main).toHaveAttribute('data-view', 'sponsors');
      await expect(page.locator('.tv-sponsor-card')).toHaveCount(to);
      await expect(page.locator('.tv-sponsors h2')).toHaveText(['Hlavní partneri', 'Partneri občerstvenia', 'Mediálni partneri', 'Partneri']);
      await expect.poll(() => cutOff(page)).toEqual([]);
      await page.screenshot({ path: info.outputPath(`tv-sponsors-${to}.png`) });
      if (to === 24) await everyLook(page, async (look) => { await page.screenshot({ path: info.outputPath(`tv-sponsors-24-${look}.png`) }); });
    });
  }
});
