// Copies apps/server/assets/fonts (the PDF exports' self-hosted fonts and their licence, I18N-004) into
// dist/assets/fonts after tsc, so the production image, which keeps only dist and node_modules, has them.
// Plain node: works on Windows and Alpine.
import { cpSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'assets', 'fonts');
const target = join(root, 'dist', 'assets', 'fonts');

if (!existsSync(source) || !readdirSync(source).some((f) => f.endsWith('.ttf'))) {
  console.error(`copy-fonts: no .ttf font found in ${source}`);
  process.exit(1);
}
cpSync(source, target, { recursive: true });
console.log(`copy-fonts: copied ${readdirSync(target).length} file(s) to dist/assets/fonts`);
