import { expect as baseExpect, test, type Page } from '@playwright/test';
import { CARD_QR_SVG } from './fixtures/card-qr';

// The buffet page (BUF-004 to BUF-006) at phone (390x844) and TV (1920x1080) size. The buffet routes are route mocks;
// the server side is covered by apps/server/src/modules/buffet/__tests__/buffet-page.test.ts. Synthetic names and PIN.

const expect = baseExpect.configure({ timeout: 15000 });
const ID = 'bufet2026a';
const PIN = '48203917';

async function serve(page: Page) {
  const state = {
    signedIn: false,
    rows: [
      { id: '11111111-1111-4111-8111-111111111111', name: 'Čech Peter', received: false, receivedAt: null as string | null },
      { id: '33333333-3333-4333-8333-333333333333', name: 'Ábel Tóth', received: false, receivedAt: null as string | null },
      { id: '44444444-4444-4444-8444-444444444444', name: 'Katarína Molnárová-Szabóová', received: true, receivedAt: '2026-12-29T10:15:00.000Z' as string | null },
    ],
  };
  await page.route('**/api/config', (route) => route.fulfill({ json: { turnstileSiteKey: null, sentryDsn: null } }));
  await page.route(`**/api/public/tournaments/${ID}`, (route) => route.fulfill({ json: { id: ID, name: 'Vianočný pohár', venue: 'Bratislava', date: '2026-12-29' } }));
  await page.route(`**/api/buffet/t/${ID}/**`, async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith('/session')) {
      return state.signedIn ? route.fulfill({ json: { tournament: ID, name: 'Zuzana Balážová' } }) : route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED' } });
    }
    if (url.pathname.endsWith('/signin')) {
      const body = route.request().postDataJSON() as { pin: string };
      if (body.pin !== PIN) return route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED' } });
      state.signedIn = true;
      return route.fulfill({ json: { success: true } });
    }
    if (url.pathname.endsWith('/players')) return route.fulfill({ json: { players: state.rows } });
    const id = url.pathname.split('/').pop();
    const row = state.rows.find((r) => r.id === id);
    if (!row) return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
    if (method === 'POST') Object.assign(row, { received: true, receivedAt: '2026-12-29T11:30:00.000Z' });
    if (method === 'DELETE') Object.assign(row, { received: false, receivedAt: null });
    return route.fulfill({ json: { player: row } });
  });
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('BUF-004 AC1, AC4, BUF-005 AC1, AC2: sign in, see the table, confirm one player; 44 px targets, no sideways scroll', async ({ page }) => {
  await serve(page);
  await page.goto(`/t/${ID}/buffet`);
  await expect(page.getByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.getByLabel('PIN BUFETU').fill(PIN);
  await page.getByLabel('TVOJE MENO').fill('Zuzana Balážová');
  await page.getByRole('button', { name: /Prihlásiť sa/ }).click();

  const table = page.getByRole('table', { name: 'Zoznam hráčov a či dostali jedlo' });
  await expect(table).toBeVisible();
  await expect(table.getByRole('button')).toHaveText(['Ábel Tóth', 'Čech Peter', 'Katarína Molnárová-Szabóová']);
  for (const button of await table.getByRole('button').all()) expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect((await page.getByLabel('Hľadať hráča').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await table.getByRole('button', { name: 'Otvoriť: Ábel Tóth' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ábel Tóth' });
  await expect(dialog.getByText('Jedlo ešte nedostal.')).toBeVisible();
  const confirm = dialog.getByRole('button', { name: /Potvrdiť jedlo/ });
  expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await confirm.click();
  await expect(dialog.getByRole('status')).toHaveText(/Jedlo je potvrdené o \d{2}:\d{2}\./);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(table.locator('[data-player-id="33333333-3333-4333-8333-333333333333"]')).toContainText(/Dostal o \d{2}:\d{2}/);
});

test('BUF-006 AC1: undo asks a second time before anything is sent', async ({ page }) => {
  await serve(page);
  await page.goto(`/t/${ID}/buffet`);
  await page.getByLabel('PIN BUFETU').fill(PIN);
  await page.getByLabel('TVOJE MENO').fill('Zuzana Balážová');
  await page.getByRole('button', { name: /Prihlásiť sa/ }).click();
  let deletes = 0;
  page.on('request', (req) => {
    if (req.method() === 'DELETE') deletes += 1;
  });
  await page.getByRole('button', { name: 'Otvoriť: Katarína Molnárová-Szabóová' }).click();
  const dialog = page.getByRole('dialog', { name: 'Katarína Molnárová-Szabóová' });
  await dialog.getByRole('button', { name: 'Zrušiť potvrdenie' }).click();
  await expect(dialog.getByText('Naozaj zrušiť potvrdenie jedla?')).toBeVisible();
  expect(deletes).toBe(0);
  await dialog.getByRole('button', { name: 'Áno, zrušiť' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Potvrdenie je zrušené.');
  expect(deletes).toBe(1);
});

/**
 * A fake back camera for the page: a canvas stream that shows the player card's QR (an SVG data URL drawn on a white
 * canvas), so the page's own decoder (BarcodeDetector where present, else jsQR) reads a real code.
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

async function signedIn(page: Page) {
  await page.goto(`/t/${ID}/buffet`);
  await page.getByLabel('PIN BUFETU').fill(PIN);
  await page.getByLabel('TVOJE MENO').fill('Zuzana Balážová');
  await page.getByRole('button', { name: /Prihlásiť sa/ }).click();
  await expect(page.getByRole('table')).toBeVisible();
}

test('BUF-009 AC1: scanning the player card\'s QR opens that player\'s popup', async ({ page }) => {
  await fakeCamera(page, CARD_QR_SVG);
  await serve(page);
  await signedIn(page);
  const scan = page.getByRole('button', { name: /Skenovať QR/ });
  expect((await scan.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  // BUF-009 item 5: from here on, the scan asks nothing beyond the one-player lookup (BUF-007) and sends nothing away.
  const asked: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (!url.pathname.startsWith('/@') && !url.pathname.startsWith('/node_modules/') && !url.pathname.startsWith('/src/')) asked.push(`${req.method()} ${url.host === new URL(page.url()).host ? url.pathname : url.href}`);
  });
  await scan.click();
  await expect(page.getByRole('dialog', { name: 'Ábel Tóth' })).toBeVisible({ timeout: 20_000 });
  expect([...new Set(asked)]).toEqual([`GET /api/buffet/t/${ID}/players/33333333-3333-4333-8333-333333333333`]);
  await expect(page.getByRole('dialog', { name: 'Skenovanie QR kódu' })).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('BUF-009 AC3: a refused camera shows the search instead and says so', async ({ page }) => {
  await fakeCamera(page, null);
  await serve(page);
  await signedIn(page);
  await page.getByRole('button', { name: /Skenovať QR/ }).click();
  await expect(page.getByText('Kamera nie je dostupná alebo prístup k nej nie je povolený. Hľadaj hráča podľa mena.')).toBeVisible();
  await expect(page.getByLabel('Hľadať hráča')).toBeFocused();
});
