import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Browser } from '@playwright/test';
import { logoPng } from './logo-png';
import { signInAdminPage, signInBuffetPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// #1395, #1455: the thank-you popup over the player's page after a serving (SPN-010, SPN-009 item 4). Nothing of our own server is
// faked (#733): the route sweep's stack runs the real server; the buffet confirms and undoes through its real routes.

const expect = baseExpect.configure({ timeout: 15000 });

test.describe('SPN-010: the thank-you popup on the player page', () => {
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

  test('SPN-010 AC1, AC2, AC3, AC7: a serving opens the popup over the page with the catering sponsors; a tap closes it; a later one opens it again', async ({ page, browser }, info) => {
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

    const popup = page.getByRole('dialog', { name: 'Ďakujeme za účasť!' });
    await expect(popup).toBeVisible({ timeout: 10_000 });
    await expect(popup).toBeFocused();
    await expect(qr).toHaveCount(1);
    await expect(popup.getByRole('listitem')).toHaveText(['Jedlo zabezpečuje Pekáreň KováčDobrú chuť a veľa šťastia pri stole!', 'Jedlo zabezpečuje Mäsiarstvo Horný a synovia, spol. s r. o., Banská Bystrica']);
    await expect(popup.getByText('Hot dog')).toHaveCount(0);
    await expect(popup.getByText('Kováčska dielňa')).toHaveCount(0);
    await expect(popup.getByText('Ťukni kamkoľvek a okno sa zavrie.')).toBeVisible();
    await expect.poll(() => popup.locator('img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const box = await popup.boundingBox();
    const view = page.viewportSize()!;
    expect(box!.width).toBeGreaterThanOrEqual(view.width * 0.85);
    expect(box!.height).toBeGreaterThanOrEqual(view.height * 0.85);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath('player-thanks.png') });

    await popup.getByText('Ťukni kamkoľvek a okno sa zavrie.').click();
    await expect(popup).toHaveCount(0);
    await expect(qr.getByRole('img', { name: 'QR kód hráča pre bufet' })).toBeVisible();
    await desk.serve();
    await expect(popup).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await desk.close();
  });

  test('SPN-010 AC3, AC6, AC8: opening the page does not thank for an old serving; an undo and the end of the 2 minutes close the popup', async ({ page, browser }) => {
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
    const popup = page.getByRole('dialog', { name: 'Ďakujeme za účasť!' });
    await qr.scrollIntoViewIfNeeded();
    // Two more answers: the first of them is on the page by the time the second comes.
    for (let i = 0; i < 2; i += 1) await page.waitForResponse((res) => new URL(res.url()).pathname === '/api/public/t/current/player');
    await expect(qr).toBeVisible();
    await expect(popup).toHaveCount(0);

    await desk.serve();
    await expect(popup).toBeVisible({ timeout: 10_000 });
    await desk.undo();
    await expect(popup).toHaveCount(0, { timeout: 10_000 });

    await desk.serve();
    await expect(popup).toBeVisible({ timeout: 10_000 });
    await page.clock.fastForward(100_000);
    await expect(popup).toBeVisible();
    await page.clock.fastForward(25_000);
    await expect(popup).toHaveCount(0);
    await expect(qr).toBeVisible();
    await desk.close();
  });

  test('SPN-010 AC7: with 24 sponsors only the list scrolls inside the popup, and scrolling or dragging it does not close it', async ({ page, browser }, info) => {
    const { web, playerToken } = stack.fixture;
    await signInAdminPage(page, web);
    const { request } = page.context();
    // The earlier tests added 4 sponsors; 20 more reach the 24 of SPN-002 item 6.
    for (let i = 1; i <= 20; i += 1) await addSponsor(request, { name: `Pekáreň Kováč a synovia, pobočka ${i}`, category: 'catering', cateringItem: 'Rožok', thankYouText: 'Dobrú chuť a veľa šťastia pri stole!' });

    const sponsorsRead = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/public/t/current/sponsors');
    await page.goto(`${web}/t/current/player?token=${playerToken}`);
    await sponsorsRead;
    await page.getByRole('region', { name: 'Tvoj QR kód' }).scrollIntoViewIfNeeded();
    const desk = await buffet(browser);
    await desk.serve();

    const popup = page.getByRole('dialog', { name: 'Ďakujeme za účasť!' });
    await expect(popup).toBeVisible({ timeout: 10_000 });
    const list = popup.getByRole('list');
    await expect(list.getByRole('listitem')).toHaveCount(23);
    const box = (await list.boundingBox())!;
    if (info.project.name === 'phone-webkit') {
      // Mobile WebKit has no mouse wheel, and a touch scroll sends no click: the list is scrolled from the page.
      await list.evaluate((el) => el.scrollBy(0, 400));
    } else {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 400);
    }
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    if (info.project.name !== 'phone-webkit') {
      // A mouse drag ends in a click; it is not a tap (the unit test covers the same guard on the phone).
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + 10, { steps: 5 });
      await page.mouse.up();
    }
    await expect(popup).toBeVisible();
    await expect(popup.getByRole('heading', { name: 'Ďakujeme za účasť!' })).toBeInViewport({ ratio: 1 });
    await expect(popup.getByText('Ťukni kamkoľvek a okno sa zavrie.')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(await popup.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await popup.getByText('Ťukni kamkoľvek a okno sa zavrie.').click();
    await expect(popup).toHaveCount(0);
    await desk.close();
  });

  test('LIV-011 AC5, SPN-010 AC1: over the socket the popup shows within 1 s of the confirm, without a check of the page; an undo closes it the same way', async ({ page, browser }) => {
    const { web, playerToken } = stack.fixture;
    // LIV-011 item 2: the page's socket confirms the player subscription; the token is never in the socket URL.
    const subscribed = new Promise<void>((resolve) => {
      page.on('websocket', (ws) => {
        expect(ws.url()).not.toContain(playerToken);
        ws.on('framereceived', ({ payload }) => {
          if (String(payload).includes('"subscribed-player"')) resolve();
        });
      });
    });
    const checks: number[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/public/t/current/player') checks.push(Date.now());
    });
    await page.goto(`${web}/t/current/player?token=${playerToken}`);
    await subscribed;
    await page.getByRole('region', { name: 'Tvoj QR kód' }).scrollIntoViewIfNeeded();
    const desk = await buffet(browser);
    const popup = page.getByRole('dialog', { name: 'Ďakujeme za účasť!' });

    // The answer read after the subscription is in; from here on only the socket can open the popup.
    await expect.poll(() => checks.length).toBeGreaterThan(0);
    const before = checks.length;
    await desk.serve();
    await expect(popup).toBeVisible({ timeout: 1_000 });
    expect(checks.length, 'no check of the page opened it').toBe(before);

    await desk.undo();
    await expect(popup).toHaveCount(0, { timeout: 1_000 });
    expect(checks.length).toBe(before);
    await desk.close();
  });
});
