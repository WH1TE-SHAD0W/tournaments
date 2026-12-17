// Copies apps/web/src/locales/<language>/exports.json into dist/locales/<language>/ after tsc,
// so the production server reads the same labels as dev (I18N-001 AC4). Plain node: works on
// Windows and Alpine.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, '..', 'web', 'src', 'locales');
const target = join(root, 'dist', 'locales');

if (!existsSync(source)) {
  console.error(`copy-locales: locales directory not found: ${source}`);
  process.exit(1);
}

let copied = 0;
for (const entry of readdirSync(source, { withFileTypes: true })) {
  const file = join(source, entry.name, 'exports.json');
  if (entry.isDirectory() && existsSync(file)) {
    mkdirSync(join(target, entry.name), { recursive: true });
    cpSync(file, join(target, entry.name, 'exports.json'));
    copied += 1;
  }
}
if (copied === 0) {
  console.error('copy-locales: no exports.json found under apps/web/src/locales/*');
  process.exit(1);
}
console.log(`copy-locales: copied ${copied} exports.json file(s) to dist/locales`);
