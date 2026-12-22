import { expect as baseExpect, test, type Page } from '@playwright/test';
import { startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// REG-008 items 1, 2 and 5 (#1413): the form's choice of the public name, at phone (390x844) and TV (1920x1080) size,
// WebKit. Nothing of our own server is faked (#733): the sweep stack runs the real server with the registration window
// open. Only Cloudflare's Turnstile script is answered locally. Names are synthetic (docs/05-slovak.md).
const expect = baseExpect.configure({ timeout: 15000 });

async function openForm(page: Page, web: string, name: string) {
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `window.turnstile = { render: function(_c, o) { window.__cb = o.callback; o.callback('valid-token'); return 'w1'; }, reset: function() { window.__cb('valid-token'); } };`,
    }),
  );
  await page.goto(`${web}/t/current/register`);
  await page.getByLabel('Meno a priezvisko').fill(name);
  await page.getByLabel('Vek').fill('24');
  await page.getByLabel('Pohlavie').selectOption('Muž');
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

const answerOf = (page: Page) => page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/register'));

test.describe('REG-008: the public name on the registration form, on the real server', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('REG-008 AC1, AC2, AC5: a player hides the name, is told a nickname is taken, and is shown publicly under another one', async ({ page }) => {
    await openForm(page, stack.fixture.web, 'Jakub Kováč');
    const choice = page.getByRole('checkbox', { name: 'Zobraziť moje meno verejne' });
    await expect(choice).toBeChecked();
    await expect(page.getByLabel('Prezývka')).toHaveCount(0);
    // PLT-010 item 3: the whole label is the tap target.
    const label = (await page.locator('label', { hasText: 'Zobraziť moje meno verejne' }).boundingBox())!;
    expect(label.height).toBeGreaterThanOrEqual(44);

    await choice.uncheck();
    const nickname = page.getByLabel('Prezývka');
    await expect(nickname).toBeVisible();
    await expect(page.getByText('Meno a priezvisko: na webe ani na TV sa nezobrazí. Potrebujeme ho na organizáciu turnaja')).toBeVisible();
    const send = page.getByRole('button', { name: 'Prihlásiť do žrebu' });
    await send.click();
    await expect(page.getByText('Zadajte prezývku (2 až 30 znakov).')).toBeVisible();

    // Another player's real name is refused, and the form does not say whose it is.
    await nickname.fill(SWEEP_PLAYER_NAMES[1]!.toLowerCase());
    const refused = answerOf(page);
    await send.click();
    expect((await refused).status()).toBe(409);
    await expect(page.getByText('Táto prezývka sa už používa. Zvoľte inú.')).toBeVisible();
    await noOverflow(page);

    await nickname.fill('Kubo sedem');
    const accepted = answerOf(page);
    await send.click();
    expect((await accepted).status()).toBe(201);
    await expect(page.getByText('Zobrazí sa len prezývka, nie tvoje meno.')).toBeVisible();
    await expect(page.getByText('Kubo sedem', { exact: true })).toBeVisible();
    await expect(page.getByText('Jakub Kováč')).toHaveCount(0);
    await noOverflow(page);

    await page.getByRole('link', { name: 'Otvoriť kartu hráča' }).click();
    await expect(page.locator('#player-identity-name')).toHaveText('Kubo sedem');
    await expect(page.getByText('Jakub Kováč')).toHaveCount(0);
  });

  test('REG-008 AC1: left ticked, the confirmation says the real name is public', async ({ page }) => {
    await openForm(page, stack.fixture.web, 'Lucia Sokolová');
    const accepted = answerOf(page);
    await page.getByRole('button', { name: 'Prihlásiť do žrebu' }).click();
    expect((await accepted).status()).toBe(201);
    await expect(page.getByText('Zobrazí sa tvoje meno.')).toBeVisible();
    await expect(page.getByText('Lucia Sokolová', { exact: true })).toBeVisible();
    await noOverflow(page);
  });
});
