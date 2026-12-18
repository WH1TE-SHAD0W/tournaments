import { createPool, createDb, closeDb } from '../../lib/db.js';
import { ensureNotProduction } from '../../lib/prod-guard.js';
import { requireDatabaseUrl } from '../../lib/database-url.js';
import { pathToFileURL } from 'node:url';
import { tournaments } from './schema.js';
import { currentTournamentId, generateTournamentId, NO_TOURNAMENT_ID } from '../../lib/current-tournament.js';

const SLOVAK_NAMES = [
  { firstName: 'Jozef', lastName: 'Horváth' },
  { firstName: 'Mária', lastName: 'Kováčová' },
  { firstName: 'Peter', lastName: 'Novák' },
  { firstName: 'Lucia', lastName: 'Szabová' },
  { firstName: 'Martin', lastName: 'Tóth' },
  { firstName: 'Zuzana', lastName: 'Balážová' },
  { firstName: 'Ján', lastName: 'Varga' },
  { firstName: 'Katarína', lastName: 'Molnárová' },
];

const DEFAULT_DIVISIONS = [
  { id: 'muzia-A', name: 'Muži A', type: 'singles' },
  { id: 'muzia-B', name: 'Muži B', type: 'singles' },
  { id: 'zeny', name: 'Ženy', type: 'singles' },
  { id: 'junior', name: 'Juniori', type: 'singles' },
];

export interface SeedTournamentOptions {
  /** `--allow-prod`: the guard's one explicit override (PLT-011 AC3). */
  allowProd?: boolean;
  /** `--replace`: overwrite the name, date, venue and settings of a tournament that already exists (#1007). */
  replace?: boolean;
}

export const SEED_EXISTING_TOURNAMENT_MESSAGE =
  'seed: this database already holds a tournament; nothing was changed. Run with --replace to overwrite its name, date, venue and settings.';

export async function seedTournament(connectionString?: string, options: SeedTournamentOptions = {}) {
  const connStr = connectionString || requireDatabaseUrl();
  ensureNotProduction('seed', connStr, { allowProd: options.allowProd });

  const pool = createPool(connStr);
  const db = createDb(pool);

  try {
    // #1007: like `pnpm load seed`, never change an existing tournament unless asked to.
    if (!options.replace) {
      const existing = await db.select({ id: tournaments.id }).from(tournaments).limit(1);
      if (existing.length > 0) {
        throw new Error(SEED_EXISTING_TOURNAMENT_MESSAGE);
      }
    }

    const divisionsWithPlayers = DEFAULT_DIVISIONS.map((div) => {
      const divisionPlayers = SLOVAK_NAMES.map((name, nameIndex) => ({
        id: `player-${div.id}-${nameIndex + 1}`,
        firstName: name.firstName,
        lastName: name.lastName,
        email: `${name.firstName.toLowerCase()}.${name.lastName.toLowerCase()}-example.test`,
      }));
      return {
        ...div,
        players: divisionPlayers,
      };
    });

    const settings = {
      divisions: divisionsWithPlayers,
      targetGroupSize: 4,
    };

    // `--replace` overwrites the existing tournament; otherwise a new one gets a generated id (ADM-002 item 4).
    const existingId = await currentTournamentId(db);
    const tournamentData = {
      id: existingId === NO_TOURNAMENT_ID ? generateTournamentId() : existingId,
      name: 'Slovenský pohár 2026',
      date: '2026-12-29',
      venue: 'Bratislava',
      status: 'Draft' as const,
      settings: JSON.stringify(settings),
      registrationKeyHash: 'dummy_reg_hash',
      refereePinHash: 'dummy_pin_hash',
      pinVersion: 1,
    };

    await db
      .insert(tournaments)
      .values(tournamentData)
      .onConflictDoUpdate({
        target: tournaments.id,
        set: {
          name: tournamentData.name,
          date: tournamentData.date,
          venue: tournamentData.venue,
          settings: tournamentData.settings,
        },
      });

    console.log('Successfully seeded tournament with Slovak players in default divisions.');
    return tournamentData;
  } finally {
    await closeDb(pool);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let databaseUrl: string;
  try {
    databaseUrl = requireDatabaseUrl();
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'DATABASE_URL is not set.');
    process.exit(1);
  }
  const allowProd = process.argv.includes('--allow-prod');
  const replace = process.argv.includes('--replace');
  seedTournament(databaseUrl, { allowProd, replace })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed failed:', err.message);
      process.exit(1);
    });
}
