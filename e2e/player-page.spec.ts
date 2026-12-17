import { expect, test, type Page, type Route } from '@playwright/test';

// The player page at phone (390x844) and TV (1920x1080) size. The answer comes from a route mock of
// `GET /api/player`, so the page's states are set by the test. Names are synthetic (docs/05-slovak.md).

const TOKEN = 'e2e_personal_token_page_01';

type Body = Record<string, unknown>;

function standing(position: number, playerId: string, name: string) {
  return { position, tied: false, playerId, name, played: 3, won: 2, lost: 1, points: 5, setsFor: 7, setsAgainst: 4, pointsFor: 90, pointsAgainst: 85 };
}

function match(id: string, over: Body = {}): Body {
  return {
    id, stage: 'group', round: 1, status: 'scheduled', called: false,
    opponent: { id: 'p-peter', name: 'Peter Novák' }, tableLabel: null, sets: [], setsWon: null, setsLost: null, winner: null,
    ...over,
  };
}

function answer(over: Body = {}): Body {
  return {
    player: { name: 'Jakub Kováč', withdrawn: false },
    division: { id: 'd-m', name: 'Muži', stage: 'group_stage' },
    group: {
      id: 'g-a', name: 'Skupina A', position: 2, tied: false,
      standings: [standing(1, 'p-peter', 'Peter Novák'), standing(2, 'p-jakub', 'Jakub Kováč'), standing(3, 'p-eva', 'Eva Hudáková')],
    },
    matches: [match('m1', { status: 'completed', winner: 'me', setsWon: 2, setsLost: 0, sets: [{ mine: 11, theirs: 5 }, { mine: 11, theirs: 7 }] })],
    nextMatch: null,
    called: null,
    ...over,
  };
}

/** Serves `current` to every `GET /api/player` request; the test changes `current` to simulate the server moving on. */
async function serve(page: Page, current: { body: Body }) {
  let hits = 0;
  await page.route(/\/api\/player\?/, async (route: Route) => {
    hits += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current.body) });
  });
  return () => hits;
}

test.describe('DSH-006 AC1, TAB-005 AC2: the player page', () => {
  test('DSH-006 AC1: the name, the group place and the matches with results are on the page, with no sideways scrolling', async ({ page }) => {
    const current = { body: answer({ matches: Array.from({ length: 10 }, (_, i) => match(`m${i + 1}`, { round: i + 1, status: 'completed', winner: 'opponent', setsWon: 1, setsLost: 3, sets: [{ mine: 9, theirs: 11 }, { mine: 11, theirs: 4 }] })) }) };
    await serve(page, current);

    await page.goto(`/player?token=${TOKEN}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Vaše zápasy' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Vaše zápasy' }).locator('article')).toHaveCount(10);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('TAB-005 AC2: a long name wraps and the called banner stays at the top of the page', async ({ page }) => {
    const longName = 'Katarína Molnárová-Hudáčková Mária Kováčová-Szabová Zuzana Balážová';
    const current = { body: answer({ player: { name: longName, withdrawn: false }, called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } }) };
    await serve(page, current);

    await page.goto(`/player?token=${TOKEN}`);
    const banner = page.getByRole('region', { name: 'TVÔJ ZÁPAS JE VYHLÁSENÝ' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Stôl 4');
    await expect(banner).toContainText('Proti: Eva Hudáková');

    const box = await banner.boundingBox();
    expect(box?.y ?? 99).toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { level: 1, name: longName })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('TAB-005 AC2: the banner comes when the match is called and goes when it starts, announced once', async ({ page }) => {
    const current = { body: answer({ matches: [match('m2', { status: 'scheduled', opponent: { id: 'p-eva', name: 'Eva Hudáková' } })] }) };
    await serve(page, current);

    await page.goto(`/player?token=${TOKEN}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'TVÔJ ZÁPAS JE VYHLÁSENÝ' })).toHaveCount(0);

    // The server calls the match: a return to the front asks again (the poll would take 30 s).
    current.body = answer({ called: { matchId: 'm2', tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } }, matches: [match('m2', { status: 'called', called: true, tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } })] });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByRole('region', { name: 'TVÔJ ZÁPAS JE VYHLÁSENÝ' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Stôl 2' })).toHaveCount(1);

    // The match starts: the banner goes.
    current.body = answer({ matches: [match('m2', { status: 'in_play', tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } })] });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByRole('region', { name: 'TVÔJ ZÁPAS JE VYHLÁSENÝ' })).toHaveCount(0);
  });

  test('TAB-005 AC2: a call without a table says the table is not known yet, and no empty place is shown', async ({ page }) => {
    const current = { body: answer({ called: { matchId: 'm2', tableLabel: null, opponent: null } }) };
    await serve(page, current);

    await page.goto(`/player?token=${TOKEN}`);
    const banner = page.getByRole('region', { name: 'TVÔJ ZÁPAS JE VYHLÁSENÝ' });
    await expect(banner).toContainText('Stôl ešte nie je určený');
    await expect(banner).toContainText('Súper ešte nie je známy');
  });
});
