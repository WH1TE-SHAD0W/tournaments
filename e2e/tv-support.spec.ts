import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1493: the support page in the TV rotation (SPN-013, SPN-008 item 1, DSH-007 item 4). TV project only (1920x1080,
// WebKit), against the real server and a fresh, migrated database; the rotation is stepped with Playwright's clock.
// A published example IBAN and invented recipients, never a real account.

// The web app's own libraries: one reads the code from a screenshot as a camera would, one reads the payment in it.
const web = createRequire(resolve(__dirname, '../apps/web/package.json'));
const jsQR = web('jsqr') as (
  data: Uint8ClampedArray,
  width: number,
  height: number,
) => { data: string } | null;

type Payment = { payments: Array<{ bankAccounts: Array<{ iban: string }>; beneficiary: { name: string } }> };

/** The IBAN and the recipient a bank app would fill in from the code on the screen. */
async function scanned(page: Page): Promise<{ iban: string; recipient: string }> {
  const { decode } = (await import(pathToFileURL(web.resolve('bysquare/pay')).href)) as { decode: (text: string) => Payment };
  const [payment] = decode((await decodeScreen(page))!).payments;
  return { iban: payment.bankAccounts[0].iban, recipient: payment.beneficiary.name };
}

/** The code writes names without diacritics (SPN-011 Default). */
const plain = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '');

/** Stops the page's clock, so the 20 s of the page do not run out while it is being looked at. */
const freeze = async (page: Page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));

const expect = baseExpect.configure({ timeout: 15000 });
const IBAN = 'SK3112000000198742637541';
const GROUPED = 'SK31 1200 0000 1987 4263 7541';

/** What a viewer would see cut off: a page that scrolls, the page's parts outside the room, or clipped text. */
const cutOff = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const root = document.scrollingElement ?? document.documentElement;
    if (root.scrollHeight > window.innerHeight + 1 || root.scrollWidth > window.innerWidth + 1) out.push('the page scrolls');
    const room = document.querySelector('.tv-fit')!.getBoundingClientRect();
    if (room.bottom > document.querySelector('.tv-footer')!.getBoundingClientRect().top + 1) out.push('the room runs under the footer');
    if (document.querySelector('.tv-fit')!.getAttribute('data-scale') !== '1') out.push('the page is scaled down');
    document.querySelectorAll<HTMLElement>('.tv-support > *').forEach((el) => {
      if (getComputedStyle(el).visibility === 'hidden') return;
      const r = el.getBoundingClientRect();
      const name = el.getAttribute('class') ?? el.tagName;
      if (r.left < room.left - 1 || r.right > room.right + 1 || r.top < room.top - 1 || r.bottom > room.bottom + 1) out.push(`outside the room: ${name}`);
      if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 2) out.push(`clipped: ${name}`);
    });
    return out;
  });

/** The code's side without its white margin, and how far its middle is from the screen's. */
const codeBox = (page: Page) =>
  page.getByTestId('pay-qr').evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    const modules = Number(svg.getAttribute('viewBox')!.split(' ')[2]);
    return {
      side: (Math.min(box.width, box.height) * (modules - 8)) / modules,
      square: Math.abs(box.width - box.height),
      offCentre: Math.abs((box.left + box.right) / 2 - window.innerWidth / 2),
    };
  });

/** Decodes the QR code from a screenshot of the whole TV page. */
async function decodeScreen(page: Page): Promise<string | null> {
  const png = (await page.screenshot()).toString('base64');
  const box = (await page.getByTestId('pay-qr').boundingBox())!;
  const shot = await page.evaluate(
    async ({ png, box }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const scale = image.width / window.innerWidth;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(box.width * scale);
      canvas.height = Math.round(box.height * scale);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, box.x * scale, box.y * scale, box.width * scale, box.height * scale, 0, 0, canvas.width, canvas.height);
      return { data: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data), width: canvas.width, height: canvas.height };
    },
    { png, box },
  );
  return jsQR(new Uint8ClampedArray(shot.data), shot.width, shot.height)?.data ?? null;
}

