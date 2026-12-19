import { expect as baseExpect, test, type Page } from '@playwright/test';
import { signInBuffetPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// The buffet page (BUF-002, BUF-004 to BUF-006) at phone (390x844) and TV (1920x1080) size. Nothing of our own server is
// faked (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres database seeded with one
// running tournament (`current`), its buffet PIN and four synthetic players (docs/05-slovak.md). The tests share that
// stack and run in order, each confirming a different player.

const expect = baseExpect.configure({ timeout: 15000 });
const BUFFET = '/t/current/buffet';
const collator = new Intl.Collator('sk');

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
    const table = page.getByRole('table', { name: 'Zoznam hráčov a či dostali jedlo' });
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

  test('BUF-006 AC1: undo asks a second time before anything is sent', async ({ page }) => {
    await signInBuffetPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${BUFFET}`);
    const name = 'Ján Varga';
    await page.getByRole('button', { name: `Otvoriť: ${name}` }).click();
    const dialog = page.getByRole('dialog', { name });
    await dialog.getByRole('button', { name: /Potvrdiť jedlo/ }).click();
    await expect(dialog.getByRole('status')).toHaveText(/Jedlo je potvrdené o \d{2}:\d{2}\./);

    let deletes = 0;
    page.on('request', (req) => {
      if (req.method() === 'DELETE') deletes += 1;
    });
    await dialog.getByRole('button', { name: 'Zrušiť potvrdenie' }).click();
    await expect(dialog.getByText('Naozaj zrušiť potvrdenie jedla?')).toBeVisible();
    expect(deletes).toBe(0);
    const answer = page.waitForResponse((res) => res.request().method() === 'DELETE');
    await dialog.getByRole('button', { name: 'Áno, zrušiť' }).click();
    expect((await answer).status()).toBe(200);
    await expect(dialog.getByRole('status')).toHaveText('Potvrdenie je zrušené.');
    expect(deletes).toBe(1);
  });
});
