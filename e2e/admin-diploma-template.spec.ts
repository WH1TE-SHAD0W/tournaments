import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { expect as baseExpect, request as playwrightRequest, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// #1129: the diploma template from upload to the printed diplomas (ADM-015 items 1, 4, 6; ADM-016 item 1), through the
// console, at phone (390x844) and desktop (1920x1080) size. Nothing is faked (factory lesson #733): the spec starts the
// real server against a fresh, migrated Postgres database of its own (`createTestDatabase`, PLT-009) and a Vite dev
// server whose /api proxy points at that server. The server runs outside production with no GEMINI_API_KEY and no R2_*
// settings, so it uses its own fake analyser (a fixed slot, ADM-015 item 8) and the in-memory file store (ADM-017
// item 4): Gemini and R2 are never called. The diplomas are synthetic PNGs drawn here (no real artwork); names are
// synthetic (docs/05-slovak.md); the admin password and the signing secrets are made for this run and never printed.

// The first visit to a route makes the dev server compile it, and checking runs the analyser three times.
const expect = baseExpect.configure({ timeout: 30_000 });

const ROOT = resolve(__dirname, '..');
const ADMIN_EMAIL = 'spravca-diplomy-e2e@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const TOURNAMENT = 'current';
const DIVISION = 'e2e-zeny';
const DIVISION_NAME = 'Ženy';
/** The server's sample name on the preview (ADM-015 item 6); no seeded player has it. */
const SAMPLE_NAME = 'Mária Kováčová';
/** Synthetic names in place order 1 to 4; only the first three get a diploma. */
const PLACED = ['Zuzana Balážová', 'Lucia Szabová', 'Katarína Molnárová', 'Žofia Kráľová'] as const;
const PLACES = ['1. miesto', '2. miesto', '3. miesto'] as const;

/** The part of Vite's API this spec uses (Vite is a dependency of apps/web, not of e2e/). */
interface ViteModule {
  createServer: (config: Record<string, unknown>) => Promise<{ listen: () => Promise<unknown>; close: () => Promise<void> }>;
}

/** The part of pdfjs-dist this spec uses (a dependency of apps/server, not of e2e/). */
interface PdfJsModule {
  getDocument: (src: { data: Uint8Array; useSystemFonts: boolean; disableFontFace: boolean }) => {
    promise: Promise<{
      numPages: number;
      getPage: (n: number) => Promise<{ view: number[]; getTextContent: () => Promise<{ items: Array<{ str?: string }> }> }>;
    }>;
    destroy: () => Promise<void>;
  };
}

interface Stack {
  web: string;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createNetServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => (typeof address === 'object' && address ? done(address.port) : fail(new Error('no port'))));
    });
  });
}

