import { expect as baseExpect, test, type BrowserContext, type Route } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// One flow across three screens: the admin opens the window (setup), a phone registers with the key from the address
// (public form, confirmation, personal link) and the admin sees the new player in the pool (players list).
// The API is faked on the browser context, so both pages share one state: the key the admin got is the key the form
// sends, and the player the form saved is the one the pool lists. The fake answers the way the server does.
// Names and contacts are synthetic (docs/05-slovak.md); the keys and the token are made-up and say so.

const PLAYER_NAME = 'Mária Kováčová';
const PLAYER_AGE = 34;
const PERSONAL_TOKEN = 'e2e_flow_token_not_real_01';

interface FakePlayer {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  phone: string | null;
  email: string | null;
  personalTokenHash: string;
  status: string;
  source: string;
  divisionId: string | null;
}

interface Shared {
  open: boolean;
  version: string;
  keys: number;
  currentKey: string | null;
  players: FakePlayer[];
  personalToken: string | null;
}

const view = (state: Shared) => ({
  id: 'e2e',
  name: 'Rally Open',
  venue: 'Bratislava',
  date: '2026-12-29',
  status: 'Draft',
  refereePinSet: true,
  settings: {},
  registrationOpen: state.open,
  version: state.version,
});

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** One fake for the whole browser context: the admin page and the phone page read and write the same state. */
async function fakeServer(context: BrowserContext): Promise<{ state: Shared; patches: Record<string, unknown>[]; registrations: Record<string, unknown>[] }> {
  const state: Shared = { open: false, version: 'v1', keys: 0, currentKey: null, players: [], personalToken: null };
  const patches: Record<string, unknown>[] = [];
  const registrations: Record<string, unknown>[] = [];

  await context.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `window.turnstile = { render: function(_c, o) { o.callback('mock-cf-token'); return 'w1'; }, reset: function() {} };`,
    }),
  );

  await context.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname.replace(/^\/api\/admin\/t\/[^/]+\//, '/api/admin/');

    if (path === '/api/auth/get-session') {
      return json(route, 200, { session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } });
    }
    if (path === '/api/public/tournaments/e2e') {
      return json(route, 200, { id: 'e2e', name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' });
    }
    if (path === '/api/public/t/e2e/tournament') {
      return json(route, 200, { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] });
    }
    if (path === '/api/admin/divisions') return json(route, 200, []);
    if (path === '/api/admin/tables') return json(route, 200, []);
    if (path === '/api/admin/players/duplicates') return json(route, 200, { pairs: [] });
    if (path === '/api/admin/players') {
      const q = url.searchParams.get('q');
      return json(route, 200, { players: state.players.filter((p) => !q || p.name.includes(q)) });
    }
    if (path.startsWith('/api/admin/tournament/')) {
      return json(route, 400, { code: 'INVALID_STATE', field: 'status' });
    }
    if (path === '/api/admin/tournament') {
      if (method === 'GET') return json(route, 200, view(state));
      const body = request.postDataJSON() as { registrationAction?: string; expectedVersion?: string };
      patches.push(body);
      if (body.expectedVersion !== state.version) {
        return json(route, 409, { code: 'STALE_VERSION', current: view(state) });
      }
      if (body.registrationAction === 'open') {
        state.keys += 1;
        state.currentKey = `e2e-key-not-real-${state.keys}`;
        state.open = true;
        state.version = `v${state.keys + 1}`;
        return json(route, 200, { ...view(state), registrationKey: state.currentKey });
      }
      state.open = false;
      state.currentKey = null;
      state.version = `c${state.version}`;
      return json(route, 200, view(state));
    }
    if (path === '/api/public/t/e2e/register') {
      const key = method === 'GET' ? url.searchParams.get('t') ?? '' : '';
      if (method === 'GET') {
        return json(route, 200, { open: state.open, valid: state.open && key === state.currentKey, fields: { phone: false, email: false } });
      }
      if (method === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        registrations.push(body);
        if (!state.open || body.t !== state.currentKey) {
          return json(route, 403, { code: 'REGISTRATION_CLOSED' });
        }
        // The server stores the player in the shared pool with no division (REG-006 AC1) and only the hash of the token.
        const player: FakePlayer = {
          id: `p${state.players.length + 10}`,
          name: String(body.name),
          age: Number(body.age),
          sex: String(body.sex),
          phone: null,
          email: null,
          personalTokenHash: 'hash-not-real',
          status: 'active',
          source: 'qr',
          divisionId: null,
        };
        state.players.push(player);
        state.personalToken = PERSONAL_TOKEN;
        return json(route, 201, { player: { id: player.id, name: player.name, divisionId: null, status: 'active' }, personalToken: PERSONAL_TOKEN });
      }
    }
    if (path === '/api/public/t/e2e/player') {
      // The server finds the player by the hash of the token; the fake keeps the one player the form saved.
      const token = url.searchParams.get('token');
      const player = state.players[0];
      if (!player || token !== state.personalToken) return json(route, 404, { code: 'NOT_FOUND' });
      return json(route, 200, {
        player: { id: 'p-self', name: player.name, withdrawn: false },
        division: null,
        group: null,
        matches: [],
        nextMatch: null,
        called: null,
      });
    }
    return route.fallback();
  });
  return { state, patches, registrations };
}

