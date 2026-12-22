import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Browser } from '@playwright/test';
import { logoPng } from './logo-png';
import { signInAdminPage, signInBuffetPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// #1395: the thank-you in the QR card's place after a serving (SPN-010, SPN-009 item 4). Nothing of our own server is
// faked (#733): the route sweep's stack runs the real server; the buffet confirms and undoes through its real routes.

const expect = baseExpect.configure({ timeout: 15000 });

test.describe('SPN-010: the thank-you on the player page', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });

  const headers = () => ({ origin: stack.fixture.web, 'x-request-id': randomUUID() });

  /** The buffet's own browser, signed in: serves and undoes the player who holds the personal link. */
  async function buffet(browser: Browser) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const { web } = stack.fixture;
    await signInBuffetPage(page, web);
    await page.goto(`${web}/t/current/buffet`);
    const name = SWEEP_PLAYER_NAMES[0]!;
    await page.getByRole('button', { name: `Otvoriť: ${name}` }).click();
    const dialog = page.getByRole('dialog', { name });
    return {
      serve: async () => {
        const answer = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/api/buffet/t/current/players/'));
        await dialog.getByRole('button', { name: /Potvrdiť (ďalšie )?jedlo/ }).click();
        expect((await answer).status()).toBe(200);
      },
      undo: async () => {
        await dialog.getByRole('button', { name: 'Zrušiť posledné potvrdenie' }).click();
        const answer = page.waitForResponse((res) => res.request().method() === 'DELETE');
        await dialog.getByRole('button', { name: 'Áno, zrušiť' }).click();
        expect((await answer).status()).toBe(200);
      },
      close: () => context.close(),
    };
  }

  async function addSponsor(request: APIRequestContext, data: Record<string, unknown>, logo?: Buffer) {
    const base = `${stack.fixture.web}/api/admin/t/current/sponsors`;
    const res = await request.post(base, { headers: headers(), data });
    expect(res.status(), 'sponsor added').toBe(201);
    if (!logo) return;
    const { id } = (await res.json()) as { id: string };
    const saved = await request.put(`${base}/${id}/logo`, { headers: headers(), multipart: { logo: { name: 'logo.png', mimeType: 'image/png', buffer: logo } } });
    expect(saved.status(), 'logo saved').toBe(200);
  }

  test('SPN-010 AC1, AC2, AC3, AC7: a serving thanks with the catering sponsors within seconds; "Zobraziť QR" brings the code back; a later one thanks again', async ({ page, browser }, info) => {
    const { web, playerToken } = stack.fixture;
    await signInAdminPage(page, web);
    const { request } = page.context();
    await addSponsor(request, { name: 'Pekáreň Kováč', category: 'catering', cateringItem: 'Hot dog', thankYouText: 'Dobrú chuť a veľa šťastia pri stole!' }, logoPng(200, 80, 20));
    await addSponsor(request, { name: 'Mäsiarstvo Horný a synovia, spol. s r. o., Banská Bystrica', category: 'catering', cateringItem: 'Klobása' });
    await addSponsor(request, { name: 'Kováčska dielňa', category: 'main' });

    const sponsorsRead = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/public/t/current/sponsors');
    await page.goto(`${web}/t/current/player?token=${playerToken}`);
    await sponsorsRead;
    const qr = page.getByRole('region', { name: 'Tvoj QR kód' });
    await qr.scrollIntoViewIfNeeded();
    const desk = await buffet(browser);
    await desk.serve();

    const thanks = page.getByRole('region', { name: 'Ďakujeme, že si prišiel!' });
    await expect(thanks).toBeVisible({ timeout: 10_000 });
    await expect(qr).toHaveCount(0);
    await expect(thanks.getByRole('listitem')).toHaveText(['Hot dog dodal Pekáreň KováčDobrú chuť a veľa šťastia pri stole!', 'Klobása dodal Mäsiarstvo Horný a synovia, spol. s r. o., Banská Bystrica']);
    await expect(thanks.getByText('Kováčska dielňa')).toHaveCount(0);
    await thanks.scrollIntoViewIfNeeded();
    await expect.poll(() => thanks.locator('img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const back = thanks.getByRole('button', { name: 'Zobraziť QR' });
    expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: info.outputPath('player-thanks.png') });

    await back.click();
    await expect(qr.getByRole('img', { name: 'QR kód hráča pre bufet' })).toBeInViewport({ ratio: 1 });
    await desk.serve();
    await expect(thanks).toBeVisible({ timeout: 10_000 });
    await desk.close();
  });

  test('SPN-010 AC3, AC6: opening the page does not thank for an old serving; an undo and the end of the 2 minutes bring the QR card back', async ({ page, browser }) => {
    const { web, playerToken } = stack.fixture;
    await signInAdminPage(page, web);
    await addSponsor(page.context().request, { name: 'Cukráreň Balážová', category: 'catering', cateringItem: 'Koláč' });
    const desk = await buffet(browser);
    await desk.serve();

    await page.clock.install();
    const sponsorsRead = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/public/t/current/sponsors');
    await page.goto(`${web}/t/current/player?token=${playerToken}`);
    await sponsorsRead;
    const qr = page.getByRole('region', { name: 'Tvoj QR kód' });
    const thanks = page.getByRole('region', { name: 'Ďakujeme, že si prišiel!' });
    await qr.scrollIntoViewIfNeeded();
    // Two more answers: the first of them is on the page by the time the second comes.
    for (let i = 0; i < 2; i += 1) await page.waitForResponse((res) => new URL(res.url()).pathname === '/api/public/t/current/player');
    await expect(qr).toBeVisible();
    await expect(thanks).toHaveCount(0);

    await desk.serve();
    await expect(thanks).toBeVisible({ timeout: 10_000 });
    await desk.undo();
    await expect(qr).toBeVisible({ timeout: 10_000 });
    await expect(thanks).toHaveCount(0);

    await desk.serve();
    await expect(thanks).toBeVisible({ timeout: 10_000 });
    await page.clock.fastForward(100_000);
    await expect(thanks).toBeVisible();
    await page.clock.fastForward(20_000);
    await expect(qr).toBeVisible();
    await expect(thanks).toHaveCount(0);
    await desk.close();
  });
});
