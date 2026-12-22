import { deflateSync } from 'node:zlib';
import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1392: the sponsors panel on the setup screen (SPN-006), at phone (390x844) and TV (1920x1080) size. Nothing of our own
// server is faked (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres database, and
// logos go to its in-memory file store (SPN-003 item 6), never to R2. Sponsor names and the logo are synthetic.

const expect = baseExpect.configure({ timeout: 15000 });
const SETUP = '/admin/t/current/setup';

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const ends = Buffer.alloc(8);
  ends.writeUInt32BE(data.length, 0);
  ends.writeUInt32BE((body.reduce((c, b) => CRC[(c ^ b) & 0xff]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0, 4);
  return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
}
/** A one-colour RGB PNG, 240 x 120: a stand-in for a sponsor's logo. */
function logoPng(r: number, g: number, b: number): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(240, 0);
  head.writeUInt32BE(120, 4);
  head.set([8, 2], 8);
  const line = Buffer.from([0, ...Array.from({ length: 240 }, () => [r, g, b]).flat()]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 120 }, () => line)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const panelOf = (page: Page) => page.getByRole('region', { name: 'Sponzori', exact: true });
const namesIn = (panel: Locator, category: string) => panel.getByRole('region', { name: category, exact: true }).locator('li strong');

/** The page has no sideways scroll, nothing in the panel sticks out of it, and every control is at least 44 px high. */
async function expectFits(page: Page, panel: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const bad = await panel.evaluate((el) => {
    const edge = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('button, label:has(input), li, input:not([type=file]), select, strong, p, img'))
      .map((node) => ({ what: `${node.tagName} ${node.textContent ?? ''}`.trim(), box: node.getBoundingClientRect() }))
      .filter(({ what, box }) => box.left < edge.left || box.right > edge.right + 0.5 || (/^(BUTTON|LABEL|INPUT|SELECT)/.test(what) && box.height < 44))
      .map(({ what }) => what);
  });
  expect(bad).toEqual([]);
}

async function add(panel: Locator, fields: { name: string; category: string; item?: string; thanks?: string; text?: string; web?: string }) {
  await panel.getByRole('button', { name: 'Pridať sponzora' }).click();
  await panel.getByLabel('NÁZOV').fill(fields.name);
  await panel.getByLabel('KATEGÓRIA').selectOption({ label: fields.category });
  if (fields.item) await panel.getByLabel('OBČERSTVENIE').fill(fields.item);
  if (fields.thanks) await panel.getByLabel('POĎAKOVANIE (NEPOVINNÉ)').fill(fields.thanks);
  if (fields.text) await panel.getByLabel('VEREJNÝ TEXT (NEPOVINNÝ)').fill(fields.text);
  if (fields.web) await panel.getByLabel('WEBOVÁ ADRESA (NEPOVINNÁ)').fill(fields.web);
  await panel.getByRole('button', { name: 'Uložiť sponzora' }).click();
  await expect(panel.getByText(`Sponzor pridaný: ${fields.name}.`)).toBeVisible();
}

