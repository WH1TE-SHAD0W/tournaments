import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { DATABASE_URL_MISSING_MESSAGE, requireDatabaseUrl } from './database-url.js';

const LOCAL_URL = 'postgres://tournaments:tournaments@localhost:5432/tournaments';

/** The environment of a child process, without DATABASE_URL. */
function envWithoutDatabaseUrl(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  return env;
}

describe('#730: a missing DATABASE_URL stops with one clear message', () => {
  it('#730: returns the trimmed value when it is set', () => {
    assert.equal(requireDatabaseUrl({ DATABASE_URL: `  ${LOCAL_URL}  ` }), LOCAL_URL);
  });

  it('#730: throws the message when the variable is missing, empty or blank, and never prints a value', () => {
    for (const env of [{}, { DATABASE_URL: '' }, { DATABASE_URL: '   ' }]) {
      assert.throws(
        () => requireDatabaseUrl(env),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.equal(err.message, DATABASE_URL_MISSING_MESSAGE);
          assert.match(err.message, /\bDATABASE_URL\b/);
          assert.match(err.message, /pnpm db:up/);
          assert.doesNotMatch(err.message, /postgres/i);
          return true;
        },
      );
    }
  });

  it('#730: the test database helper stops before it connects when the variable is missing', async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const { createTestDatabase } = await import('./test-db.js');
      await assert.rejects(createTestDatabase(), { message: DATABASE_URL_MISSING_MESSAGE });
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });

  it('#730: the app stops with the message when it has no database and the variable is missing', async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const { createApp } = await import('../app.js');
      assert.throws(() => createApp(), { message: DATABASE_URL_MISSING_MESSAGE });
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });

  it('#730: the seed stops with the message when no connection string is given and the variable is missing', async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const { seedTournament } = await import('../modules/tournament/seed.js');
      await assert.rejects(seedTournament(), { message: DATABASE_URL_MISSING_MESSAGE });
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
  });

  it('#730: the admin CLI exits 1 with one line naming the variable, before it asks for anything', () => {
    const path = fileURLToPath(new URL('../modules/auth/cli-create-admin.ts', import.meta.url));
    const result = spawnSync(process.execPath, ['--import', 'tsx', path], {
      env: envWithoutDatabaseUrl(),
      input: '',
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /DATABASE_URL/);
    assert.match(result.stderr, /pnpm db:up/);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /postgres(ql)?:\/\//);
    assert.doesNotMatch(result.stdout, /Admin email/);
  });

  it('#730: the seed script exits 1 with the message when run directly without the variable', () => {
    const path = fileURLToPath(new URL('../modules/tournament/seed.ts', import.meta.url));
    const result = spawnSync(process.execPath, ['--import', 'tsx', path], {
      env: envWithoutDatabaseUrl(),
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /DATABASE_URL/);
    assert.match(result.stderr, /pnpm db:up/);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /postgres(ql)?:\/\//);
  });
});
