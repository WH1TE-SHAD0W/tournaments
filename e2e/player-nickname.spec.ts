import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type Browser, type Page } from '@playwright/test';
import { openRoute, signInAdminPage, startSweepStack, SWEEP_PLAYER_NAMES, SWEEP_ROUTES, type SweepStack } from './route-sweep';

// REG-008 items 1, 3, 5, 6 and 7 (#1414): the nickname beside the real name on the signed-in screens, at phone (390x844)
// and TV (1920x1080) size, WebKit. Nothing of our own server is faked (#733): the sweep stack runs the real server with a
// division of four players in play. The first player gets the nickname through the edit form, the others through the same
// route the form uses. Names are synthetic (docs/05-slovak.md).
const expect = baseExpect.configure({ timeout: 15000 });

const [HORVATH, NOVAK, TOTH, VARGA] = SWEEP_PLAYER_NAMES as [string, string, string, string];
/** One nickname of the full 30 characters: the longest that can be stored must fit too. */
const NICKNAMES: Record<string, string> = { [HORVATH]: 'Jožko', [NOVAK]: 'Petržalský rýchlik od Dunaja 7', [TOTH]: 'Maťo 7', [VARGA]: 'Janči' };

const route = (path: string) => SWEEP_ROUTES.find((r) => r.path === path)!;

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** Every nickname on the page is shown, is smaller than the name before it, and is not cut off by its box. */
async function nicknamesReadable(page: Page) {
  await expect(page.locator('.player-nickname').first()).toBeVisible();
  const bad = await page.locator('.player-name').evaluateAll((names) =>
    names.flatMap((name) => {
      const nickname = name.querySelector('.player-nickname')!;
      const box = nickname.getBoundingClientRect();
      if (box.width === 0) return [];
      const smaller = parseFloat(getComputedStyle(nickname).fontSize) < parseFloat(getComputedStyle(name).fontSize);
      let cut = false;
      for (let parent = name.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const { overflowX } = getComputedStyle(parent);
        const outer = parent.getBoundingClientRect();
        // A table that scrolls sideways holds its cells outside its own box; that is not a cut name.
        if (overflowX === 'auto' || overflowX === 'scroll') break;
        if (overflowX !== 'visible' && (box.right > outer.right + 1 || box.bottom > outer.bottom + 1)) cut = true;
      }
      return smaller && !cut ? [] : [`${name.textContent} (smaller: ${smaller}, cut: ${cut})`];
    }),
  );
  expect(bad).toEqual([]);
  await noOverflow(page);
}

