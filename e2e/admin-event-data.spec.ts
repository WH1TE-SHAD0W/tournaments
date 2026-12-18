import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** A signed-in console on the export screen: no divisions, and the removal after the event offered for three players. */
async function fakeServer(page: Page) {
  let left = 3;
  const removals: unknown[] = [];
  await page.route('**/api/auth/get-session', (route) => route.fulfill(json({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } })));
  await page.route('**/api/public/tournament', (route) => route.fulfill(json({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] })));
  await page.route('**/api/admin/t/*/tournament', (route) =>
    route.fulfill(json({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Completed', refereePinSet: true, version: 'v1' })),
  );
  await page.route('**/api/admin/t/*/divisions**', (route) => route.fulfill(json([])));
  await page.route('**/api/admin/t/*/players/event-data', (route) => route.fulfill(json({ available: true, reason: null, playersWithData: left })));
  await page.route('**/api/admin/t/*/players/event-data/remove', (route) => {
    removals.push(route.request().postDataJSON());
    left = 0;
    return route.fulfill(json({ players: 3, auditEntries: 5, storedReplies: 1 }));
  });
  return { removals };
}

test('PRV-003 AC1 (#443): the export screen offers the removal after the event, asks first, and sends it only once confirmed', async ({ page }) => {
  const { removals } = await fakeServer(page);
  await page.goto('/admin/t/t1/export');
  const card = page.getByRole('article', { name: 'Údaje hráčov po turnaji' });
  await expect(card.getByText('Tieto údaje majú uložené 3 hráči.')).toBeVisible();
  const open = card.getByRole('button', { name: 'Odstrániť údaje' });
  // A 44 px tap target, inside the page width (no sideways scrolling).
  const box = await open.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Odstrániť vek, pohlavie, telefón a e-mail všetkých hráčov?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Zrušiť' }).click();
  await expect(dialog).toBeHidden();
  expect(removals).toEqual([]);

  await open.click();
  await dialog.getByRole('button', { name: 'Odstrániť údaje' }).click();
  await expect(card.getByText('Údaje sú odstránené: 3 hráči.')).toBeVisible();
  await expect(card.getByText('Žiadny hráč už nemá uložený vek, pohlavie, telefón ani e-mail.')).toBeVisible();
  await expect(open).toBeDisabled();
  expect(removals).toEqual([{ confirm: true }]);
});