test.describe('SPN-013: the support page on the TV', () => {
  test.describe.configure({ mode: 'serial' });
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

  async function setSupport(page: Page, support: Record<string, unknown>) {
    const { web } = stack!.fixture;
    const admin = await page.context().browser()!.newContext();
    try {
      await signInAdminPage(await admin.newPage(), web);
      const res = await admin.request.patch(`${web}/api/admin/t/current/tournament`, {
        headers: { origin: web, 'x-request-id': randomUUID() },
        data: { settings: { support } },
      });
      expect(res.status(), 'support saved').toBe(200);
    } finally {
      await admin.close();
    }
  }

  /** A fresh screen, stepped past the tables and the one standings page (2 min, then 20 s). */
  async function openAfterStandings(page: Page) {
    await page.clock.install();
    await page.goto(`${stack!.fixture.web}/t/current/tv`);
    await expect(page.locator('article.tv-court-card').first()).toBeVisible();
    const main = page.locator('main.tv-mode');
    await page.clock.fastForward(125_000);
    await expect(main).toHaveAttribute('data-view', 'standings');
    await page.clock.fastForward(20_000);
    return main;
  }

  /** DSH-007 item 7: the progress block stands on the support page too, clear of the header, the title and the code. */
  async function progressMeets(page: Page): Promise<string[]> {
    await expect(page.locator('.tv-progress')).toBeVisible();
    return page.evaluate(() => {
      const own = document.querySelector('.tv-progress')!.getBoundingClientRect();
      const title = document.createRange();
      title.selectNodeContents(document.querySelector('.tv-title h1')!);
      const others: [string, DOMRect[]][] = [
        ['the header', [document.querySelector('.tv-header')!.getBoundingClientRect()]],
        ['the title', [...title.getClientRects()]],
        ['the support page', [...document.querySelectorAll('.tv-support > *')].filter((el) => getComputedStyle(el).visibility !== 'hidden').map((el) => el.getBoundingClientRect())],
      ];
      return others
        .filter(([, boxes]) => boxes.some((r) => r.left < own.right && own.left < r.right && r.top < own.bottom && own.top < r.bottom))
        .map(([name]) => name);
    });
  }

  test('SPN-013 AC1: while support is off the tables follow the standings', async ({ page }) => {
    const main = await openAfterStandings(page);
    await expect(main).toHaveAttribute('data-view', 'tables');
  });

  test('SPN-013 AC1-AC3, SPN-008 AC1, DSH-007 AC4, DSH-007 item 7: a large centred code that decodes, for 20 s, then the tables', async ({ page }, info) => {
    await setSupport(page, { enabled: true, iban: IBAN, recipient: 'Klub Príklad', text: 'Ďakujeme za podporu nášho turnaja.' });
    const main = await openAfterStandings(page);
    await expect(main).toHaveAttribute('data-view', 'support');
    await freeze(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Podpor nás');
    await expect(page.getByText('Ďakujeme za podporu nášho turnaja.')).toBeVisible();
    await expect(page.getByText('Naskenuj v bankovej aplikácii')).toBeVisible();
    await expect(page.locator('.tv-support-recipient')).toHaveText('Klub Príklad');
    await expect(page.locator('.tv-support-iban')).toHaveText(GROUPED);
    await expect.poll(() => cutOff(page)).toEqual([]);
    const code = await codeBox(page);
    expect(code.side).toBeGreaterThanOrEqual(480);
    expect(code.square).toBeLessThan(1);
    expect(code.offCentre).toBeLessThan(2);
    expect(await progressMeets(page), 'the progress block meets').toEqual([]);
    await page.screenshot({ path: info.outputPath('tv-support.png') });
    expect(await scanned(page)).toEqual({ iban: IBAN, recipient: 'Klub Priklad' });
    await page.clock.fastForward(20_000);
    await expect(main).toHaveAttribute('data-view', 'tables');
  });

  test('SPN-013 AC3: a text of two lines is shown above the code', async ({ page }, info) => {
    const text = 'Ďakujeme, že pomáhate deťom hrať stolný tenis. '.repeat(5).trim();
    await setSupport(page, { enabled: true, iban: IBAN, recipient: 'Klub Príklad', text });
    const main = await openAfterStandings(page);
    await expect(main).toHaveAttribute('data-view', 'support');
    await freeze(page);
    const line = page.locator('.tv-support-text');
    await expect(line).toBeVisible();
    expect(await line.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))).toBe(2);
    await expect.poll(() => cutOff(page)).toEqual([]);
    expect((await codeBox(page)).side).toBeGreaterThanOrEqual(480);
    await page.screenshot({ path: info.outputPath('tv-support-two-lines.png') });
  });

  for (const [what, recipient] of [
    ['a long name', 'Stolnotenisový klub mládeže a dospelých Bratislava-Petržalka, o. z.'],
    ['70 of the widest letters', 'W'.repeat(70)],
  ] as const) {
    test(`SPN-013 AC3: ${what} and the longest text clip nothing and leave the code its size`, async ({ page }, info) => {
      const text = 'Ďakujeme, že pomáhate deťom hrať stolný tenis. '.repeat(7).slice(0, 300);
      await setSupport(page, { enabled: true, iban: IBAN, recipient, text });
      const main = await openAfterStandings(page);
      await expect(main).toHaveAttribute('data-view', 'support');
      await freeze(page);
      await expect(page.locator('.tv-support-recipient')).toHaveText(recipient);
      await expect.poll(() => cutOff(page)).toEqual([]);
      expect((await codeBox(page)).side).toBeGreaterThanOrEqual(480);
      // The text is whole on at most two lines, or not shown at all.
      const shown = await page.locator('.tv-support-text').evaluate((el) =>
        getComputedStyle(el).visibility === 'hidden' || el.scrollHeight <= parseFloat(getComputedStyle(el).lineHeight) * 2 + 1,
      );
      expect(shown).toBe(true);
      await page.screenshot({ path: info.outputPath(`tv-support-${recipient.length}-${recipient[0]}.png`) });
      expect(await scanned(page)).toEqual({ iban: IBAN, recipient: plain(recipient) });
    });
  }

  test('SPN-013 AC1: switching support off removes the page without a reload', async ({ page }) => {
    await setSupport(page, { enabled: true, iban: IBAN, recipient: 'Klub Príklad', text: '' });
    const main = await openAfterStandings(page);
    await expect(main).toHaveAttribute('data-view', 'support');
    await freeze(page);
    await page.evaluate(() => void ((window as unknown as { kept: boolean }).kept = true));
    await setSupport(page, { enabled: false });
    const reread = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith('/tournament'));
    await page.clock.fastForward(60_000);
    await reread;
    // The clock stands about 205 s after the screen opened: the round with support took 160 s, so the tables have been on
    // for about 45 s, and they keep that time (DSH-007 item 8). Without support a round is 140 s.
    const views = ['tables', 'tables', 'tables', 'standings', 'tables', 'tables', 'tables', 'tables', 'tables'];
    for (const view of views) {
      await page.clock.fastForward(20_000);
      await expect(main).toHaveAttribute('data-view', view);
    }
    expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
  });
});
