/**
 * `pnpm load <seed|run> [options]`: the load test's command line (LIV-010, LIV-008). See `load/README.md`.
 *
 * The address comes from `LOAD_BASE_URL`, the PIN from `REFEREE_PIN` and the database from `DATABASE_URL`: never
 * arguments (shell history, process lists) and never printed. Production is refused (PLT-011 AC3 guard).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureNotProduction } from '../apps/server/src/lib/prod-guard.js';
import { formatReport } from './report.js';
import { RUN_DEFAULTS, type RunOptions } from './run.js';

const HELP = `Load test for 250 viewers and 10 referees (LIV-010) with the tap-to-screen delay (LIV-008).

  DATABASE_URL=… REFEREE_PIN=… pnpm load seed [--tables 10]
      prepares a fresh database: a running tournament, its tables, 64 synthetic players in locked groups

  LOAD_BASE_URL=… REFEREE_PIN=… pnpm load run [options]
      --viewers <n>            viewers (default ${RUN_DEFAULTS.viewers})
      --tv-share <0..1>        share of viewers that act as the TV, following every table (default ${RUN_DEFAULTS.tvShare})
      --referees <n>           referees, one device each (default ${RUN_DEFAULTS.referees})
      --duration <s>           how long the referees tap (default ${RUN_DEFAULTS.durationSeconds})
      --taps-per-second <n>    taps per second of all referees together (default ${RUN_DEFAULTS.tapsPerSecond})
      --ramp-up <s>            viewers connect over this many seconds first (default ${RUN_DEFAULTS.rampUpSeconds})
      --hide-every <s>         a phone hides its tab about once in this many seconds; 0 = never (default ${RUN_DEFAULTS.hideEverySeconds})
      --grace-ms <ms>          wait for the last events after the referees stop (default ${RUN_DEFAULTS.graceMs})
      --label <text>           the run's name in the report (default ${RUN_DEFAULTS.label})
      --tournament <id>        load this tournament (the id in /admin/t/<id>); default: the unscoped addresses
      --out <file.md>          also write the report there (and the same name with .json)
      --smoke                  a short run: 20 viewers, 2 referees, 60 s, 5 s ramp-up

  Exit code: 0 when every check passed, 1 when one failed, 2 for a usage error.`;

/** The shape the live hub accepts for `/ws?tournament=` (LIV-004 item 4). */
const TOURNAMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

function numberArg(flag: string, raw: string | undefined, min: number, max: number): number {
  const n = Number(raw);
  if (raw === undefined || raw.trim() === '' || !Number.isFinite(n) || n < min || n > max) {
    throw new Error(`load: ${flag} needs a number from ${min} to ${max}`);
  }
  return n;
}

export interface ParsedRun {
  options: Omit<RunOptions, 'baseUrl' | 'pin'>;
  out?: string;
}

/** Reads the `run` options. The PIN and the address are never arguments. */
export function parseRunArgs(argv: string[]): ParsedRun {
  const options: ParsedRun['options'] = { ...RUN_DEFAULTS };
  let out: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const eq = arg.indexOf('=');
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const value = () => (eq > 0 ? arg.slice(eq + 1) : argv[++i]);
    switch (flag) {
      case '--':
        break;
      case '--viewers':
        options.viewers = Math.floor(numberArg(flag, value(), 0, 5000));
        break;
      case '--tv-share':
        options.tvShare = numberArg(flag, value(), 0, 1);
        break;
      case '--referees':
        options.referees = Math.floor(numberArg(flag, value(), 1, 40));
        break;
      case '--duration':
        options.durationSeconds = numberArg(flag, value(), 1, 24 * 3600);
        break;
      case '--taps-per-second':
        options.tapsPerSecond = numberArg(flag, value(), 0.01, 100);
        break;
      case '--ramp-up':
        options.rampUpSeconds = numberArg(flag, value(), 0, 3600);
        break;
      case '--hide-every':
        options.hideEverySeconds = numberArg(flag, value(), 0, 24 * 3600);
        break;
      case '--grace-ms':
        options.graceMs = numberArg(flag, value(), 0, 120_000);
        break;
      case '--label':
        options.label = (value() ?? '').trim() || RUN_DEFAULTS.label;
        break;
      case '--tournament': {
        const id = (value() ?? '').trim();
        if (!TOURNAMENT_ID.test(id))
          throw new Error(
            'load: --tournament needs a tournament id (letters, digits, - or _), as in /admin/t/<id>',
          );
        options.tournamentId = id;
        break;
      }
      case '--out':
        out = value();
        if (!out) throw new Error('load: --out needs a file name');
        break;
      case '--smoke':
        Object.assign(options, {
          viewers: 20,
          referees: 2,
          durationSeconds: 60,
          rampUpSeconds: 5,
          label: 'smoke',
        });
        break;
      case '--pin':
      case '--base-url':
        throw new Error(
          'load: give the PIN in REFEREE_PIN and the address in LOAD_BASE_URL, never as arguments',
        );
      default:
        throw new Error(`load: unknown option ${flag}`);
    }
  }
  return { options, out };
}

