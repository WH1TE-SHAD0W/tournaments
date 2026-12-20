import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// DIV-001 items 7 to 10 (#1296) at phone (390x844) and TV (1920x1080) size, WebKit: a pool division's card counts
// the active players its age range covers, even before any of them is placed, and follows a dragged edge live; the cards
// follow the timeline's age order;
// every card has the same height with its foot (actions, age fields, stage strip) at the bottom. Nothing of our own
// server is faked (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres database; its
// seeded division ("Muži 18–35", locked, four players) is the started one. Names are synthetic (docs/05-slovak.md).

const expect = baseExpect.configure({ timeout: 15000 });
const DIVISIONS = '/admin/t/current/divisions';

// Created in name order, which differs from the age order the cards must follow.
const CREATED = [
  { id: 'e2e-count-deti', name: 'Deti', minAge: 10, maxAge: 17, sexRule: 'any' },
  { id: 'e2e-count-dievcata', name: 'Dievčatá', minAge: 0, maxAge: 9, sexRule: 'female' },
  { id: 'e2e-count-chlapci', name: 'Chlapci', minAge: 0, maxAge: 9, sexRule: 'male' },
  { id: 'e2e-count-zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female' },
] as const;
const AGE_ORDER = ['Chlapci', 'Dievčatá', 'Deti', 'Ženy'];

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const count = (page: Page, name: string) => card(page, name).locator('.admin-division-player-count strong');

async function send(api: APIRequestContext, web: string, path: string, data: unknown) {
  const res = await api.post(`${web}${path}`, { headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${path}: ${await res.text()}`).toBeLessThan(300);
}

/** Four pool divisions and seven active players, none of them placed in a division (no suggestion accepted). */
async function seed(page: Page, web: string) {
  const api = page.context().request;
  for (const division of CREATED) await send(api, web, '/api/admin/divisions', division);
  const players = [
    ['Peter Novák', 5, 'M'],
    ['Ján Vlček', 8, 'M'],
    ['Lucia Sokolová', 7, 'F'],
    ['Zuzana Bieliková', 12, 'F'],
    ['Martin Tomčík', 13, 'M'],
    ['Katarína Mlynárová', 14, 'F'],
    ['Mária Kováčová', 30, 'F'],
  ] as const;
  for (const [name, age, sex] of players) await send(api, web, '/api/admin/players', { name, age, sex, ...(age < 16 ? { parentConsent: true } : {}) });
}

test.describe('DIV-001 items 7 to 10: the divisions screen counts by age range, in age order, with aligned feet', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('DIV-001 AC7, AC8, AC9, AC10, DIV-012 AC2: range counts, live drag preview, age-ordered cards, equal heights and feet at the bottom', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await seed(page, web);
    await page.goto(`${web}${DIVISIONS}`);
    await expect(page.getByRole('region', { name: 'Časová os veku' })).toBeVisible();

    // DIV-001 AC7: nobody is placed yet, yet each pool card counts the players its range covers; the started division
    // keeps its own four players.
    await expect(count(page, 'Chlapci')).toHaveText('2');
    await expect(count(page, 'Dievčatá')).toHaveText('1');
    await expect(count(page, 'Deti')).toHaveText('3');
    await expect(count(page, 'Ženy')).toHaveText('1');
    await expect(count(page, 'Muži 18–35')).toHaveText('4');
    // DIV-001 AC7 with the same count: the too-small warning shows on 1 and 2, not on 3.
    await expect(card(page, 'Chlapci').locator('.admin-small-warning')).toBeVisible();
    await expect(card(page, 'Deti').locator('.admin-small-warning')).toHaveCount(0);
    // The share uses the same count: Deti holds 3 of the 11 active players (27 %).
    await expect(card(page, 'Deti')).toContainText('27 %');
    // DIV-012 AC2 (#1317): the stats block counts by the same rule: seven fit a pool division, the started four play.
    const tile = (label: string) => page.getByTestId('phase-stats').locator('.admin-stat-card').filter({ has: page.locator('header > span').getByText(label, { exact: true }) }).locator('strong');
    await expect(tile('Registrovaní')).toHaveText('11');
    await expect(tile('Priradení')).toHaveText('7');
    await expect(tile('Hrajú')).toHaveText('4');
    await expect(tile('Nepriradení')).toHaveText('0');

    // DIV-001 AC9: the cards follow the timeline: lower age, then any sex, men, women, then name.
    const list = page.locator('.admin-division-list > .admin-division-card');
    const names = (await list.evaluateAll((cards) => cards.map((c) => c.getAttribute('aria-label') ?? ''))).filter((n) => AGE_ORDER.includes(n));
    expect(names).toEqual(AGE_ORDER);

    // DIV-001 AC10: every card has the same height, and its foot ends at the card's bottom edge (inside the padding),
    // so a card with the warning (Dievčatá) and one without (Deti) show their stage strip at the same place.
    const boxes = await list.evaluateAll((cards) =>
      cards.map((c) => {
        const box = c.getBoundingClientRect();
        const foot = c.querySelector('.admin-division-card-bottom')!.getBoundingClientRect();
        const strip = c.querySelector('.admin-stage')!.getBoundingClientRect();
        const padding = parseFloat(getComputedStyle(c).paddingBottom) + parseFloat(getComputedStyle(c).borderBottomWidth);
        return { name: c.getAttribute('aria-label'), height: box.height, gap: box.bottom - foot.bottom - padding, top: box.top, stripTop: strip.top };
      }),
    );
    const heights = boxes.map((b) => b.height);
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
    for (const box of boxes) expect(Math.abs(box.gap), `${box.name}: foot at the bottom`).toBeLessThanOrEqual(1);
    const girls = boxes.find((b) => b.name === 'Dievčatá')!;
    const kids = boxes.find((b) => b.name === 'Deti')!;
    expect(Math.abs(girls.stripTop - girls.top - (kids.stripTop - kids.top)), 'the stage strips line up').toBeLessThanOrEqual(1);

    // DIV-001 AC8: while Deti's upper edge is dragged to 13, its count and its age field follow the dragged range before
    // the edge is let go, and keep it while the save runs and after it answers.
    const track = page.getByTestId('age-timeline-track');
    await track.scrollIntoViewIfNeeded();
    const axis = (await track.boundingBox())!;
    const handle = (await page.getByTestId('age-timeline-edge-e2e-count-deti-right').boundingBox())!;
    const grabY = handle.y + handle.height / 4;
    await page.mouse.move(handle.x + handle.width / 2, grabY);
    await page.mouse.down();
    await page.mouse.move(axis.x + (13 / 101) * axis.width, grabY, { steps: 5 });
    await expect(count(page, 'Deti')).toHaveText('1');
    await expect(page.getByRole('spinbutton', { name: 'Deti: Do veku' })).toHaveValue('12');
    await page.mouse.up();
    await expect(count(page, 'Deti')).toHaveText('1');
    await expect(page.getByRole('status').filter({ hasText: 'Vekové hranice boli uložené.' })).toBeVisible();
    await expect(count(page, 'Deti')).toHaveText('1');
    await expect(page.getByRole('spinbutton', { name: 'Deti: Do veku' })).toHaveValue('12');
  });
});
