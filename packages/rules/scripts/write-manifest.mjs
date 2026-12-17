// Writes dist/package.json next to the output of `tsc -p tsconfig.build.json` (PLT-008 AC1).
// The Dockerfile copies dist/ over the deployed package, so this manifest points at the
// compiled index.js; the source manifest keeps pointing at src/ for development and tests.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const { scripts: _scripts, devDependencies: _devDependencies, types: _types, ...rest } = manifest;
writeFileSync(
  path.join(root, 'dist', 'package.json'),
  `${JSON.stringify({ ...rest, main: './index.js', exports: { '.': { default: './index.js' } } }, null, 2)}\n`,
);
