import { expect, test, type Page } from '@playwright/test';

// REG-008 items 1 and 2 (#1413): the form's choice of the public name, at 390x844 and 1920x1080. The API is faked;
// the real server's answers to the form are proved in register-real-server.test.tsx. Synthetic names only.
async function openForm(page: Page) {
  const sent: Array<Record<string, unknown>> = [];
  await page.route('**/api/public/t/e2e/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: `window.turnstile = { render: function(_c, o) { window.__cb = o.callback; o.callback('mock-cf-token'); return 'w1'; }, reset: function() { window.__cb('mock-cf-token-2'); } };` }),
  );
  await page.route((url) => url.pathname === '/api/public/t/e2e/register', (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ open: true, fields: { phone: false, email: false } }) });
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(body);
    if (body.nickname === 'Kubo') {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'NICKNAME_TAKEN', field: 'nickname' }) });
    }
    const name = body.showName === false ? body.nickname : body.name;
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ player: { id: 'p1', name, status: 'active' }, personalToken: 'e2e_token_not_real_1413' }) });
  });
  await page.goto('/t/e2e/register');
  await page.getByLabel('Meno a priezvisko').fill('Jakub Kováč');
  await page.getByLabel('Vek').fill('24');
  await page.getByLabel('Pohlavie').selectOption('Muž');
  return sent;
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test('REG-008 AC1, AC2: a player hides the name, is told a nickname is taken, and registers under another one', async ({ page }) => {
  const sent = await openForm(page);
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
  expect(sent).toHaveLength(0);

  await nickname.fill('Kubo');
  await send.click();
  await expect(page.getByText('Táto prezývka sa už používa. Zvoľte inú.')).toBeVisible();
  await noOverflow(page);

  await nickname.fill('Kubo sedem');
  await send.click();
  await expect(page.getByText('Zobrazí sa len prezývka, nie tvoje meno.')).toBeVisible();
  await expect(page.getByText('Kubo sedem', { exact: true })).toBeVisible();
  await expect(page.getByText('Jakub Kováč')).toHaveCount(0);
  await noOverflow(page);
  expect(sent[1]).toMatchObject({ name: 'Jakub Kováč', showName: false, nickname: 'Kubo sedem' });
});

test('REG-008 AC1: left ticked, the confirmation says the real name is public', async ({ page }) => {
  const sent = await openForm(page);
  await page.getByRole('button', { name: 'Prihlásiť do žrebu' }).click();
  await expect(page.getByText('Zobrazí sa tvoje meno.')).toBeVisible();
  await expect(page.getByText('Jakub Kováč', { exact: true })).toBeVisible();
  await noOverflow(page);
  expect(sent[0]).toMatchObject({ showName: true });
  expect(sent[0]).not.toHaveProperty('nickname');
});
