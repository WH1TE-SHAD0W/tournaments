import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../../app.js';
import { groups } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { withExports, type Db } from './fixture.js';
import { pdfPages } from './pdf-text.js';

/**
 * ADM-019 item 7 / ADM-007 item 4 (#1326): the exports list a club player's match results and give them no place.
 * No export shows the mark, a "Klub" column or the word "klub" (ADM-018 item 1, PRV-001 item 5).
 */

const CLUB = 'Peter Novák'; // unplaced in division `d-m` of the fixture
const OPPONENT = 'Martin Tomčík';
const t = new Date('2026-12-29T10:00:00Z');
const decode = async (res: Response) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());

/** Marks the club player of `d-m` and gives them a finished group match, so the matches export has a row to list. */
async function markAndPlay(db: Db): Promise<void> {
  const [club] = await db.update(players).set({ clubPlayer: true }).where(eq(players.name, CLUB)).returning();
  const [opponent] = await db.update(players).set({ name: OPPONENT }).where(eq(players.name, 'Martin Tóth')).returning();
  await db.insert(groups).values({ id: 'g-a', divisionId: 'd-m', name: 'Skupina A', locked: true });
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'd-m', groupId: 'g-a', stage: 'group', round: 1,
    playerAId: club!.id, playerBId: opponent!.id, status: 'completed', winnerId: club!.id, bestOf: 3,
  });
  await db.insert(games).values([
    { id: `${id}-g0`, matchId: id, index: 1, pointsA: 11, pointsB: 5, endedAt: t },
    { id: `${id}-g1`, matchId: id, index: 2, pointsA: 11, pointsB: 7, endedAt: t },
  ]);
}

describe('ADM-019 item 7 / ADM-007 item 4: a club player in the results exports', () => {
  it('ADM-019 AC7 / ADM-007 AC4: the matches CSV lists the club player\'s match with its result and no mark', async () => {
    await withExports(async ({ db, cookie }) => {
      await markAndPlay(db);
      const text = await decode(await createApp({ db }).request('/api/admin/export/matches.csv', { headers: { Cookie: cookie } }));
      expect(text).toContain(CLUB);
      expect(text).toContain(OPPONENT);
      // The result is there: two sets to none, 11-5 and 11-7, and the club player as the winner.
      const row = text.split('\r\n').find((line) => line.includes(CLUB))!;
      expect(row).toContain('2;0');
      expect(row).toContain('11:5, 11:7');
      expect(row).toContain(`"${CLUB}"`);
      for (const word of ['klub', 'Klub', 'KLUB', 'mimo postupu']) expect(text).not.toContain(word);
      expect(text).not.toMatch(/club/i);
    });
  });

  it('ADM-019 AC7 / ADM-007 AC4: the placings CSV and the results PDF give the club player no place, with no mark and no reason', async () => {
    await withExports(async ({ db, get }) => {
      await markAndPlay(db);
      const csv = await decode(await get('d-m/placings.csv'));
      expect(csv).not.toContain(CLUB);
      expect(csv).toContain('Žofia Kováčová'); // the placed players are unaffected
      for (const word of ['klub', 'Klub', 'KLUB', 'mimo postupu']) expect(csv).not.toContain(word);

      const pdf = await get('d-m/results.pdf');
      expect(pdf.status).toBe(200);
      const [page] = await pdfPages(await pdf.arrayBuffer());
      expect(page!.text).not.toContain(CLUB);
      for (const word of ['klub', 'Klub', 'KLUB', 'mimo postupu']) expect(page!.text).not.toContain(word);
    });
  });
});
