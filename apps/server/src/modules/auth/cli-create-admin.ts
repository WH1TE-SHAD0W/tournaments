import readline from 'node:readline';
import { stdin as input, stdout as output } from 'node:process';
import { createDb, createPool } from '../../lib/db.js';
import { createAdminAccount } from './create-admin.js';

async function main() {
  const rl = readline.createInterface({ input });
  // Read line by line from one iterator, so the answers also work when they are piped in.
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (question: string): Promise<string> => {
    output.write(question);
    const next = await lines.next();
    return next.done ? '' : next.value;
  };
  const pool = createPool(process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments');
  try {
    const email = await ask('Admin email: ');
    const password = await ask('Admin password: ');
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
