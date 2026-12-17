import readline from 'node:readline';
import { Writable } from 'node:stream';
import { stdin as input, stdout as output } from 'node:process';
import { createDb, createPool } from '../../lib/db.js';
import { createAdminAccount } from './create-admin.js';
import { requireDatabaseUrl } from '../../lib/database-url.js';

async function main() {
  let databaseUrl: string;
  try {
    databaseUrl = requireDatabaseUrl();
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'DATABASE_URL is not set.');
    process.exit(1);
  }
  // On a terminal the typed password is not echoed: output is muted while that answer is read.
  let muted = false;
  const sink = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) {
        output.write(chunk);
      }
      done();
    },
  });
  const rl = readline.createInterface({ input, output: input.isTTY ? sink : undefined, terminal: input.isTTY === true });
  // Read line by line from one iterator, so the answers also work when they are piped in.
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (question: string, hidden = false): Promise<string> => {
    output.write(question);
    muted = hidden && input.isTTY === true;
    const next = await lines.next();
    if (muted) {
      output.write('\n');
    }
    muted = false;
    return next.done ? '' : next.value;
  };
  const pool = createPool(databaseUrl);
  try {
    const email = await ask('Admin email: ');
    const password = await ask('Admin password: ', true);
    const nameInput = await ask('Admin name [Admin User]: ');

    if (!email.trim() || !password) {
      console.error('Error: Email and password are required.');
      process.exit(1);
    }

    await createAdminAccount(email, password, nameInput, createDb(pool));
    console.log('\nAdmin account created successfully.');
  } catch (err) {
    console.error('Failed to create admin account:', err instanceof Error ? err.message : 'unknown error');
    process.exit(1);
  } finally {
    rl.close();
    await pool.end();
  }
}

main();