/** Where pnpm was started (pnpm runs the script inside apps/server). */
const callerDir = () => process.env.INIT_CWD ?? process.cwd();

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv[0] === '--' ? argv.slice(1) : argv;
  if (!command || command === '--help' || command === '-h') {
    console.log(HELP);
    return command ? 0 : 2;
  }
  const pin = process.env.REFEREE_PIN;
  if (!pin) {
    console.error('load: REFEREE_PIN is not set');
    return 2;
  }
  if (command === 'seed') {
    let tables = 10;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === '--') continue;
      if (arg === '--tables') tables = Math.floor(numberArg(arg, rest[++i], 1, 40));
      else if (arg.startsWith('--tables='))
        tables = Math.floor(numberArg('--tables', arg.slice(9), 1, 40));
      else throw new Error(`load: unknown option ${arg}`);
    }
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      console.error('load: DATABASE_URL is not set');
      return 2;
    }
    const { seedLoadTournament } = await import('./seed.js');
    await seedLoadTournament({ databaseUrl, pin, tables });
    return 0;
  }
  if (command === 'run') {
    const parsed = parseRunArgs(rest);
    const baseUrl = process.env.LOAD_BASE_URL ?? '';
    if (!/^https?:\/\/[^/]+/.test(baseUrl)) {
      console.error('load: LOAD_BASE_URL must be the app address, e.g. http://localhost:3000');
      return 2;
    }
    // PLT-011 AC3: only localhost or a shell with ALLOW_SEED=1 (#1007); the load test has no --allow-prod.
    ensureNotProduction('load test', baseUrl, { allowProdFlag: false });
    const signal = { stopped: false };
    process.on('SIGINT', () => {
      if (signal.stopped) process.exit(130);
      signal.stopped = true;
      console.log('load: stopping (Ctrl+C again to quit now)');
    });
    const { runLoad } = await import('./run.js');
    const report = await runLoad({ ...parsed.options, baseUrl, pin, signal });
    const text = formatReport(report);
    console.log(`\n${text}`);
    if (parsed.out) {
      const md = resolve(callerDir(), parsed.out);
      mkdirSync(dirname(md), { recursive: true });
      writeFileSync(md, text);
      writeFileSync(md.replace(/\.md$/i, '') + '.json', `${JSON.stringify(report, null, 2)}\n`);
      console.log(`load: report written to ${parsed.out}`);
    }
    return report.passed ? 0 : 1;
  }
  console.error(`load: unknown command ${command}; use seed or run`);
  return 2;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err: unknown) => {
      // Our own messages and the guard's only; anything else is reduced to its name (it could carry an address).
      const own =
        err instanceof Error &&
        (err.message.startsWith('load') || err.message.startsWith('PLT-011 AC3:'));
      console.error(
        own ? (err as Error).message : `load failed: ${(err as Error)?.name ?? 'Error'}`,
      );
      process.exit(own ? 2 : 1);
    });
}
