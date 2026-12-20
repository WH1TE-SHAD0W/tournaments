import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// DIV-008 AC1: the admin locks the groups of the shown division on the groups screen (the same dialog as the divisions
// card), then reads the schedule of each group. Synthetic data only: Slovak sample names and made-up ids.
const NAMES = [
  'Peter Novák',
  'Jozef Horváth',
  'Mária Kováčová',
  'Martin Tóth',
  'Ľubomír Baláž',
  'Dušan Hudák',
  'Lucia Blažková',
  'Tomáš Kollár',
  'Zuzana Sedláková',
  'Michal Vrábel',
];

interface Member {
  playerId: string;
  name: string;
  position: number;
  pinned: boolean;
  preAssigned: boolean;
}
interface Group {
  id: string;
  name: string;
  locked: boolean;
  pinned: boolean;
  members: Member[];
}
interface Division {
  id: string;
  name: string;
  minAge: number;
  maxAge: number;
  sexRule: 'any' | 'male' | 'female';
  stage: string;
}

/** A round-robin by the circle method, as sets of member indices per round (every player rests once in an odd group). */
function roundRobin(n: number): Array<Array<[number, number]>> {
  const size = n % 2 === 1 ? n + 1 : n;
  const ids = Array.from({ length: size }, (_, i) => i);
  const rounds: Array<Array<[number, number]>> = [];
  for (let r = 0; r < size - 1; r++) {
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < size / 2; i++) {
      const a = ids[i]!;
      const b = ids[size - 1 - i]!;
      if (a < n && b < n) pairs.push([a, b]);
    }
    rounds.push(pairs);
    const last = ids.pop()!;
    ids.splice(1, 0, last);
  }
  return rounds;
}

function members(count: number): Member[] {
  return Array.from({ length: count }, (_, i) => ({ playerId: `p-${i}`, name: NAMES[i] ?? `Hráč ${i + 1}`, position: i + 1, pinned: false, preAssigned: false }));
}

/** Fake server: the divisions, the groups of the division and the public standings read that carries the locked schedule. */
async function fakeServer(page: Page, state: { divisions: Division[]; groups: Group[]; matchesCount: number }) {
  const standings = () => {
    const locked = state.groups.filter((g) => g.locked);
    return {
      divisions: [
        {
          id: 'div-m',
          name: 'Muži',
          stage: state.divisions[0]!.stage,
          groups: locked.map((g) => {
            const list = [...g.members].sort((a, b) => a.position - b.position);
            const fixtures = roundRobin(list.length).flatMap((pairs, index) =>
              pairs.map(([a, b]) => ({
                id: `m-${index + 1}-${a}-${b}`,
                round: index + 1,
                stage: 'group',
                status: 'scheduled',
                called: false,
                playerA: { id: list[a]!.playerId, name: list[a]!.name },
                playerB: { id: list[b]!.playerId, name: list[b]!.name },
                winnerId: null,
                setsWonA: null,
                setsWonB: null,
                sets: [],
                tableLabel: null,
              })),
            );
            return { id: g.id, name: g.name, standings: [], fixtures };
          }),
        },
      ],
    };
  };
  const json = (route: { fulfill: (r: { status: number; contentType: string; body: string }) => Promise<void> }, status: number, payload: unknown) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });

  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  // The broad patterns come first; the exact routes are registered after them, so they win.
  await page.route('**/api/admin/t/*/divisions**', (route) => json(route, 404, { code: 'NOT_FOUND' }));
  await page.route('**/api/public/standings**', (route) => json(route, 200, standings()));
  await page.route('**/api/admin/t/*/divisions', (route) => json(route, 200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} }))));
  await page.route('**/api/admin/t/*/divisions/div-m/groups', (route) => json(route, 200, state.groups));
  await page.route('**/api/admin/t/*/divisions/div-m/lock', (route) => {
    if (state.divisions[0]!.stage !== 'started') return json(route, 409, { code: 'MATCH_LOCKED' });
    state.divisions[0]!.stage = 'group_stage';
    state.groups = state.groups.map((g) => ({ ...g, locked: true }));
    return json(route, 200, { groups: state.groups.map((g) => ({ id: g.id, name: g.name, locked: true })), matchesCount: state.matchesCount });
  });
}

function fresh(counts: number[], matchesCount: number) {
  return {
    divisions: [{ id: 'div-m', name: 'Muži', minAge: 18, maxAge: 35, sexRule: 'any' as const, stage: 'started' }],
    groups: counts.map((count, i) => ({ id: `g-${i + 1}`, name: `Skupina ${i + 1}`, locked: false, pinned: false, members: members(count) })),
    matchesCount,
  };
}

