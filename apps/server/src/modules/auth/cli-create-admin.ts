import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { createAdminAccount } from './create-admin.js';

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    const email = await rl.question('Admin email: ');
    const password = await rl.question('Admin password: ');
    const nameInput = await rl.question('Admin name [Admin User]: ');
    const name = nameInput.trim() || 'Admin User';

    if (!email || !password) {
      console.error('Error: Email and password are required.');
      process.exit(1);
    }

    await createAdminAccount(email.trim(), password.trim(), name);
    console.log('Admin account created successfully.');
  } catch (err) {
    console.error('Failed to create admin account:', err);
    process.exit(1);
  } finally {
    rl.close();
  }
}

main();