test.describe('REG-008: nicknames on the signed-in screens, on the real server', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('REG-008 AC1, AC3: the admin hides a name in the edit form; an odd nickname is flagged until it is changed', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await page.goto(`${web}/admin/t/current/players`);
    const edit = page.getByRole('row', { name: new RegExp(HORVATH) }).getByRole('button', { name: `Upraviť hráča ${HORVATH}` });
    await edit.click();
    const shown = page.getByRole('checkbox', { name: 'Zobraziť meno hráča verejne' });
    await expect(shown).toBeChecked();
    expect((await page.locator('label', { hasText: 'Zobraziť meno hráča verejne' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shown.uncheck();
    const nickname = page.getByLabel(/^Prezývka/);
    const save = page.getByRole('button', { name: 'Uložiť zmeny' });

    // Another player's real name is refused at the field.
    await nickname.fill(NOVAK.toLowerCase());
    await save.click();
    await expect(page.getByText('Táto prezývka sa už používa. Zvoľte inú.')).toBeVisible();
    await noOverflow(page);
    await nickname.fill('xkqzvw');
    await save.click();
    await expect(page.getByText('Zmeny boli uložené.')).toBeVisible();

    const warning = page.locator('details', { hasText: 'Nezvyčajné prezývky: 1 hráč' });
    await warning.locator('summary').click();
    await expect(warning.getByText('Bez samohlásky')).toBeVisible();
    await noOverflow(page);
    await warning.getByRole('button', { name: `Upraviť hráča ${HORVATH} · xkqzvw` }).click();
    await nickname.fill(NICKNAMES[HORVATH]!);
    await save.click();
    await expect(page.getByRole('row', { name: new RegExp(HORVATH) }).locator('.player-nickname')).toHaveText('· Jožko');
    await expect(page.getByText(/Nezvyčajné prezývky/)).toHaveCount(0);

    const api = page.context().request;
    const headers = { origin: web };
    const list = (await (await api.get(`${web}/api/admin/players`)).json()) as { players: Array<{ id: string; name: string }> };
    for (const player of list.players.filter((p) => p.name !== HORVATH && NICKNAMES[p.name])) {
      const saved = await api.patch(`${web}/api/admin/players/${player.id}`, { headers: { ...headers, 'x-request-id': randomUUID() }, data: { showName: false, nickname: NICKNAMES[player.name] } });
      expect(saved.status()).toBe(200);
    }

    // Item 7: the search finds a player by the nickname, without diacritics.
    await page.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }).fill('jozko');
    await expect(page.locator('table.admin-data-table tbody tr')).toHaveCount(1);
    await expect(page.locator('table.admin-data-table tbody tr')).toContainText(HORVATH);
  });

  for (const path of ['/t/$tournamentId/referee', '/t/$tournamentId/referee/match/$id', '/t/$tournamentId/buffet']) {
    test(`REG-008 AC6: ${path} shows the nickname after the real name, whole and smaller`, async ({ page }) => {
      await openRoute(page, route(path), stack.fixture);
      const names = (await page.locator('.player-name').first().textContent())!.replace(/\s+/g, ' ');
      expect(Object.entries(NICKNAMES).map(([name, nick]) => `${name} · ${nick}`)).toContain(names);
      await nicknamesReadable(page);
    });
  }

  test('SCO-002 AC4: a referee sheet names both players with their nicknames', async ({ page }) => {
    await openRoute(page, route('/t/$tournamentId/referee'), stack.fixture);
    await page.locator('button.ref-match-row').first().click();
    await expect(page.getByRole('dialog').locator('.player-nickname')).toHaveCount(2);
    await nicknamesReadable(page);
  });

  test('BUF-005 AC1: the buffet search finds the nickname, and the popup shows it after the full name', async ({ page }) => {
    await openRoute(page, route('/t/$tournamentId/buffet'), stack.fixture);
    await page.getByRole('searchbox').fill('mato');
    await expect(page.locator('tr[data-player-id]')).toHaveCount(1);
    await page.locator('tr[data-player-id] button').click();
    await expect(page.getByRole('dialog').getByRole('heading')).toHaveText(`${TOTH} · ${NICKNAMES[TOTH]}`);
    await nicknamesReadable(page);
  });

  for (const [screen, panels] of [
    ['groups', ['.groups-standings-name']],
    ['control', ['.admin-floor-card', '.admin-queue-match']],
  ] as const) {
    test(`REG-008 AC6: the console's ${screen} screen shows the nickname after the real name, whole and smaller`, async ({ page }) => {
      await signInAdminPage(page, stack.fixture.web);
      await page.goto(`${stack.fixture.web}/admin/t/current/${screen}`);
      for (const panel of panels) await expect(page.locator(`${panel} .player-nickname`).first()).toBeVisible();
      await nicknamesReadable(page);
    });
  }

  test('REG-008 AC5: the public pages and the TV show the nickname only', async ({ browser }: { browser: Browser }) => {
    const viewer = await browser.newPage({ viewport: test.info().project.use.viewport! });
    try {
      for (const path of ['tables', 'groups', 'matches', 'tv']) {
        await viewer.goto(`${stack.fixture.web}/t/current/${path}`);
        await expect(viewer.getByText(/Jožko|Petržalský rýchlik|Maťo 7|Janči/).first()).toBeVisible();
        const text = await viewer.locator('body').innerText();
        for (const name of SWEEP_PLAYER_NAMES) expect(text.toLowerCase()).not.toContain(name.toLowerCase());
      }
    } finally {
      await viewer.close();
    }
  });
});
