import { expect as baseExpect, test, type Page } from '@playwright/test';

// The bracket section's division cards (#1118; BRK-001, BRK-004 read only) at phone (390x844) and TV (1920x1080)
// size. Every admin and public read is a route mock; names are synthetic (docs/05-slovak.md). The buttons land on
// the right screens: "Otvoriť skupiny" on the groups board of that division, "Otvoriť pavúk" on its preview.

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const DIVISIONS = [
  { id: 'div-m', name: 'Muži 18–35', stage: 'playoffs' },
  { id: 'div-z', name: 'Ženy', stage: 'group_stage' },
  { id: 'div-d', name: 'Deti do 18', stage: 'group_stage' },
];

function previewOf(divisionId: string, ready: boolean) {
  return {
    divisionId,
    status: ready ? 'settled' : 'provisional',
    canConfirm: ready,
    blocker: ready ? null : 'group_stage_incomplete',
    defaultMode: 'byes',
    version: ready ? 'v1' : null,
    qualifiers: [],
    countsSameInBothModes: null,
    players: [],
    brackets: null,
  };
}

function match(id: string, a: string | null, b: string | null) {
  return {
    id, stage: 'playoff', round: 1, status: 'scheduled', called: false,
    playerA: a ? { id: `p-${id}-a`, name: a } : null, playerB: b ? { id: `p-${id}-b`, name: b } : null,
    sets: [], setsWonA: null, setsWonB: null, winnerId: null, tableLabel: null,
    nextMatchId: null, nextSlot: null, loserNextMatchId: null, loserNextSlot: null,
  };
}

async function fakeServer(page: Page) {
  const asked: string[] = [];
  await page.route('**/api/auth/get-session', (route) => route.fulfill(json({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } })));
  await page.route('**/api/public/tournament', (route) => route.fulfill(json({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] })));
  await page.route('**/api/admin/t/*/divisions', (route) => route.fulfill(json(DIVISIONS)));
  await page.route('**/api/admin/t/t1/play/bracket**', (route) =>
    route.fulfill(json({
      divisions: [{
        id: 'div-m', name: 'Muži 18–35', stage: 'playoffs',
        rounds: [{ round: 1, matches: [match('r1', 'Jozef Horváth', 'Martin Tóth'), match('r2', 'Peter Novák', null)] }],
        thirdPlace: null,
      }],
    })),
  );
  await page.route('**/api/admin/t/*/playoffs/*/bracket-preview', (route) => {
    const id = route.request().url().split('/playoffs/')[1]!.split('/')[0]!;
    asked.push(id);
    return route.fulfill(json(previewOf(id, id === 'div-z')));
  });
  // The preview below the cards reads these for the chosen division; nothing in them is checked here.
  await page.route('**/api/admin/t/*/playoffs/*/qualifiers', (route) => {
    const id = route.request().url().split('/playoffs/')[1]!.split('/')[0]!;
    return route.fulfill(json({
      divisionId: id, rule: { mode: 'per_group', count: 2 }, status: 'provisional', complete: false, unfinishedMatches: 3,
      qualifiersFinal: false, seedsFinal: false, qualifiers: [], cutLine: { total: 0, groups: [] }, seedTies: [], groupTies: [], lastSpotTie: null,
    }));
  });
  await page.route('**/api/admin/t/*/playoffs/*/unplayed-matches', (route) => route.fulfill(json({ divisionId: 'x', matches: [] })));
  await page.route('**/api/admin/t/*/playoffs/*/placings', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'INVALID_STATE' } }) }));
  // The groups board of a chosen division (DIV-007): one empty, unlocked group is enough to see which division it is.
  await page.route('**/api/admin/t/*/players**', (route) => route.fulfill(json({ players: [] })));
  await page.route('**/api/admin/t/*/divisions/*/group-sizes', (route) => route.fulfill(json({ playerCount: 0, groupSizes: [], smallDivisionOptions: [] })));
  await page.route('**/api/admin/t/*/divisions/*/groups', (route) => route.fulfill(json([])));
  await page.route('**/api/admin/t/t1/play/standings**', (route) => route.fulfill(json({ divisions: [] })));
  return { asked };
}

test('#1118 BRK-001 AC1, BRK-004 AC1: a card per division shows its play-off state and, once confirmed, the pairings', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/bracket');
  const section = page.getByRole('region', { name: 'Kategórie v play-off' });
  await expect(section.getByRole('article')).toHaveCount(3);

  const men = section.locator('[data-division-id="div-m"]');
  await expect(men.getByText('Vygenerované')).toBeVisible();
  await expect(men.getByText('Zápas 1')).toBeVisible();
  await expect(men.getByText('Jozef Horváth')).toBeVisible();
  await expect(men.getByText('Zatiaľ neznámy')).toBeVisible();

  const women = section.locator('[data-division-id="div-z"]');
  await expect(women.getByText('Pripravené')).toBeVisible();
  await expect(women.getByText('Všetky skupiny sú dokončené. Môžete vygenerovať vyraďovací pavúk.')).toBeVisible();

  const kids = section.locator('[data-division-id="div-d"]');
  await expect(kids.getByText('Čaká na skupiny')).toBeVisible();

  // Every button is a 44 px touch target, and the page does not scroll sideways.
  for (const button of await section.getByRole('link').all()) expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  for (const button of await section.getByRole('button').all()) expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('#1118: "Otvoriť pavúk" opens that division\'s preview, also while it is not ready', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/bracket');
  await page.getByRole('button', { name: 'Otvoriť pavúk kategórie Deti do 18' }).click();
  await expect(page).toHaveURL(/\/admin\/t\/t1\/bracket\?division=div-d$/);
  await expect(page.getByRole('combobox', { name: 'Filtrovať kategóriu pavúka' })).toHaveValue('div-d');
  await expect(page.locator('#bracket-preview')).toBeInViewport();
});

test('#1118: "Otvoriť skupiny" opens the groups board of that division', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/bracket');
  await page.getByRole('link', { name: 'Otvoriť skupiny kategórie Ženy' }).click();
  // DIV-013 (#1321): the groups page opens with that division's toggle on.
  await expect(page).toHaveURL(/\/admin\/t\/t1\/groups\?divisions=div-z$/);
  await expect(page.getByRole('button', { name: 'Ženy', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('#1118 BRK-004 AC1: a confirmed bracket whose pairings cannot be read says so on its card, never an empty card', async ({ page }) => {
  await fakeServer(page);
  await page.route('**/api/admin/t/t1/play/bracket**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'INTERNAL_ERROR' } }) }));
  await page.goto('/admin/t/t1/bracket');
  const men = page.locator('[data-division-id="div-m"]');
  await expect(men.getByText('Vygenerované')).toBeVisible();
  await expect(men.getByRole('alert')).toHaveText('Dvojice pavúka sa nepodarilo načítať.');
});
