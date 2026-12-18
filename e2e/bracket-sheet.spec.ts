import { expect, test, type Page, type Route } from '@playwright/test';
import { previewBracket } from '../packages/rules/src/index';

// The bracket as a tournament sheet (#1053) on the public Playoffs tab (DSH-005) and on the TV (DSH-007 item 4), at phone
// (390x844) and TV (1920x1080) size. `GET /api/public/bracket` and the TV's other lists are route mocks; the socket is
// refused, so the screens read the lists again on their polling fallback. Names are synthetic (docs/05-slovak.md).

type Body = Record<string, unknown>;

const P = {
  p1: { id: 'p1', name: 'Mária Kováčová' },
  p2: { id: 'p2', name: 'Peter Novák' },
  p3: { id: 'p3', name: 'Lucia Szabová' },
  p4: { id: 'p4', name: 'Zuzana Balážová' },
  p5: { id: 'p5', name: 'Martin Tóth' },
};

function match(id: string, round: number, over: Body = {}): Body {
  return {
    id,
    stage: 'playoff',
    round,
    status: 'scheduled',
    called: false,
    playerA: null,
    playerB: null,
    sets: [],
    setsWonA: null,
    setsWonB: null,
    winnerId: null,
    tableLabel: null,
    nextMatchId: null,
    nextSlot: null,
    loserNextMatchId: null,
    loserNextSlot: null,
    ...over,
  };
}

const won = (a: typeof P.p1, b: typeof P.p1, winner: typeof P.p1): Body => ({
  playerA: a,
  playerB: b,
  status: 'completed',
  sets: [{ pointsA: 11, pointsB: 7 }, { pointsA: 11, pointsB: 9 }],
  setsWonA: winner === a ? 2 : 0,
  setsWonB: winner === b ? 2 : 0,
  winnerId: winner.id,
});

/** Five qualifiers in byes mode (RUL-011): one round 1 match, two semi-finals, the final and the third-place match. */
function bracket(finished: boolean): Body {
  return {
    divisions: [
      {
        id: 'd1',
        name: 'Ženy',
        stage: 'playoffs',
        rounds: [
          { round: 1, matches: [match('r1', 1, { ...won(P.p4, P.p5, P.p4), nextMatchId: 's1', nextSlot: 'B' })] },
          {
            round: 2,
            matches: [
              match('s1', 2, { ...won(P.p1, P.p4, P.p1), nextMatchId: 'f', nextSlot: 'A', loserNextMatchId: 't', loserNextSlot: 'A' }),
              match('s2', 2, { ...won(P.p2, P.p3, P.p2), nextMatchId: 'f', nextSlot: 'B', loserNextMatchId: 't', loserNextSlot: 'B' }),
            ],
          },
          { round: 3, matches: [match('f', 3, finished ? won(P.p1, P.p2, P.p1) : { playerA: P.p1, playerB: P.p2, status: 'in_play', tableLabel: '2' })] },
        ],
        thirdPlace: match('t', 3, finished ? won(P.p4, P.p3, P.p3) : { playerA: P.p4, playerB: P.p3 }),
      },
    ],
  };
}

