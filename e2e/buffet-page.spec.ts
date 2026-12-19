import { expect as baseExpect, test, type Page } from '@playwright/test';
import { signInBuffetPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// The buffet page (BUF-002, BUF-004 to BUF-006, BUF-009) at phone (390x844) and TV (1920x1080) size. Nothing of our own server is
// faked (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres database seeded with one
// running tournament (`current`), its buffet PIN and four synthetic players (docs/05-slovak.md). The tests share that
// stack and run in order, each confirming a different player.

const expect = baseExpect.configure({ timeout: 15000 });
const BUFFET = '/t/current/buffet';
const collator = new Intl.Collator('sk');

/**
 * A fake back camera for the page: a canvas stream that shows `svg` (the player card's QR, taken from the real player
 * page) on a white canvas, so the page's own decoder (BarcodeDetector where present, else jsQR) reads a real code.
 * `null` refuses the camera. Only the camera is faked; every request goes to the real server.
 */
async function fakeCamera(page: Page, svg: string | null) {
  await page.addInitScript((markup) => {
    const devices = navigator.mediaDevices ?? ({} as MediaDevices);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: devices });
    devices.getUserMedia = async () => {
      if (markup === null) throw new DOMException('Permission denied', 'NotAllowedError');
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 480;
      const ctx = canvas.getContext('2d')!;
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
      await img.decode();
      const draw = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 480, 480);
        ctx.drawImage(img, 40, 40, 400, 400);
      };
      draw();
      setInterval(draw, 100);
      return (canvas as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(10);
    };
  }, svg);
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('buffet page', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('BUF-002 AC3: without a session the page asks for the PIN; a wrong PIN is refused by the server (401)', async ({ page }) => {
    await page.goto(`${stack.fixture.web}${BUFFET}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.getByLabel('PIN BUFETU').fill('00000000');
    await page.getByLabel('TVOJE MENO').fill('Zuzana Balážová');
    const answer = page.waitForResponse((res) => res.url().endsWith('/api/buffet/t/current/signin'));
    await page.getByRole('button', { name: /Prihlásiť sa/ }).click();
    expect((await answer).status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('PIN nesúhlasí. Skontroluj zadaný PIN.');
  });

  test('BUF-004 AC1, AC4, BUF-005 AC1, AC2: the table, sorted; confirm one player; 44 px targets, no sideways scroll', async ({ page }) => {
    await signInBuffetPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${BUFFET}`);
    const table = page.getByRole('table', { name: 'Zoznam hráčov a časy, keď dostali jedlo' });
    await expect(table).toBeVisible();
    await expect(table.getByRole('button')).toHaveText([...SWEEP_PLAYER_NAMES].sort(collator.compare));
    for (const button of await table.getByRole('button').all()) expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect((await page.getByLabel('Hľadať hráča').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    const name = 'Martin Tóth';
    await table.getByRole('button', { name: `Otvoriť: ${name}` }).click();
    const dialog = page.getByRole('dialog', { name });
    await expect(dialog.getByText('Jedlo ešte nedostal.')).toBeVisible();
    const confirm = dialog.getByRole('button', { name: /Potvrdiť jedlo/ });
    expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const answer = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/api/buffet/t/current/players/'));
    await confirm.click();
    expect((await answer).status()).toBe(200);
    await expect(dialog.getByRole('status')).toHaveText(/Jedlo je potvrdené o \d{2}:\d{2}\./);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(table.getByRole('row').filter({ hasText: name })).toContainText(/Dostal o \d{2}:\d{2}/);

    // The server kept it: a fresh load still shows the player as served.
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: name })).toContainText(/Dostal o \d{2}:\d{2}/);
  });

  test('BUF-005 AC2, AC3, BUF-004 AC1, BUF-006 AC1, AC2: a second serving keeps the first; undo asks first, then removes only the latest', async ({ page }) => {
    await signInBuffetPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${BUFFET}`);
    const name = 'Ján Varga';
    await page.getByRole('button', { name: `Otvoriť: ${name}` }).click();
    const dialog = page.getByRole('dialog', { name });
    await dialog.getByRole('button', { name: /Potvrdiť jedlo/ }).click();
    await expect(dialog.getByRole('status')).toHaveText(/Jedlo je potvrdené o \d{2}:\d{2}\./);
    await expect(dialog.getByText(/^Jedlo dostal o \d{2}:\d{2}\.$/)).toBeVisible();

    // Another serving: not refused, and both times are listed in the popup and the table row.
    const again = dialog.getByRole('button', { name: /Potvrdiť ďalšie jedlo/ });
    expect((await again.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const second = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/api/buffet/t/current/players/'));
    await again.click();
    expect((await second).status()).toBe(200);
    await expect(dialog.getByText(/^Jedlo dostal o \d{2}:\d{2}, \d{2}:\d{2}\.$/)).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: name })).toContainText(/Dostal o \d{2}:\d{2}, \d{2}:\d{2}/);
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    let deletes = 0;
    page.on('request', (req) => {
      if (req.method() === 'DELETE') deletes += 1;
    });
    await dialog.getByRole('button', { name: 'Zrušiť posledné potvrdenie' }).click();
    await expect(dialog.getByText(/^Naozaj zrušiť posledné potvrdenie jedla o \d{2}:\d{2}\?$/)).toBeVisible();
    expect(deletes).toBe(0);
    const answer = page.waitForResponse((res) => res.request().method() === 'DELETE');
    await dialog.getByRole('button', { name: 'Áno, zrušiť' }).click();
    expect((await answer).status()).toBe(200);
    await expect(dialog.getByRole('status')).toHaveText('Posledné potvrdenie je zrušené.');
    expect(deletes).toBe(1);
    // The first serving stays, on the server too.
    await expect(dialog.getByText(/^Jedlo dostal o \d{2}:\d{2}\.$/)).toBeVisible();
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: name })).toContainText(/Dostal o \d{2}:\d{2}$/);
  });

  test('BUF-009 AC1: scanning the QR on the player\'s own page opens that player\'s popup', async ({ page }) => {
    // BUF-008: the first seeded player's page shows their QR; take it from there, as a phone held up to the camera would.
    await page.goto(`${stack.fixture.web}/t/current/player?token=${encodeURIComponent(stack.fixture.playerToken)}`);
    const qr = page.getByRole('img', { name: 'QR kód hráča pre bufet' });
    await expect(qr).toBeVisible();
    // An SVG inlined in HTML carries no namespace; as an image of its own it needs one.
    const svg = await qr.evaluate((el) => {
      const copy = el.cloneNode(true) as Element;
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      return new XMLSerializer().serializeToString(copy);
    });
    const name = SWEEP_PLAYER_NAMES[0];

    await fakeCamera(page, svg);
    await signInBuffetPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${BUFFET}`);
    await expect(page.getByRole('table')).toBeVisible();
    const playerId = await page.getByRole('row').filter({ hasText: name }).getAttribute('data-player-id');
    expect(playerId).toMatch(/^[0-9a-f-]{36}$/);
    const scan = page.getByRole('button', { name: /Skenovať QR/ });
    expect((await scan.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    // BUF-009 item 5: from here on, the scan asks nothing beyond the one-player lookup (BUF-007) and sends nothing away.
    const asked: string[] = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (!url.pathname.startsWith('/@') && !url.pathname.startsWith('/node_modules/') && !url.pathname.startsWith('/src/'))
        asked.push(`${req.method()} ${url.host === new URL(page.url()).host ? url.pathname : url.href}`);
    });
    const lookup = page.waitForResponse((res) => res.url().endsWith(`/api/buffet/t/current/players/${playerId}`));
    await scan.click();
    expect((await lookup).status()).toBe(200);
    await expect(page.getByRole('dialog', { name })).toBeVisible({ timeout: 20_000 });
    expect([...new Set(asked)]).toEqual([`GET /api/buffet/t/current/players/${playerId}`]);
    await expect(page.getByRole('dialog', { name: 'Skenovanie QR kódu' })).toHaveCount(0);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('BUF-009 AC3: a refused camera shows the search instead and says so', async ({ page }) => {
    await fakeCamera(page, null);
    await signInBuffetPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${BUFFET}`);
    await expect(page.getByRole('table')).toBeVisible();
    await page.getByRole('button', { name: /Skenovať QR/ }).click();
    await expect(page.getByText('Kamera nie je dostupná alebo prístup k nej nie je povolený. Hľadaj hráča podľa mena.')).toBeVisible();
    await expect(page.getByLabel('Hľadať hráča')).toBeFocused();
  });
});
