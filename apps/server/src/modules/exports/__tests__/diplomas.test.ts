import { describe, it, expect } from 'vitest';
import { PLACED, privateFieldsIn, signIn, withExports } from './fixture.js';
import { SLOVAK_DIACRITICS, pdfPages } from './pdf-text.js';

const A4 = { width: 595.28, height: 841.89 };

describe('ADM-008: printable diplomas for a division placed players', () => {
  it('ADM-008 AC1, I18N-003 AC2: one page per placed player in Slovak, with the tournament name, date, division, placing and name', async () => {
    await withExports(async ({ get }) => {
      const res = await get('d-m/diplomas.pdf');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="diplomy-muzi-18-35.pdf"');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const pages = await pdfPages(await res.arrayBuffer());
      pages.forEach((page, i) => {
        for (const part of ['CHOPPA', 'RALLY — SLOVENSKÝ POHÁR', 'DIPLOM', `za ${i + 1}. miesto`, PLACED[i]!, 'v kategórii Muži 18–35', '29. 12. 2026', 'Športová hala Žilina']) {
          expect(page.text).toContain(part);
        }
      });
    });
  });

  it('ADM-008 AC2: exactly the top three per division get one, in place order, on A4 portrait pages', async () => {
    await withExports(async ({ get }) => {
      for (const [division, names] of [
        ['d-m', PLACED.slice(0, 3)],
        ['d-z', ['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová']],
      ] as const) {
        const pages = await pdfPages(await (await get(`${division}/diplomas.pdf`)).arrayBuffer());
        expect(pages).toHaveLength(3);
        pages.forEach((page, i) => {
          expect(page.width).toBeCloseTo(A4.width, 1);
          expect(page.height).toBeCloseTo(A4.height, 1);
          expect(page.text).toContain(names[i]!);
          names.filter((_, j) => j !== i).forEach((other) => expect(page.text).not.toContain(other));
        });
        const all = pages.map((p) => p.text).join(' ');
        expect(all).not.toContain(division === 'd-m' ? PLACED[3] : 'Katarína Molnárová'); // 4th place: no diploma
        expect(all).not.toContain('Peter Novák'); // unplaced
      }
    });
  });

  it('I18N-004 AC1: names and the division render every Slovak diacritic as text in the embedded font', async () => {
    const name = `Kategória ${SLOVAK_DIACRITICS} ${SLOVAK_DIACRITICS.toLocaleUpperCase('sk')}`;
    await withExports(async ({ get }) => {
      const pages = await pdfPages(await (await get('d-m/diplomas.pdf')).arrayBuffer());
      expect(pages[0]!.text).toContain(`v kategórii ${name}`);
      expect(pages[0]!.text).toContain('Žofia Kováčová');
    }, { divisionName: name });
  });

  it('ADM-007 AC3: a diploma holds names and placings only, never age, sex, phone, email or a token', async () => {
    await withExports(async ({ get }) => {
      const pages = await pdfPages(await (await get('d-m/diplomas.pdf')).arrayBuffer());
      expect(privateFieldsIn(pages.map((p) => p.text).join(' '))).toEqual([]);
    });
  });

  it('ADM-008 AC1: refused before the placings are fixed (409), unknown division 404, admin only (401)', async () => {
    await withExports(async ({ db, get }) => {
      expect((await get('d-k/diplomas.pdf')).status).toBe(409);
      expect((await get('nie-je/diplomas.pdf')).status).toBe(404);
      expect((await get('d-m/diplomas.pdf', '')).status).toBe(401);
      const referee = await signIn(db, 'referee@example.test', 'organiser');
      expect((await get('d-m/diplomas.pdf', referee)).status).toBe(401);
    });
  });
});
