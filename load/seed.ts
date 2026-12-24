/**
 * LIV-010 item 1: prepares a tournament for the load test, in its group stage, so the referees have matches to
 * play on every table. It writes through the server's own schema and services (the same steps as the auto-play test,
 * `apps/server/src/scripts/auto-play.test.ts`): a running tournament with the referee PIN (stored as a hash only),
 * `--tables` tables, two divisions of 32 players in groups of four, and the groups locked, which generates the
 * fixtures and deals them into the table queues (DIV-008, TAB-002).
 *
 * The players are synthetic: the sample names of `docs/05-slovak.md` (the PLT-011 seed's names) and their other-sex
 * surname forms, never real people. Ages, sex and the personal-link token hashes are made up.
 *
 * Safety: the seed guard (PLT-011 AC3) lets it run only on localhost or with ALLOW_SEED=1 (#1007), and it refuses a
 * database that already holds a tournament: it never changes or deletes existing data. Use a fresh database (local, or a staging database the owner
 * has emptied for the test).
 */
import { randomUUID } from 'node:crypto';
import { createDb, createPool, closeDb, type Db } from '../apps/server/src/lib/db.js';
import { ensureNotProduction } from '../apps/server/src/lib/prod-guard.js';
import { tournaments } from '../apps/server/src/modules/tournament/schema.js';
import { hashPin } from '../apps/server/src/modules/tournament/service.js';
import { generateTournamentId } from '../apps/server/src/lib/current-tournament.js';
import { divisions } from '../apps/server/src/modules/divisions/schema.js';
import { groups, groupMemberships } from '../apps/server/src/modules/divisions/group-schema.js';
import { createDivisionsService } from '../apps/server/src/modules/divisions/service.js';
import { players } from '../apps/server/src/modules/registration/schema.js';
import { tables } from '../apps/server/src/modules/tables/schema.js';

// docs/05-slovak.md sample names (also the PLT-011 seed's): four men, four women, and each surname in both forms.
const MEN_FIRST = ['Jozef', 'Peter', 'Martin', 'Ján'];
const WOMEN_FIRST = ['Mária', 'Lucia', 'Zuzana', 'Katarína'];
const MEN_LAST = ['Horváth', 'Novák', 'Tóth', 'Varga', 'Kováč', 'Szabo', 'Baláž', 'Molnár'];
const WOMEN_LAST = [
  'Horváthová',
  'Nováková',
  'Tóthová',
  'Vargová',
  'Kováčová',
  'Szabová',
  'Balážová',
  'Molnárová',
];

/** 32 distinct synthetic names of one sex: every first name with every surname. */
export function syntheticNames(sex: 'M' | 'F'): string[] {
  const first = sex === 'M' ? MEN_FIRST : WOMEN_FIRST;
  const last = sex === 'M' ? MEN_LAST : WOMEN_LAST;
  return last.flatMap((l) => first.map((f) => `${f} ${l}`));
}

export interface SeedOptions {
  databaseUrl: string;
  /** The referee PIN the load test signs in with; stored only as its hash. */
  pin: string;
  /** How many tables (the load test runs one referee per table). */
  tables: number;
  log?: (line: string) => void;
}

export interface SeedSummary {
  tables: number;
  divisions: number;
  groups: number;
  players: number;
  matches: number;
}

const GROUP_SIZE = 4;

const DIVISIONS = [
  { id: 'load-muzi', name: 'Muži 18–35', sex: 'M' as const, age: 28, groupPrefix: 'M' },
  { id: 'load-zeny', name: 'Ženy', sex: 'F' as const, age: 31, groupPrefix: 'Ž' },
];

export async function seedLoadTournament(options: SeedOptions): Promise<SeedSummary> {
  ensureNotProduction('load seed', options.databaseUrl, { allowProdFlag: false });
  if (!Number.isInteger(options.tables) || options.tables < 1 || options.tables > 40) {
    throw new Error('load seed: --tables must be a whole number from 1 to 40');
  }
  const log = options.log ?? ((line: string) => console.log(line));
  const pool = createPool(options.databaseUrl);
  const db: Db = createDb(pool);
  try {
    const existing = await db.select({ id: tournaments.id }).from(tournaments).limit(1);
    if (existing.length > 0) {
      throw new Error(
        'load seed: this database already holds a tournament; the seed never changes existing data. Use a fresh database.',
      );
    }

    const tournamentId = generateTournamentId();
    await db.insert(tournaments).values({
      id: tournamentId,
      name: 'Choppa (záťažový test)',
      date: '2026-12-29',
      venue: 'Bratislava',
      status: 'Running',
      settings: '{}',
      // The registration window is not used by the load test; this is not a hash of any real key.
      registrationKeyHash: `load-test-${randomUUID()}`,
      refereePinHash: await hashPin(options.pin),
      pinVersion: 1,
    });

    await db
      .insert(tables)
      .values(
        Array.from({ length: options.tables }, (_, i) => ({
          id: `load-table-${i + 1}`,
          tournamentId,
          label: String(i + 1),
        })),
      );

    const service = createDivisionsService();
    const summary: SeedSummary = {
      tables: options.tables,
      divisions: 0,
      groups: 0,
      players: 0,
      matches: 0,
    };
    for (const division of DIVISIONS) {
      await db.insert(divisions).values({
        id: division.id,
        tournamentId,
        name: division.name,
        stage: 'pool',
        qualifiersMode: 'per_group',
        qualifiersCount: 2,
        tieDecider: 'head_to_head',
      });
      summary.divisions++;
      const names = syntheticNames(division.sex);
      for (let g = 0; g * GROUP_SIZE < names.length; g++) {
        const groupId = `${division.id}-g${g + 1}`;
        await db
          .insert(groups)
          .values({
            id: groupId,
            divisionId: division.id,
            name: `${division.groupPrefix}${g + 1}`,
          });
        summary.groups++;
        for (const [position, name] of names
          .slice(g * GROUP_SIZE, (g + 1) * GROUP_SIZE)
          .entries()) {
          const id = randomUUID();
          await db.insert(players).values({ tournamentId,
            id,
            name,
            age: division.age,
            sex: division.sex,
            divisionId: division.id,
            arrivedAt: new Date(), // playing, so present (ADM-021)
            // Nobody opens these players' personal links; a random value that is no hash of any token.
            personalTokenHash: `load-test-${randomUUID()}`,
          });
          await db
            .insert(groupMemberships)
            .values({ id: randomUUID(), groupId, playerId: id, position: position + 1 });
          summary.players++;
        }
      }
      // DIV-008: locking the groups generates the fixtures and deals them into the table queues (TAB-002).
      const locked = await service.lockDivisionGroupsAndGenerateFixtures(db, division.id);
      summary.matches += locked.matchesCount;
    }
    log(
      `load seed: ${summary.tables} tables, ${summary.divisions} divisions, ${summary.groups} groups, ` +
        `${summary.players} synthetic players, ${summary.matches} matches dealt into the table queues`,
    );
    return summary;
  } finally {
    await closeDb(pool);
  }
}