test.describe('SPN-006: the sponsors panel', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });
  test.beforeEach(async ({ page }) => {
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${SETUP}`);
    await expect(panelOf(page)).toBeVisible();
  });

  test('SPN-006 AC1, AC2, AC4: adds sponsors, shows the item only for Partner občerstvenia, and fits the screen', async ({ page }, info) => {
    const panel = panelOf(page);
    await panel.getByRole('button', { name: 'Pridať sponzora' }).click();
    await expect(panel.getByLabel('NÁZOV')).toBeFocused();
    await expect(panel.getByLabel('OBČERSTVENIE')).toHaveCount(0);
    await panel.getByLabel('NÁZOV').fill('Pekáreň Kováč');
    await panel.getByLabel('KATEGÓRIA').selectOption({ label: 'Partner občerstvenia' });
    await panel.getByLabel('WEBOVÁ ADRESA (NEPOVINNÁ)').fill('pekaren-kovac.example');
    await panel.getByRole('button', { name: 'Uložiť sponzora' }).click();
    // Both refusals stand beside their fields, and what was typed stays.
    await expect(panel.getByText('Zadajte občerstvenie, najviac 60 znakov.')).toBeVisible();
    await expect(panel.getByText('Zadajte platnú adresu, ktorá sa začína https://, bez prihlasovacích údajov, najviac 500 znakov.')).toBeVisible();
    await expect(panel.getByLabel('OBČERSTVENIE')).toBeFocused();
    await expect(panel.getByLabel('NÁZOV')).toHaveValue('Pekáreň Kováč');
    await expectFits(page, panel);
    await panel.screenshot({ path: info.outputPath('sponsors-form.png') });
    await panel.getByLabel('OBČERSTVENIE').fill('Hot dog');
    await panel.getByLabel('WEBOVÁ ADRESA (NEPOVINNÁ)').fill('https://pekaren-kovac.example');
    await panel.getByRole('button', { name: 'Uložiť sponzora' }).click();
    await expect(panel.getByText('Sponzor pridaný: Pekáreň Kováč.')).toBeVisible();

    await add(panel, { name: 'Mäsiarstvo Horný', category: 'Partner občerstvenia', item: 'Klobása', thanks: 'Dobrú chuť!' });
    await add(panel, { name: 'N'.repeat(80), category: 'Partner', text: 'Najdlhší povolený názov bez medzier' });
    // The longest name without a space stands in the notice and in the delete question too.
    await expectFits(page, panel);
    await panel.getByRole('button', { name: `Zmazať sponzora ${'N'.repeat(80)}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Zmazať sponzora?' });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Zrušiť' }).click();
    await add(panel, { name: 'Testovacia banka', category: 'Hlavný partner', text: 'Partner stolného tenisu' });
    await expect(panel.getByRole('heading', { level: 3 })).toHaveText(['Hlavný partner', 'Partner občerstvenia', 'Partner']);
    await expectFits(page, panel);
  });

  test('SPN-006 AC1, AC4: uploads, replaces and removes a logo; the server refuses an SVG', async ({ page }, info) => {
    const panel = panelOf(page);
    const input = panel.getByLabel(/^(Pridať|Vymeniť) logo sponzora Testovacia banka$/);
    const logo = panel.getByAltText('Logo: Testovacia banka');
    await input.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng(200, 60, 20) });
    await expect(panel.getByText('Logo uložené: Testovacia banka.')).toBeVisible();
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);
    const first = await logo.getAttribute('src');
    await expectFits(page, panel);
    await panel.screenshot({ path: info.outputPath('sponsors-list.png') });

    await input.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
    await expect(panel.getByText('Logo musí byť obrázok PNG, JPEG alebo WebP, najviac 2 MB.')).toBeVisible();
    await expect(logo).toHaveAttribute('src', first!);

    await input.setInputFiles({ name: 'logo2.png', mimeType: 'image/png', buffer: logoPng(20, 60, 200) });
    await expect(logo).not.toHaveAttribute('src', first!);
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);
    await panel.getByRole('button', { name: 'Odstrániť logo sponzora Testovacia banka' }).click();
    await expect(panel.getByText('Logo odstránené: Testovacia banka.')).toBeVisible();
    await expect(logo).toHaveCount(0);
  });

  test('SPN-006 AC1, AC3: edits, moves within the category and deletes after a confirmation; a reload shows the same', async ({ page }) => {
    const panel = panelOf(page);
    await panel.getByRole('button', { name: 'Upraviť sponzora Mäsiarstvo Horný' }).click();
    await expect(panel.getByLabel('OBČERSTVENIE')).toHaveValue('Klobása');
    await panel.getByLabel('NÁZOV').fill('Mäsiarstvo Dolný');
    await panel.getByRole('button', { name: 'Uložiť sponzora' }).click();
    await expect(namesIn(panel, 'Partner občerstvenia')).toHaveText(['Pekáreň Kováč', 'Mäsiarstvo Dolný']);

    await panel.getByRole('button', { name: 'Vyššie: Mäsiarstvo Dolný' }).click();
    await expect(namesIn(panel, 'Partner občerstvenia')).toHaveText(['Mäsiarstvo Dolný', 'Pekáreň Kováč']);
    await expect(panel.getByRole('button', { name: 'Vyššie: Mäsiarstvo Dolný' })).toBeFocused();

    await panel.getByRole('button', { name: 'Zmazať sponzora Pekáreň Kováč' }).click();
    const dialog = page.getByRole('dialog', { name: 'Zmazať sponzora?' });
    await expect(dialog).toContainText('Pekáreň Kováč');
    await dialog.getByRole('button', { name: 'Áno, zmazať' }).click();
    await expect(panel.getByText('Sponzor zmazaný: Pekáreň Kováč.')).toBeVisible();
    await page.reload();
    await expect(namesIn(panelOf(page), 'Partner občerstvenia')).toHaveText(['Mäsiarstvo Dolný']);
  });
});