async function serve(page: Page, body: Body) {
  await page.routeWebSocket(/\/ws/, (ws) => ws.close());
  const json = (data: unknown) => (route: Route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  await page.route(/\/api\/public\/t\/e2e\/tournament/, json({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Športová hala', divisions: [] }));
  await page.route(/\/api\/public\/t\/e2e\/bracket(\?|$)/, json(body));
  await page.route(/\/api\/public\/t\/e2e\/tables(\?|$)/, json({ tables: [] }));
  await page.route(/\/api\/public\/t\/e2e\/standings(\?|$)/, json({ divisions: [] }));
}

test.describe('#1053: the bracket drawn as a tournament sheet', () => {
  test('DSH-005 AC1 (#1053): the Playoffs tab draws square slot boxes, the pair brackets and connectors, the draw numbers and the podium', async ({ page }, testInfo) => {
    await serve(page, bracket(true));
    await page.goto('/t/e2e/playoffs');

    const sheet = page.locator('.playoffs-view .sheet-board');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.bracket-columns [role="group"]')).toHaveCount(3);
    // Four drawn matches in the tree, two boxes each, plus the third-place pair under the final.
    await expect(sheet.locator('.bracket-canvas .sheet-pair')).toHaveCount(4);
    await expect(sheet.locator('.bracket-canvas .sheet-pair .sheet-box')).toHaveCount(8);
    // One connector out of each match that feeds the next round: r1 → s1, s1 → f, s2 → f.
    await expect(sheet.locator('svg path[data-from]')).toHaveCount(3);
    // The draw positions 1..5 down the left, one per slot no match feeds.
    await expect(sheet.locator('.sheet-draw')).toHaveText(['1', '2', '3', '4', '5']);
    // Square boxes, not rounded cards.
    const radius = await sheet.locator('.sheet-box').first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    expect(radius).toBe('0px');
    // A pair's two boxes stand one on the other, each fully inside the board.
    const pair = sheet.locator('.bracket-canvas .sheet-pair').first().locator('.sheet-box');
    const [a, b] = await Promise.all([pair.nth(0).boundingBox(), pair.nth(1).boundingBox()]);
    expect(a && b && b.y >= a.y + a.height - 1).toBe(true);

    const podium = sheet.locator('.bracket-podium');
    await expect(podium.locator('li')).toHaveText(['1. miestoMária Kováčová', '2. miestoPeter Novák', '3. miestoLucia Szabová']);
    // The third-place match comes after the podium, in the final's column, its two boxes drawn under its name.
    const third = sheet.locator('.bracket-third');
    await expect(third.locator('.sheet-box')).toHaveCount(2);
    await expect(third.locator('.sheet-box').first()).toContainText('Zuzana Balážová');
    await expect(third.locator('.sheet-box').last()).toContainText('Lucia Szabová');
    const [podiumBox, thirdBox, lastBox] = await Promise.all([podium.boundingBox(), third.boundingBox(), third.locator('.sheet-box').last().boundingBox()]);
    expect(podiumBox && thirdBox && thirdBox.y > podiumBox.y + podiumBox.height - 1).toBe(true);
    expect(podiumBox && thirdBox && Math.abs(thirdBox.x - podiumBox.x) < 1).toBe(true);
    // The pair takes its room: its last box lies inside the footer, not over whatever comes after it.
    expect(thirdBox && lastBox && lastBox.y + lastBox.height <= thirdBox.y + thirdBox.height + 1).toBe(true);

    // The page itself never scrolls sideways: a wide bracket scrolls inside its own box.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath('playoffs-sheet.png'), fullPage: true });
  });

  test('DSH-005 AC1 (#1053): until the final is played the podium shows the places open', async ({ page }) => {
    await serve(page, bracket(false));
    await page.goto('/t/e2e/playoffs');
    const podium = page.locator('.playoffs-view .bracket-podium');
    await expect(podium.locator('li')).toHaveText(['1. miestoNeurčené', '2. miestoNeurčené', '3. miestoNeurčené']);
    await expect(podium.locator('.bracket-podium-filled')).toHaveCount(0);
  });

  test('DSH-007 AC4 (#1053): the TV shows the same sheet, whole, after the tables', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'tv-webkit', 'the TV is a 1920x1080 screen');
    await page.clock.install({ time: new Date('2026-12-29T09:00:00Z') });
    await serve(page, bracket(true));
    await page.goto('/t/e2e/tv');
    // The rotation's clock starts when the screen mounts; then the tables' 2 minutes pass (DSH-007 item 4).
    await expect(page.locator('main.tv-mode')).toHaveAttribute('data-view', 'tables');
    await page.clock.fastForward(121_000);

    const sheet = page.locator('.tv-bracket .sheet-board');
    await expect(sheet).toBeVisible({ timeout: 10_000 });
    await expect(sheet.locator('svg path[data-from]')).toHaveCount(3);
    await expect(sheet.locator('.sheet-draw')).toHaveCount(5);
    await expect(sheet.locator('.bracket-podium li')).toHaveCount(3);
    await expect(sheet.locator('.bracket-third .sheet-box').last()).toBeVisible();
    // The zoomed sheet fits the screen: nothing of it is cut off at the bottom or the right.
    const box = await page.locator('.tv-bracket').boundingBox();
    expect(box && box.x + box.width <= 1920 && box.y + box.height <= 1080).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('tv-sheet.png') });
  });
});

// The admin preview (#1054, BRK-004 item 1) in the same sheet. The session and the playoffs routes are faked in the
// shapes of apps/server/src/modules/playoffs (the real routes are tested there); the brackets come from the rules package,
// as the server builds them.
const QUALIFIERS = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová'].map((name, i) => ({
  seed: i + 1,
  playerId: `p-${i + 1}`,
  name,
  groupId: i % 2 === 0 ? 'g-a' : 'g-b',
  groupName: i % 2 === 0 ? 'Skupina A' : 'Skupina B',
}));