test('DIV-008 AC1: the schedule is not there before the lock; the lock confirmation names the group with no match', async ({ page }) => {
  await fakeServer(page, fresh([3, 1], 3));
  await page.goto('/admin/t/t1/groups');
  await expect(page.getByRole('button', { name: 'Začať zápasy v skupinách', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Bergerov rozpis' }).click();
  await expect(page.getByRole('heading', { name: 'Rozpis skupinových zápasov' })).toBeVisible();
  await expect(page.getByText('Rozpis tejto skupiny ešte nie je.', { exact: false })).toBeVisible();
  await expect(page.locator('.groups-schedule article')).toHaveCount(0);
  await page.getByRole('button', { name: 'Zavrieť rozpis' }).click();

  await page.getByRole('button', { name: 'Začať zápasy v skupinách', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Kategória má 2 skupiny.')).toBeVisible();
  await expect(dialog.getByText('Skupina 2 má iba jedného hráča, takže v nej nebude žiadny zápas.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Začať zápasy', exact: true })).toBeEnabled();
  // The touch targets of the dialog are at least 44 px.
  for (const name of ['Zrušiť', 'Začať zápasy']) {
    expect((await dialog.getByRole('button', { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await dialog.getByRole('button', { name: 'Začať zápasy', exact: true }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Zápasy v skupinách kategórie Muži sa začali. Vytvorili sa 3 zápasy.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Začať zápasy v skupinách', exact: true })).toHaveCount(0);
  // The focus goes to the division's board (its heading) after the lock, since its button is gone (DIV-013, #1321).
  await expect(page.locator('[data-testid="groups-division"] .groups-division-head')).toBeFocused();
});

test('DIV-008 AC1: after the lock each group shows its fixtures by round, the resting player of an odd group, and no sideways scroll', async ({ page }, testInfo) => {
  await fakeServer(page, fresh([3, 1], 3));
  await page.goto('/admin/t/t1/groups');
  await page.getByRole('button', { name: 'Začať zápasy v skupinách', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Začať zápasy', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Vytvorili sa 3 zápasy.' })).toBeVisible();

  await page.getByRole('button', { name: 'Bergerov rozpis' }).click();
  const panel = page.getByRole('region', { name: 'Rozpis skupinových zápasov' });
  await expect(panel.getByRole('region', { name: '1. kolo' })).toContainText('Odpočíva: Peter Novák');
  await expect(panel.getByRole('region', { name: '2. kolo' })).toContainText('Odpočíva: Jozef Horváth');
  await expect(panel.getByRole('region', { name: '3. kolo' })).toContainText('Odpočíva: Mária Kováčová');
  await expect(panel.locator('article')).toHaveCount(3);
  await expect(panel.locator('article').first()).toContainText('Jozef Horváth');
  await expect(panel.locator('article').first()).toContainText('proti');
  // At phone width the status, the names and the table of a fixture stack: no two of them share a line.
  const parts = await panel.locator('article').first().evaluate((el) => [...el.children].map((child) => child.getBoundingClientRect()));
  for (let i = 1; i < parts.length; i++) expect(parts[i]!.top, testInfo.project.name).toBeGreaterThanOrEqual(parts[i - 1]!.bottom - 1);
  for (const control of await panel.locator('select, button').all()) {
    expect((await control.boundingBox())!.height, testInfo.project.name).toBeGreaterThanOrEqual(44);
  }
  // The second group has one player: its screen says so, and no fixture is shown for it.
  await panel.getByLabel('Skupina').selectOption({ label: 'Skupina 2' });
  await expect(panel.getByText('V tejto skupine nebudú žiadne zápasy: má menej ako dvoch hráčov.')).toBeVisible();
  await expect(panel.locator('article')).toHaveCount(0);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, testInfo.project.name).toBeLessThanOrEqual(0);
});

test('DIV-008 AC1: a group of nine has nine rounds, one resting player in each, and its long names wrap on a phone', async ({ page }, testInfo) => {
  await fakeServer(page, fresh([9], 36));
  await page.goto('/admin/t/t1/groups');
  await page.getByRole('button', { name: 'Začať zápasy v skupinách', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Začať zápasy', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Vytvorilo sa 36 zápasov.' })).toBeVisible();

  await page.getByRole('button', { name: 'Bergerov rozpis' }).click();
  const panel = page.getByRole('region', { name: 'Rozpis skupinových zápasov' });
  // All rounds, then the round list: "Všetky kolá" and nine rounds.
  await expect(panel.getByRole('region', { name: '9. kolo' })).toBeVisible();
  await expect(panel.getByLabel('Kolo rozpisu').locator('option')).toHaveCount(10);
  await expect(panel.locator('article')).toHaveCount(36);
  await expect(panel.getByText('Odpočíva:', { exact: false })).toHaveCount(9);
  await panel.getByLabel('Kolo rozpisu').selectOption('4');
  await expect(panel.locator('article')).toHaveCount(4);
  await expect(panel.getByRole('region', { name: '4. kolo' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, testInfo.project.name).toBeLessThanOrEqual(0);
});