async function waitFor(url: string, child: ChildProcess, what: string): Promise<void> {
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`${what} stopped (exit ${child.exitCode})`);
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${what} did not answer in time`);
}

function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      done();
    });
    child.kill('SIGTERM');
  });
}

/**
 * The database runs in a child process under tsx, because the server's sources are ES modules and this file is not: it
 * makes a fresh migrated database with the repository's own `createTestDatabase` (PLT-009), inserts the seed, prints
 * the connection string on one line and, when its stdin closes, removes that database with the same helper.
 */
const DATABASE_SCRIPT = `
import { createTestDatabase } from './src/lib/test-db.js';
import { tournaments } from './src/modules/tournament/schema.js';
import { divisions } from './src/modules/divisions/schema.js';
import { players } from './src/modules/registration/schema.js';
const seed = JSON.parse(process.env.E2E_SEED);
const t = await createTestDatabase();
const done = new Promise((resolve) => { process.stdin.on('end', resolve); process.stdin.resume(); });
try {
  await t.db.insert(tournaments).values(seed.tournament);
  await t.db.insert(divisions).values(seed.divisions);
  await t.db.insert(players).values(seed.players);
  process.stdout.write(JSON.stringify({ url: t.connectionString }) + '\\n');
  await done;
} finally {
  await t.cleanup();
}
process.exit(0);
`;

/** One tournament with one complete division whose places 1 to 4 are stored (as the exports fixture seeds them). */
function seedRows() {
  return {
    tournament: {
      id: TOURNAMENT, // a fixture id; ids are generated since #1024, so the seed names it
      name: 'Rally — Slovenský pohár',
      date: '2026-12-29',
      venue: 'Športová hala',
      status: 'Running',
      settings: '{}',
      registrationKeyHash: 'e2e-registration-key-hash-not-real',
      refereePinHash: 'e2e-pin-hash-not-real',
      pinVersion: 1,
    },
    divisions: [{ id: DIVISION, tournamentId: TOURNAMENT, name: DIVISION_NAME, stage: 'completed' }],
    // Inserted out of place order, so the diplomas' order is the server's own.
    players: [2, 0, 3, 1].map((i) => ({
      tournamentId: TOURNAMENT,
      name: PLACED[i],
      age: 30 + i,
      sex: 'F',
      personalTokenHash: `e2e-token-hash-not-real-${i}`,
      divisionId: DIVISION,
      finalPlacing: i + 1,
      status: 'active',
      source: 'admin',
    })),
  };
}

/** Starts the database child and resolves with its connection string once the seed is in. */
async function startDatabase(): Promise<{ url: string; child: ChildProcess }> {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', DATABASE_SCRIPT], {
    cwd: resolve(ROOT, 'apps/server'),
    env: { ...process.env, E2E_SEED: JSON.stringify(seedRows()) },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const url = await new Promise<string>((done, fail) => {
    let buffer = '';
    child.stdout!.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const line = buffer.split('\n').find((l) => l.startsWith('{'));
      if (line) done((JSON.parse(line) as { url: string }).url);
    });
    child.once('exit', (code) => fail(new Error(`the database setup stopped (exit ${code})`)));
  });
  return { url, child };
}

/** The server's environment: outside production, without any Gemini or R2 setting, so the fakes are used. */
function serverEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('GEMINI_') || name.startsWith('R2_')) delete env[name];
  return { ...env, ...extra };
}

/** A fresh migrated database, the real server on a free port and a Vite dev server that proxies /api and /ws to it. */
async function startStack(): Promise<Stack> {
  const stops: Array<() => Promise<void>> = [];
  const stop = async () => {
    for (const s of stops.reverse()) await s().catch(() => undefined);
  };
  try {
    const database = await startDatabase();
    stops.push(
      () =>
        new Promise<void>((done) => {
          if (database.child.exitCode !== null) return done();
          database.child.once('exit', () => done());
          database.child.stdin!.end();
        }),
    );
    const [apiPort, webPort] = [await freePort(), await freePort()];
    const api = `http://127.0.0.1:${apiPort}`;
    const web = `http://127.0.0.1:${webPort}`;
    const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: resolve(ROOT, 'apps/server'),
      env: serverEnv({
        NODE_ENV: 'test',
        PORT: String(apiPort),
        DATABASE_URL: database.url,
        APP_ORIGIN: web,
        BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
        REFEREE_COOKIE_SECRET: randomBytes(32).toString('hex'),
        ADMIN_1_EMAIL: ADMIN_EMAIL,
        ADMIN_1_PASSWORD: ADMIN_PASSWORD,
        ADMIN_1_NAME: 'Správca Test',
        ADMIN_2_EMAIL: '',
        ADMIN_2_PASSWORD: '',
      }),
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    stops.push(() => stopChild(server));
    await waitFor(`${api}/health`, server, 'the server');

    const vitePath = require.resolve('vite', { paths: [resolve(ROOT, 'apps/web')] });
    const vite = (await import(vitePath)) as ViteModule;
    const dev = await vite.createServer({
      configFile: resolve(ROOT, 'apps/web/vite.config.ts'),
      root: resolve(ROOT, 'apps/web'),
      logLevel: 'error',
      clearScreen: false,
      server: {
        host: '127.0.0.1',
        port: webPort,
        strictPort: true,
        proxy: {
          '/api': { target: api, changeOrigin: false },
          '/ws': { target: api, ws: true, changeOrigin: false },
        },
      },
    });
    stops.push(() => dev.close());
    await dev.listen();
    return { web, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

/**
 * Signs in through the real endpoint from a separate request context that is not traced, so the generated password
 * never lands in a retry's trace (a public CI artifact); only the session cookie is copied into the page's context.
 */
async function signInAdmin(page: Page, stack: Stack) {
  const signIn = await playwrightRequest.newContext();
  try {
    const res = await signIn.post(`${stack.web}/api/auth/sign-in/email`, {
      headers: { origin: stack.web },
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    expect(res.status(), 'admin sign-in').toBe(200);
    await page.context().addCookies((await signIn.storageState()).cookies);
  } finally {
    await signIn.dispose();
  }
}

/** The tournament's saved template as the server answers it (null when there is none). */
async function savedTemplate(request: APIRequestContext, stack: Stack): Promise<unknown> {
  const res = await request.get(`${stack.web}/api/admin/t/${TOURNAMENT}/diploma-template`);
  expect(res.status(), 'read the template').toBe(200);
  return ((await res.json()) as { template: unknown }).template;
}

// ---- synthetic diplomas -------------------------------------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** An A4-portrait RGB PNG, 620 px wide, with a coloured band on top: a stand-in for one place's finished diploma. */
function diplomaPng(band: [number, number, number], width = 620): Buffer {
  const height = Math.round((width * 297) / 210);
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    const [r, g, b] = y < height / 6 ? band : [0xff, 0xf7, 0xed];
    for (let x = 0; x < width; x += 1) {
      row[1 + x * 3] = r;
      row[2 + x * 3] = g;
      row[3 + x * 3] = b;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.concat(rows))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const DIPLOMAS = [
  { name: 'diplom-1.png', mimeType: 'image/png', buffer: diplomaPng([0xc9, 0xa2, 0x27]) },
  { name: 'diplom-2.png', mimeType: 'image/png', buffer: diplomaPng([0x9e, 0xa4, 0xab]) },
  { name: 'diplom-3.png', mimeType: 'image/png', buffer: diplomaPng([0xb0, 0x6b, 0x2c]) },
];

/** An SVG named and typed as a PNG: the server checks the content, not the name (ADM-015 item 2). */
const SVG_AS_PNG = {
  name: 'diplom-1.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"><rect width="210" height="297" fill="#fff7ed"/><rect width="210" height="50" fill="#c2410c"/></svg>',
  ),
};

// ---- the PDFs the console opens -----------------------------------------------------------------------------------

/**
 * The console opens a PDF as a blob URL in a new tab, or saves it when the tab is blocked (`openForPrinting`); both
 * go through `URL.createObjectURL`. This only records each blob it is handed and changes nothing, so the spec can read
 * the very bytes the admin's tab shows, whichever way the browser handled the tab.
 */
async function recordBlobs(page: Page) {
  await page.addInitScript(() => {
    const seen: Blob[] = [];
    (window as unknown as { __e2eBlobs: Blob[] }).__e2eBlobs = seen;
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      if (object instanceof Blob) seen.push(object);
      return original(object);
    };
  });
}

const blobCount = (page: Page) => page.evaluate(() => (window as unknown as { __e2eBlobs: Blob[] }).__e2eBlobs.length);

/** Clicks `button`, waits for the PDF it opens (a new tab, closed again) and returns its bytes. */
async function openedPdf(page: Page, button: Locator): Promise<Buffer> {
  const before = await blobCount(page);
  const popup = page.waitForEvent('popup', { timeout: 30_000 }).catch(() => null);
  await button.click();
  await expect.poll(() => blobCount(page)).toBeGreaterThan(before);
  const tab = await popup;
  // ADM-015 item 10: the file opens in a new tab (saved as a file only when the browser blocks the tab).
  expect(tab, 'a new tab for the PDF').not.toBeNull();
  await tab?.close();
  const base64 = await page.evaluate(async (index) => {
    const blob = (window as unknown as { __e2eBlobs: Blob[] }).__e2eBlobs[index]!;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }, before);
  const bytes = Buffer.from(base64, 'base64');
  expect(bytes.subarray(0, 5).toString('latin1'), 'a PDF').toBe('%PDF-');
  return bytes;
}

/** Each page's text and size, as a reader extracts it (pdfjs-dist, as the server's export tests read their PDFs). */
async function pdfPages(bytes: Buffer): Promise<Array<{ text: string; width: number; height: number }>> {
  const path = require.resolve('pdfjs-dist/legacy/build/pdf.mjs', { paths: [resolve(ROOT, 'apps/server')] });
  const pdfjs = (await import(pathToFileURL(path).href)) as PdfJsModule;
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  const pdf = await task.promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n);
    const [, , width, height] = page.view as [number, number, number, number];
    const content = await page.getTextContent();
    const text = content.items
      .map((i) => i.str ?? '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    pages.push({ text, width, height });
  }
  await task.destroy();
  return pages;
}

/** A4 portrait in points, within a point. */
function expectA4Portrait(page: { width: number; height: number }) {
  expect(Math.abs(page.width - 595.28)).toBeLessThan(1);
  expect(Math.abs(page.height - 841.89)).toBeLessThan(1);
}

const slot = (card: Locator, place: (typeof PLACES)[number]) => card.getByRole('group', { name: place });
const fileInput = (card: Locator, place: (typeof PLACES)[number]) => card.getByLabel(`Súbor diplomu: ${place}`);

async function openExport(page: Page, stack: Stack): Promise<Locator> {
  await page.goto(`${stack.web}/admin/t/${TOURNAMENT}/export`);
  const card = page.getByRole('article', { name: 'Šablóna diplomu' });
  await expect(card.getByRole('heading', { name: 'Šablóna diplomu' })).toBeVisible();
  return card;
}

test.describe('ADM-015, ADM-016: a diploma template from upload to the printed diplomas', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack | null = null;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    stack = await startStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
    stack = null;
  });

  test('ADM-015 AC2 (and AC4: nothing saved, try again): a refused file (an SVG named .png) shows its Slovak message on its slot, nothing is saved, and the admin can try again', async ({ page }) => {
    test.setTimeout(180_000);
    const s = stack!;
    const request = page.context().request;
    await signInAdmin(page, s);
    const card = await openExport(page, s);
    await expect(card.getByText('Turnaj zatiaľ nemá šablónu, diplomy sa tlačia v základnom vzhľade.')).toBeVisible();

    await fileInput(card, PLACES[0]).setInputFiles(SVG_AS_PNG);
    await fileInput(card, PLACES[1]).setInputFiles(DIPLOMAS[1]!);
    await fileInput(card, PLACES[2]).setInputFiles(DIPLOMAS[2]!);
    await card.getByRole('button', { name: 'Skontrolovať diplomy' }).click();

    // The refusal (DIPLOMA_FILE_INVALID, field place1) shows on the 1st place's slot only, in Slovak.
    const message = 'Súbor diplomu musí byť PNG, JPEG alebo PDF na výšku vo formáte A4, najviac 10 MB.';
    await expect(slot(card, PLACES[0]).getByRole('alert')).toHaveText(message);
    await expect(fileInput(card, PLACES[0])).toHaveAttribute('aria-invalid', 'true');
    await expect(slot(card, PLACES[1]).getByRole('alert')).toHaveCount(0);
    await expect(slot(card, PLACES[2]).getByRole('alert')).toHaveCount(0);
    // Nothing is saved and no draft is offered: no preview, no save.
    await expect(card.getByRole('button', { name: 'Ukážka' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Uložiť' })).toHaveCount(0);
    expect(await savedTemplate(request, s)).toBeNull();

    // The admin tries again with a proper file: the check passes and the preview is offered, Save only after it.
    await fileInput(card, PLACES[0]).setInputFiles(DIPLOMAS[0]!);
    await expect(slot(card, PLACES[0]).getByRole('alert')).toHaveCount(0);
    await card.getByRole('button', { name: 'Skontrolovať diplomy' }).click();
    await expect(card.getByText('Diplomy sú skontrolované. Pozrite si ukážku so vzorovým menom a potom šablónu uložte.')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Ukážka' })).toBeEnabled();
    await expect(card.getByRole('button', { name: 'Uložiť' })).toBeDisabled();
    // Checking alone saves nothing.
    expect(await savedTemplate(request, s)).toBeNull();
  });

  test('ADM-015 AC1, AC6, AC10, ADM-016 AC1: three uploaded diplomas, the preview with the sample name, saved, and the division prints its places 1 to 3 on them', async ({ page }) => {
    test.setTimeout(240_000);
    const s = stack!;
    const request = page.context().request;
    await recordBlobs(page);
    await signInAdmin(page, s);
    const card = await openExport(page, s);
    await expect(card.getByText('Turnaj zatiaľ nemá šablónu, diplomy sa tlačia v základnom vzhľade.')).toBeVisible();

    // ADM-015 AC1: one finished diploma for each of the three places.
    for (const [i, place] of PLACES.entries()) {
      await fileInput(card, place).setInputFiles(DIPLOMAS[i]!);
      await expect(slot(card, place).getByText(DIPLOMAS[i]!.name)).toBeVisible();
    }
    // No horizontal scrolling at either size.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await card.getByRole('button', { name: 'Skontrolovať diplomy' }).click();
    await expect(card.getByText('Diplomy sú skontrolované. Pozrite si ukážku so vzorovým menom a potom šablónu uložte.')).toBeVisible();
    const save = card.getByRole('button', { name: 'Uložiť' });
    await expect(save).toBeDisabled();

    // ADM-015 AC6: the preview shows each of the three diplomas with the sample name in its slot.
    const preview = await pdfPages(await openedPdf(page, card.getByRole('button', { name: 'Ukážka' })));
    expect(preview).toHaveLength(3);
    for (const p of preview) {
      expectA4Portrait(p);
      expect(p.text).toBe(SAMPLE_NAME);
    }
    for (const name of PLACED) expect(preview.map((p) => p.text).join(' ')).not.toContain(name);

    // ADM-015 AC1: saved once previewed; the card then offers the saved template's preview, replacing and deleting it.
    await expect(save).toBeEnabled();
    await save.click();
    await expect(card.getByText('Šablóna je uložená.', { exact: true })).toBeVisible();
    await expect(card.getByText(/^Šablóna je uložená \(.+\)\. Diplomy všetkých kategórií sa tlačia na ňu\.$/)).toBeVisible();
    await expect(card.getByRole('button', { name: 'Nahradiť' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Odstrániť' })).toBeVisible();
    expect(await savedTemplate(request, s)).not.toBeNull();

    // ADM-016 AC1: the division's diplomas, one A4 portrait page per player placed 1 to 3, in place order, on the
    // template; the 4th place gets none.
    const division = page.getByRole('article', { name: DIVISION_NAME });
    const print = division.getByRole('button', { name: `Tlačiť diplomy: ${DIVISION_NAME}` });
    await expect(print).toBeEnabled();
    const printed = await pdfPages(await openedPdf(page, print));
    expect(printed.map((p) => p.text)).toEqual(PLACED.slice(0, 3));
    for (const p of printed) expectA4Portrait(p);
    const all = printed.map((p) => p.text).join(' ');
    expect(all).not.toContain(PLACED[3]);
    expect(all).not.toContain(SAMPLE_NAME);
  });
});