test('REG-001 AC1/AC2, REG-003 AC1/AC3, REG-006 AC1: the admin opens the window and gets a key; a phone registers with that key and gets its personal link; the admin sees the new player in the pool with no division', async ({ context }) => {
  const { state, patches, registrations } = await fakeServer(context);
  const admin = await context.newPage();
  const phone = await context.newPage();

  // REG-001 AC1: the admin opens the window on the setup screen; the screen shows the QR code and the address with the key.
  await admin.goto('/admin/t/t1/setup');
  await admin.getByRole('button', { name: 'Otvoriť registráciu' }).click();
  const address = admin.locator('.registration-address');
  await expect(address).toHaveText(/\/register\?t=e2e-key-not-real-1$/);
  await expect(admin.getByRole('img', { name: 'QR kód na registráciu. Adresa je napísaná pod ním.' })).toBeVisible();
  expect(patches[0]).toMatchObject({ registrationAction: 'open', expectedVersion: 'v1' });
  const addressText = ((await address.textContent()) ?? '').trim();
  const key = new URL(addressText).searchParams.get('t');
  expect(key).toBe('e2e-key-not-real-1');
  expect(key).toBe(state.currentKey);

  // REG-001 AC2: a phone opens the address from the QR; the form loads and accepts a submission with that key.
  await phone.goto(addressText);
  await expect(phone.getByLabel('Meno a priezvisko')).toBeVisible();
  // REG-002 AC2 / PRV-002 AC1: the data-use notice with the deletion link is on the form, after the submit button.
  await expect(phone.locator('.registration-data-notice').getByRole('link', { name: 'skstvo.sk' })).toBeVisible();
  await phone.getByLabel('Meno a priezvisko').fill(PLAYER_NAME);
  await phone.getByLabel('Vek').fill(String(PLAYER_AGE));
  await phone.getByLabel('Pohlavie').selectOption('Žena');
  await phone.getByRole('button', { name: 'Prihlásiť do žrebu' }).click();

  // The request the form sent carries the key from the address, the form fields and the check token.
  await expect.poll(() => registrations.length).toBe(1);
  expect(registrations[0]).toMatchObject({
    t: key,
    name: PLAYER_NAME,
    age: PLAYER_AGE,
    sex: 'F',
    cfTurnstileToken: 'mock-cf-token',
  });
  expect(registrations[0]).not.toHaveProperty('phone');
  expect(registrations[0]).not.toHaveProperty('email');

  // REG-003 AC1: the confirmation shows the personal link as a URL and a QR code, and the link is stored in the browser.
  await expect(phone).toHaveURL(/\/t\/e2e\/register\/confirmation$/);
  const linkPath = `/t/e2e/player?token=${PERSONAL_TOKEN}`;
  await expect(phone.locator('code')).toContainText(linkPath);
  await expect(phone.locator('svg[aria-label]')).toBeVisible();
  expect(await phone.evaluate(() => localStorage.getItem('rally_player_link:e2e'))).toBe(linkPath);

  // REG-003 AC3: the link opens the player view with the player's name.
  const linkUrl = `${new URL(addressText).origin}${linkPath}`;
  await phone.goto(linkUrl);
  await expect(phone).toHaveURL(new RegExp(`/t/e2e/player\\?token=${PERSONAL_TOKEN}$`));
  await expect(phone.locator('#player-identity-name')).toHaveText(PLAYER_NAME);

  // REG-006 AC1: the admin sees the new player in the pool: listed, and with no division.
  await admin.goto('/admin/t/t1/players');
  const row = admin.getByRole('row', { name: new RegExp(PLAYER_NAME) });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Žena');
  await expect(row).toContainText('QR kód');
  // The division cell shows the empty mark and the words for "not set", never a division name.
  // Cells: the bulk-select box, name, age, sex, status, source, division, actions.
  const divisionCell = row.getByRole('cell').nth(6);
  await expect(divisionCell).toContainText('nie je uvedené');
  expect(state.players).toEqual([expect.objectContaining({ name: PLAYER_NAME, divisionId: null, status: 'active' })]);
});
