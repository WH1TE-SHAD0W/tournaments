import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { createDb, createPool } from '../../lib/db.js';
import { createAdminAccount } from './create-admin.js';

async function main() {
  const rl = readline.createInterface({ input, output });
  const pool = createPool(process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments');
  try {
    const email = await rl.question('Admin email: ');
    const password = await rl.question('Admin password: ');
    const nameInput = await rl.question('Admin name [Admin User]: ');

    if (!email.trim() || !password) {
      console.error('Error: Email and password are required.');
      process.exit(1);
    }

    await createAdminAccount(email, password, nameInput, createDb(pool));
    console.log('Admin account created successfully.');
  } catch (err) {
    console.error('Failed to create admin account:', err instanceof Error ? err.message : 'unknown error');
    process.exit(1);
  } finally {
    rl.close();
    await pool.end();
  }
}

main();
