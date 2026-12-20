import { describe, it, expect } from 'vitest';
import { PLACED, privateFieldsIn, signIn, withExports } from './fixture.js';
import { SLOVAK_DIACRITICS, pdfPages, rawPdf } from './pdf-text.js';

const A4 = { width: 595.28, height: 841.89 };

describe('ADM-007 item 2: a PDF of the results per division, in Slovak', () => {
  it('ADM-007 AC2, I18N-003 AC2: the PDF parses, is A4 portrait and holds every placed player in place order, in Slovak', async () => {
    await withExports(async ({ get }) => {
      const res = await get('d-m/results.pdf');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="vysledky-muzi-18-35.pdf"');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const bytes = await res.arrayBuffer();
      expect(Buffer.from(bytes).subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const pages = await pdfPages(bytes);
      expect(pages).toHaveLength(1);
      expect(pages[0]!.width).toBeCloseTo(A4.width, 1);
      expect(pages[0]!.height).toBeCloseTo(A4.height, 1);
      const text = pages[0]!.text;
      for (const label of ['CHOPPA', 'Výsledky', 'Muži 18–35', 'KONEČNÉ PORADIE', 'Miesto', 'Meno', 'Rally — Slovenský pohár', '29. 12. 2026', 'Športová hala Žilina']) {
        expect(text).toContain(label);
      }
      // Every placed player, in place order with the Slovak ordinal; nobody unplaced.
      const at = PLACED.map((name) => text.indexOf(name));
      expect(at.every((i) => i >= 0)).toBe(true);
      expect([...at].sort((a, b) => a - b)).toEqual(at);
      PLACED.forEach((name, i) => expect(text).toContain(`${i + 1}. ${name}`));
      expect(text).not.toContain('Peter Novák');
      expect(text).not.toContain('Mária Kováčová');
    });
  });

  it(`I18N-004 AC1: the embedded Geist font renders ${SLOVAK_DIACRITICS} and the capitals; the PDF holds them as text`, async () => {
    const name = `Kategória ${SLOVAK_DIACRITICS} ${SLOVAK_DIACRITICS.toLocaleUpperCase('sk')}`;
    await withExports(async ({ get }) => {
      const res = await get('d-m/results.pdf');
      expect(res.status).toBe(200);
      const bytes = await res.arrayBuffer();
      const [page] = await pdfPages(bytes);
      expect(page!.text).toContain(SLOVAK_DIACRITICS);
      expect(page!.text).toContain(SLOVAK_DIACRITICS.toLocaleUpperCase('sk'));
      for (const ch of SLOVAK_DIACRITICS + SLOVAK_DIACRITICS.toLocaleUpperCase('sk')) expect(page!.text).toContain(ch);
      // Self-hosted and embedded: the subset Geist fonts are in the file, no standard (non-embedded) font is used.
      const raw = rawPdf(bytes);
      expect(raw).toMatch(/\/FontName \/[A-Z]{6}\+Geist-Regular/);
      expect(raw).toMatch(/\/FontName \/[A-Z]{6}\+Geist-Bold/);
      expect(raw).toContain('/FontFile2');
      expect(raw).not.toMatch(/\/BaseFont \/(Helvetica|Times|Courier)/);
    }, { divisionName: name });
  });

  it('ADM-007 AC3: names and results only, never age, sex, phone, email or a token', async () => {
    await withExports(async ({ get }) => {
      const bytes = await (await get('d-m/results.pdf')).arrayBuffer();
      const [page] = await pdfPages(bytes);
      expect(privateFieldsIn(page!.text)).toEqual([]);
      expect(rawPdf(bytes)).not.toContain('+421900111222');
    });
  });

  it('ADM-007 AC2: refused before the placings are fixed (409), unknown division 404, admin only (401)', async () => {
    await withExports(async ({ db, get }) => {
      expect((await get('d-k/results.pdf')).status).toBe(409);
      expect((await get('nie-je/results.pdf')).status).toBe(404);
      expect((await get('d-m/results.pdf', '')).status).toBe(401);
      const referee = await signIn(db, 'referee@example.test', 'organiser');
      expect((await get('d-m/results.pdf', referee)).status).toBe(401);
    });
  });
});
