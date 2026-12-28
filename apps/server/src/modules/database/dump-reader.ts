import { openDump } from './pg-tools.js';

/** An uploaded file that is not a copy of this app's database, or a damaged one (ADM-023 item 5). It says no more. */
export class InvalidDumpError extends Error {
  constructor() {
    super('BACKUP_INVALID');
    this.name = 'InvalidDumpError';
  }
}

/** ADM-023 Default: an unpacked copy larger than this is refused (a small file can unpack to any size). */
const MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024;
/** One row; the app's largest rows are audit entries of a few kB. */
const MAX_LINE_BYTES = 32 * 1024 * 1024;
const NEWLINE = 0x0a;

export interface DumpTable {
  /** `public.players`: the schema and the table, without quotes. */
  name: string;
  columns: string[];
}

export interface DumpHandler {
  /** The rows of `table` follow. */
  table(table: DumpTable): void | Promise<void>;
  /** Whole lines of the table's rows, in the text format of COPY, each with its line end. */
  rows(lines: Buffer): void | Promise<void>;
  /** The table's rows are complete. */
  end(): void | Promise<void>;
}

const IDENT = '(?:[a-z_][a-z0-9_]*|"[A-Za-z0-9_]+")';
const COPY_RE = new RegExp(`^COPY (${IDENT})\\.(${IDENT}) \\((${IDENT}(?:, ${IDENT})*)\\) FROM stdin;$`);
const unquote = (ident: string) => ident.replace(/"/g, '');

/**
 * ADM-023 item 6: reads the rows out of a copy and hands them on. Only the rows, the table names and the column names
 * are taken; every other line `pg_restore` writes (statements a crafted file could hold) is skipped and never run. The
 * names are checked here against a plain pattern, and by the caller against the tables that our own migrations made.
 */
export async function readDump(dump: Buffer, handler: DumpHandler): Promise<void> {
  const source = openDump(dump);
  let total = 0;
  let rest: Buffer = Buffer.alloc(0);
  let inRows = false;
  try {
    for await (const chunk of source.output as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (total > MAX_UNPACKED_BYTES) throw new InvalidDumpError();
      const data = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
      let at = 0;
      let rowsFrom = 0;
      for (let eol = data.indexOf(NEWLINE, at); eol >= 0; eol = data.indexOf(NEWLINE, at)) {
        if (inRows) {
          // `\.` alone on its line ends the rows; inside a value a backslash is always written as `\\`.
          if (eol - at === 2 && data[at] === 0x5c && data[at + 1] === 0x2e) {
            if (at > rowsFrom) await handler.rows(data.subarray(rowsFrom, at));
            await handler.end();
            inRows = false;
          }
        } else {
          const line = data.toString('utf8', at, eol);
          if (line.startsWith('COPY ')) {
            const match = COPY_RE.exec(line);
            if (!match) throw new InvalidDumpError();
            const columns = match[3]!.split(', ').map(unquote);
            await handler.table({ name: `${unquote(match[1]!)}.${unquote(match[2]!)}`, columns });
            inRows = true;
            rowsFrom = eol + 1;
          }
        }
        at = eol + 1;
      }
      if (inRows && at > rowsFrom) await handler.rows(data.subarray(rowsFrom, at));
      rest = data.subarray(at);
      if (rest.length > MAX_LINE_BYTES) throw new InvalidDumpError();
    }
    if (!(await source.finished) || inRows) throw new InvalidDumpError();
  } finally {
    source.stop();
  }
}

export interface DumpSummary {
  tables: Map<string, string[]>;
  /** `created_at` of every migration the copy's database had, oldest first. */
  migrations: number[];
}

export const MIGRATIONS_TABLE = 'drizzle.__drizzle_migrations';

/** Reads the whole copy once without a database: proves it is complete and says what it holds (ADM-023 item 5). */
export async function summariseDump(dump: Buffer): Promise<DumpSummary> {
  const tables = new Map<string, string[]>();
  let migrationRows = '';
  let current: DumpTable | undefined;
  await readDump(dump, {
    table(table) {
      if (tables.has(table.name)) throw new InvalidDumpError();
      tables.set(table.name, table.columns);
      current = table;
    },
    rows(lines) {
      if (current?.name !== MIGRATIONS_TABLE) return;
      migrationRows += lines.toString('utf8');
      if (migrationRows.length > 1024 * 1024) throw new InvalidDumpError();
    },
    end() {
      current = undefined;
    },
  });
  const column = tables.get(MIGRATIONS_TABLE)?.indexOf('created_at') ?? -1;
  if (column < 0) throw new InvalidDumpError();
  const migrations = migrationRows
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => Number(line.split('\t')[column]))
    .sort((a, b) => a - b);
  if (migrations.length === 0 || !migrations.every(Number.isSafeInteger)) throw new InvalidDumpError();
  return { tables, migrations };
}
