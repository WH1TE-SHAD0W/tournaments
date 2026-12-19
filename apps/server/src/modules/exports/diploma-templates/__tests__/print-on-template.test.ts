import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../../app.js';
import { createMemoryBlobStore, type BlobStore } from '../../../../lib/blob-store.js';
import { createTestDatabase } from '../../../../lib/test-db.js';
import { PLACED, seedExports, signIn, privateFieldsIn } from '../../__tests__/fixture.js';
import { pdfPages } from '../../__tests__/pdf-text.js';
import { diplomaStorageKey, type DiplomaContentType, type DiplomaTemplatePlaces } from '../places.js';
import { saveDiplomaTemplate } from '../service.js';
import { jpegBackground, pdfBackground, pngBackground } from './backgrounds.js';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const TOURNAMENT = 'current';

/** Stores three synthetic diplomas (PDF, PNG, JPEG for places 1 to 3) and saves the template row. */
async function uploadTemplate(db: Parameters<typeof saveDiplomaTemplate>[0], store: BlobStore) {
  const files: Array<[1 | 2 | 3, DiplomaContentType, Uint8Array]> = [
    [1, 'application/pdf', await pdfBackground()],
    [2, 'image/png', pngBackground(700)],
    [3, 'image/jpeg', jpegBackground()],
  ];
  const places = {} as Record<string, DiplomaTemplatePlaces['1']>;
  for (const [place, contentType, bytes] of files) {
    const hash = sha(bytes);
    const storageKey = diplomaStorageKey(TOURNAMENT, place, hash);
    await store.put(storageKey, bytes, contentType);
    places[String(place)] = {
      storageKey,
      sha256: hash,
      contentType,
      slot: { x: 30, y: 135, width: 150, height: 25 },
      color: '#1f2937',
      fontSize: 40,
    };
  }
  await saveDiplomaTemplate(db, TOURNAMENT, places);
  return places;
}

async function withTemplateApp(
  fn: (ctx: {
    db: Awaited<ReturnType<typeof createTestDatabase>>['db'];
    store: ReturnType<typeof createMemoryBlobStore>;
    get: (path: string) => Promise<Response>;
  }) => Promise<void>,
  opts: { divisionName?: string; store?: BlobStore | null } = {},
) {
  const { db, cleanup } = await createTestDatabase();
  try {
    const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
    await seedExports(db, { divisionName: opts.divisionName });
    const store = createMemoryBlobStore();
    const app = createApp({ db, blobStore: opts.store === undefined ? store : opts.store });
    const get = async (path: string) => app.request(path, { headers: { Cookie: cookie } });
    await fn({ db, store, get });
  } finally {
    await cleanup();
  }
}

const diplomas = (division: string) => `/api/admin/t/${TOURNAMENT}/export/divisions/${division}/diplomas.pdf`;

describe('ADM-016: the diplomas PDF on the uploaded template', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ADM-016 AC1: one A4 page per player placed 1 to 3, each with its place\'s diploma and only the full name', async () => {
    await withTemplateApp(async ({ db, store, get }) => {
      await uploadTemplate(db, store);
      for (const path of [diplomas('d-m'), '/api/admin/export/divisions/d-m/diplomas.pdf']) {
        const res = await get(path);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('application/pdf');
        expect(res.headers.get('content-disposition')).toBe('attachment; filename="diplomy-muzi-18-35.pdf"');
        const pages = await pdfPages(await res.arrayBuffer());
        expect(pages).toHaveLength(3);
        pages.forEach((page, i) => {
          expect(page.width).toBeCloseTo(595.28, 1);
          expect(page.height).toBeCloseTo(841.89, 1);
          // The name once, nothing of ADM-008's layout: the place and title are printed on the artwork.
          expect(page.text.trim()).toBe(PLACED[i]);
          expect(page.text).not.toContain('DIPLOM');
          expect(privateFieldsIn(page.text)).toEqual([]);
        });
        const all = pages.map((p) => p.text).join(' ');
        expect(all).not.toContain(PLACED[3]); // 4th place: no diploma
        expect(all).not.toContain('Peter Novák'); // unplaced
      }
    });
  });

  it('ADM-016 AC1: another division prints its own placed players on the same template', async () => {
    await withTemplateApp(async ({ db, store, get }) => {
      await uploadTemplate(db, store);
      const res = await get(diplomas('d-z'));
      const pages = await pdfPages(await res.arrayBuffer());
      expect(pages.map((p) => p.text.trim())).toEqual(['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová']);
    });
  });

  it('ADM-016 AC1: without a template the built-in ADM-008 layout is printed', async () => {
    await withTemplateApp(async ({ get }) => {
      const pages = await pdfPages(await (await get(diplomas('d-m'))).arrayBuffer());
      expect(pages).toHaveLength(3);
      expect(pages[0]!.text).toContain('DIPLOM');
      expect(pages[0]!.text).toContain(PLACED[0]);
    });
  });

  it('ADM-016 AC2: a very long name is printed whole on one line', async () => {
    const long = 'Ján Mrkvička-Šťastný Ďurčo Ňaňo Ŕázny Ĺžička Ôsmy Kráľovič Horváthová-Szabová';
    await withTemplateApp(async ({ db, store, get }) => {
      await uploadTemplate(db, store);
      const { players } = await import('../../../registration/schema.js');
      const { eq, and } = await import('drizzle-orm');
      await db.update(players).set({ name: long }).where(and(eq(players.divisionId, 'd-m'), eq(players.finalPlacing, 1)));
      const pages = await pdfPages(await (await get(diplomas('d-m'))).arrayBuffer());
      expect(pages[0]!.text.trim()).toBe(long);
    });
  });

  it('ADM-016 AC4: printing works without Gemini and without network access', async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error('no network in this test');
    });
    vi.stubGlobal('fetch', fetchSpy);
    await withTemplateApp(async ({ db, store, get }) => {
      await uploadTemplate(db, store);
      const res = await get(diplomas('d-m'));
      expect(res.status).toBe(200);
      expect((await pdfPages(await res.arrayBuffer())).map((p) => p.text.trim())).toEqual(PLACED.slice(0, 3));
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ADM-016 AC1: a template whose file is missing or changed fails (500) instead of printing the other layout', async () => {
    await withTemplateApp(async ({ db, store, get }) => {
      const places = await uploadTemplate(db, store);
      await store.put(places['2']!.storageKey, pngBackground(640), 'image/png'); // changed: checksum no longer matches
      const res = await get(diplomas('d-m'));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ code: 'INTERNAL_ERROR' });
      await store.delete(places['2']!.storageKey);
      expect((await get(diplomas('d-m'))).status).toBe(500);
    });
    await withTemplateApp(
      async ({ db, get }) => {
        await uploadTemplate(db, createMemoryBlobStore());
        expect((await get(diplomas('d-m'))).status).toBe(500);
      },
      { store: null },
    );
  });

  it('ADM-016 AC1: a division whose places are not fixed is still refused (409) with a template', async () => {
    await withTemplateApp(async ({ db, store, get }) => {
      await uploadTemplate(db, store);
      expect((await get(diplomas('d-k'))).status).toBe(409);
    });
  });
});