async function serveAdmin(page: Page) {
  const built = previewBracket(QUALIFIERS.map((q) => ({ seed: q.seed, playerId: q.playerId, groupId: q.groupId })));
  if (!built.ok) throw new Error(built.reason);
  const json = (data: unknown) => (route: Route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  await page.routeWebSocket(/\/ws/, (ws) => ws.close());
  await page.route('**/api/auth/get-session', json({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }));
  await page.route('**/api/public/t/e2e/tournament', json({ name: 'Rally — Slovenský pohár', venue: 'Športová hala', date: '2026-12-29', divisions: [] }));
  await page.route('**/api/admin/t/*/divisions', json([{ id: 'div-a', name: 'Muži' }]));
  await page.route('**/api/admin/t/*/playoffs/div-a/qualifiers', json({
    divisionId: 'div-a',
    rule: { mode: 'per_group', count: 3 },
    status: 'settled',
    complete: true,
    unfinishedMatches: 0,
    qualifiersFinal: true,
    seedsFinal: true,
    qualifiers: QUALIFIERS.map((q, i) => ({ ...q, withdrawn: false, seedTo: q.seed, seedFinal: true, position: Math.floor(i / 2) + 1 })),
    cutLine: {
      total: 6,
      groups: [
        { groupId: 'g-a', groupName: 'Skupina A', size: 4, qualifying: 3, undecided: 0 },
        { groupId: 'g-b', groupName: 'Skupina B', size: 4, qualifying: 3, undecided: 0 },
      ],
    },
    seedTies: [],
    groupTies: [],
    lastSpotTie: null,
  }));
  await page.route('**/api/admin/t/*/playoffs/div-a/bracket-preview', json({
    divisionId: 'div-a',
    status: 'settled',
    canConfirm: true,
    blocker: null,
    defaultMode: 'byes',
    version: '0123456789abcdef0123456789abcdef',
    qualifiers: QUALIFIERS,
    countsSameInBothModes: built.preview.countsSameInBothModes,
    players: built.preview.players,
    brackets: built.preview.brackets,
  }));
}

test.describe('#1054: the admin bracket preview drawn as the same sheet', () => {
  test('BRK-004 AC1 (#1054): both modes draw the sheet with match numbers, seeds, draw numbers and the third place at the bottom', async ({ page }, testInfo) => {
    await serveAdmin(page);
    await page.goto('/admin/t/t1/bracket');

    const sheet = page.locator('.admin-bracket-board .sheet-board');
    await expect(sheet).toBeVisible({ timeout: 15_000 });
    // Byes mode, six qualifiers: two round 1 matches, two semi-finals, the final; seeds 1 and 2 on byes.
    await expect(sheet.locator('.bracket-canvas [data-testid^="bracket-match-"]')).toHaveCount(5);
    await expect(sheet.locator('svg path[data-from]')).toHaveCount(4);
    await expect(sheet.locator('.sheet-draw')).toHaveText(['1', '2', '3', '4', '5', '6']);
    await expect(sheet.locator('.admin-match-number').first()).toHaveText(/^ZÁPAS \d+$/);
    await expect(sheet.locator('.admin-final-match .admin-match-number')).toHaveText('O TITUL');
    await expect(sheet.locator('.admin-bracket-competitor').filter({ hasText: 'Jozef Horváth' }).locator('b')).toHaveText('01');
    await expect(sheet.locator('.admin-bracket-competitor', { hasText: /^Víťaz zápasu \d+$/ }).first()).toBeVisible();
    await expect(page.getByText('Voľný žreb: nasadenie 1, 2')).toBeVisible();

    // The third-place match sits at the bottom, in the final's column, its two boxes taking their room.
    const third = sheet.locator('.admin-bracket-third');
    await expect(third.locator('.sheet-box')).toHaveCount(2);
    await expect(third.locator('.sheet-box').first()).toHaveText(/^Porazený zápasu \d+$/);
    const [finalBox, thirdBox, lastBox] = await Promise.all([
      sheet.locator('.admin-final-match').boundingBox(),
      third.boundingBox(),
      third.locator('.sheet-box').last().boundingBox(),
    ]);
    expect(finalBox && thirdBox && thirdBox.y > finalBox.y + finalBox.height).toBe(true);
    expect(finalBox && thirdBox && Math.abs(thirdBox.x - finalBox.x) < 1).toBe(true);
    expect(thirdBox && lastBox && lastBox.y + lastBox.height <= thirdBox.y + thirdBox.height + 1).toBe(true);
    // Square boxes, and the board scrolls in its own box on a phone, never the page.
    expect(await sheet.locator('.sheet-box').first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('0px');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath('admin-byes.png'), fullPage: true });

    await page.getByRole('button', { name: /^Predkolo/ }).click();
    await expect(sheet.locator('[role="group"]').first()).toHaveAttribute('aria-label', 'PREDKOLO');
    await expect(sheet.locator('[role="group"]').last()).toHaveAttribute('aria-label', 'FINÁLE');
    await expect(sheet.locator('.sheet-draw').first()).toHaveText('1');
    await page.screenshot({ path: testInfo.outputPath('admin-play-in.png'), fullPage: true });
  });
});
