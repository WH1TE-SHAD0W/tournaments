import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

// The player page at phone (390x844) and TV (1920x1080) size, in both themes. The answer comes from a route mock of
// `GET /api/player`, so the page's states are set by the test. Names are synthetic (docs/05-slovak.md). The live
// feed (the banner through the socket event) is covered against the real server by player-live-real-server.test.ts.

const TOKEN = 'e2e_personal_token_page_01';

type Body = Record<string, unknown>;

function standing(position: number, playerId: string, name: string) {
  return { position, tied: false, playerId, name, played: 3, won: 2, lost: 1, points: 5, setsFor: 7, setsAgainst: 4, pointsFor: 90, pointsAgainst: 85 };
}

function match(id: string, over: Body = {}): Body {
  return {
    id, stage: 'group', round: 1, status: 'scheduled', called: false,
    opponent: { id: 'p-peter', name: 'Peter Novák' }, tableLabel: null, tableId: null, sets: [], setsWon: null, setsLost: null, winner: null,
    ...over,
  };
}

function answer(over: Body = {}): Body {
  return {
    player: { id: 'p-self', name: 'Jakub Kováč', withdrawn: false },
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

/** What the mock answers: `current` is the body and `status` its code; the test changes them to move the server on. */
async function serve(page: Page, current: { body: Body; status?: number }) {
  let hits = 0;
  await page.route(/\/api\/public\/t\/e2e\/player\?/, async (route: Route) => {
    hits += 1;
    await route.fulfill({ status: current.status ?? 200, contentType: 'application/json', body: JSON.stringify(current.body) });
  });
  return () => hits;
}

/**
 * The contrast ratio (WCAG) of an element's text against what is painted behind it: the translucent backgrounds
 * from the element up to the first opaque one are composited over the page's own background.
 */
async function contrast(locator: Locator): Promise<number> {
  return await locator.evaluate((el) => {
    type Rgba = [number, number, number, number];
    const parse = (c: string): Rgba => {
      const m = c.match(/[\d.]+/g)?.map(Number) ?? [255, 255, 255, 1];
      return [m[0] ?? 0, m[1] ?? 0, m[2] ?? 0, m.length > 3 ? (m[3] ?? 1) : 1];
    };
    const lum = ([r, g, b]: Rgba) => {
      const f = (v: number) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const layers: Rgba[] = [];
    let node: Element | null = el;
    let opaque = false;
    while (node && !opaque) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c[3] > 0) layers.push(c);
      opaque = c[3] >= 1;
      node = node.parentElement;
    }
    // the bottom-most opaque layer is the base; the rest are painted over it, top last
    let base: Rgba = [255, 255, 255, 1];
    for (const layer of layers.slice().reverse()) {
      const a = layer[3];
      base = [layer[0] * a + base[0] * (1 - a), layer[1] * a + base[1] * (1 - a), layer[2] * a + base[2] * (1 - a), 1];
    }
    const fg = parse(getComputedStyle(el).color);
    const text: Rgba = [fg[0] * fg[3] + base[0] * (1 - fg[3]), fg[1] * fg[3] + base[1] * (1 - fg[3]), fg[2] * fg[3] + base[2] * (1 - fg[3]), 1];
    const [a, b] = [lum(text), lum(base)].sort((x, y) => y - x) as [number, number];
    return (a + 0.05) / (b + 0.05);
  });
}

test.describe('DSH-006 AC1, TAB-005 AC2: the player page', () => {
  test('DSH-006 AC1: the name, the group place and the matches with results are on the page, with no sideways scrolling', async ({ page }) => {
    const current = { body: answer({ matches: Array.from({ length: 10 }, (_, i) => match(`m${i + 1}`, { round: i + 1, status: 'completed', winner: 'opponent', setsWon: 1, setsLost: 3, sets: [{ mine: 9, theirs: 11 }, { mine: 11, theirs: 4 }] })) }) };
    await serve(page, current);

    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Zápasy' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Zápasy' }).locator('article')).toHaveCount(10);
    await expect(page.getByText('Delíš sa o 2. miesto')).toHaveCount(0);
    await expect(page.getByText('Tvoje poradie: 2. miesto')).toBeVisible();
    // the header's home link is a 44 px touch target
    expect((await page.locator('.player-flow-header .brand').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('DSH-006 AC1: the group name is printed as the server gives it, once; the own row is marked TY', async ({ page }) => {
    await serve(page, { body: answer() });
    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeVisible();
    await expect(page.getByText('Skupina A').first()).toBeVisible();
    await expect(page.getByText('Skupina Skupina')).toHaveCount(0);
    const table = page.getByRole('table', { name: 'Tabuľka skupiny' });
    await expect(table.getByText('TY', { exact: true })).toHaveCount(1);
  });

  test('DSH-006 AC1: before any match is played the place is not known yet, and no one is "tied"', async ({ page }) => {
    const standings = [1, 2, 3].map((p) => ({ ...standing(1, `p-${p}`, `Hráč ${p}`), tied: true, played: 0, won: 0, lost: 0, points: 0 }));
    await serve(page, { body: answer({ group: { id: 'g-a', name: 'Skupina A', position: 1, tied: true, standings }, matches: [] }) });
    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    await expect(page.getByText('Poradie zatiaľ nie je známe.')).toBeVisible();
    await expect(page.getByText(/Delíš sa o/)).toHaveCount(0);
  });

  test('TAB-005 AC2: a long name wraps and the called banner stays in the first screen of the page', async ({ page }, testInfo) => {
    const longName = 'Katarína Molnárová-Hudáčková Mária Kováčová-Szabová Zuzana Balážová';
    const current = { body: answer({ player: { id: 'p-self', name: longName, withdrawn: false }, called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } }) };
    await serve(page, current);

    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    const banner = page.getByRole('region', { name: 'TVOJ ZÁPAS JE VYHLÁSENÝ' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Stôl 4');
    await expect(banner).toContainText('Proti: Eva Hudáková');

    // The banner is sticky under the page header, so it is in the first screen at both sizes.
    const box = await banner.boundingBox();
    const height = testInfo.project.use.viewport?.height ?? 844;
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
    await expect(page.getByRole('heading', { level: 1, name: longName })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('TAB-005 AC2: the banner comes when the match is called and goes when it starts, announced once', async ({ page }) => {
    const current = { body: answer({ matches: [match('m2', { status: 'scheduled', tableId: 't2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } })] }) };
    await serve(page, current);

    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'TVOJ ZÁPAS JE VYHLÁSENÝ' })).toHaveCount(0);

    // The server calls the match: a return to the front asks again (the poll would take 30 s).
    current.body = answer({ called: { matchId: 'm2', tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } }, matches: [match('m2', { status: 'called', called: true, tableId: 't2', tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } })] });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByRole('region', { name: 'TVOJ ZÁPAS JE VYHLÁSENÝ' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Stôl 2' })).toHaveCount(1);

    // The match starts: the banner goes.
    current.body = answer({ matches: [match('m2', { status: 'in_play', tableId: 't2', tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } })] });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByRole('region', { name: 'TVOJ ZÁPAS JE VYHLÁSENÝ' })).toHaveCount(0);
  });

  test('TAB-005 AC2: a call without a table says the table is not known yet, and no empty place is shown', async ({ page }) => {
    const current = { body: answer({ called: { matchId: 'm2', tableLabel: null, opponent: null } }) };
    await serve(page, current);

    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    const banner = page.getByRole('region', { name: 'TVOJ ZÁPAS JE VYHLÁSENÝ' });
    await expect(banner).toContainText('Stôl ešte nie je určený');
    await expect(banner).toContainText('Súper ešte nie je známy');
  });

  test('DSH-006 AC2: when the refresh fails the banner says inside it that the call may be old', async ({ page }) => {
    const current: { body: Body; status?: number } = { body: answer({ called: { matchId: 'm2', tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } }) };
    await serve(page, current);
    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    const banner = page.getByRole('region', { name: 'TVOJ ZÁPAS JE VYHLÁSENÝ' });
    await expect(banner).toBeVisible();
    await expect(banner).not.toContainText('Údaje môžu byť zastarané');

    current.status = 503;
    current.body = { error: 'INTERNAL_ERROR' };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(banner).toContainText('Údaje môžu byť zastarané. Výzva sa mohla zmeniť.');
    await expect(banner).toContainText('Stôl 2');
  });
});

test.describe('the player page keeps its contrast in both themes', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`DSH-006 AC1, TAB-005 AC2: small text reaches 4.5:1 in the ${theme} theme`, async ({ page }) => {
      await serve(page, {
        body: answer({
          called: { matchId: 'm2', tableLabel: '2', opponent: { id: 'p-eva', name: 'Eva Hudáková' } },
          matches: [match('m2', { status: 'called', called: true, tableId: 't2', tableLabel: '2' })],
        }),
      });
      await page.goto(`/t/e2e/player?token=${TOKEN}`);
      await page.evaluate((t) => {
        document.documentElement.classList.remove('light', 'dark');
        document.documentElement.classList.add(t);
      }, theme);
      await expect(page.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeVisible();

      const checked: Array<[string, Locator]> = [
        ['the banner label', page.locator('.called-banner-copy > span')],
        ['the banner text', page.locator('.called-banner-copy small').first()],
        ['the own row', page.locator('.you-standing .profile-standing-name')],
        ['the eyebrow', page.locator('.player-eyebrow').first()],
        ['the called status', page.locator('.fixture-status-called')],
      ];
      for (const [name, locator] of checked) {
        const ratio = await contrast(locator);
        expect(ratio, `${name} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

test.describe('BUF-008: the QR card on the player page', () => {
  test('BUF-008 AC1: "Tvoj QR kód" is large enough to scan on the phone, asks for brightness, with no sideways scrolling', async ({ page }) => {
    await serve(page, { body: answer() });
    await page.goto(`/t/e2e/player?token=${TOKEN}`);
    const card = page.getByRole('region', { name: 'Tvoj QR kód' });
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeVisible();
    const code = card.getByRole('img', { name: 'QR kód hráča pre bufet' });
    await expect(code).toBeVisible();
    const box = await code.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(200);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(200);
    await expect(card.getByText('Pri skenovaní zvýš jas obrazovky.')).toBeVisible();
    expect(await card.innerHTML()).not.toContain(TOKEN);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
