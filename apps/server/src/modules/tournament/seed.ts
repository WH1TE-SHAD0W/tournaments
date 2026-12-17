import { createPool, createDb, closeDb } from '../../lib/db.js';
import { ensureNotProduction } from '../../lib/prod-guard.js';
import { requireDatabaseUrl } from '../../lib/database-url.js';
import { pathToFileURL } from 'node:url';
import { tournaments } from './schema.js';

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

export async function seedTournament(connectionString?: string, options: { allowProd?: boolean } = {}) {
  ensureNotProduction('seed', connectionString, options);

  const connStr = connectionString || requireDatabaseUrl();
  const pool = createPool(connStr);
  const db = createDb(pool);

  try {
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

    const tournamentData = {
      id: 'current',
      name: 'Slovenský pohár 2026',
      date: '2026-12-29',
      venue: 'Bratislava',
      status: 'Draft' as const,
      settings: JSON.stringify(settings),
      registrationKeyHash: 'dummy_reg_hash',
      refereePinHash: 'dummy_pin_hash',
      pinVersion: 1,
      singletonKey: true as const,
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
  seedTournament(databaseUrl, { allowProd })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed failed:', err.message);
      process.exit(1);
    });
}
