import { migrateFromEnvironment } from './migrate-runner.js';

// Command line entry: Compose runs `node apps/server/dist/db/migrate.js` (PLT-008 AC2).
const code = await migrateFromEnvironment(process.env, {
  log: (line) => console.log(line),
  error: (line) => console.error(line),
});
process.exit(code);
