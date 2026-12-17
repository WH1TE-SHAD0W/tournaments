import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const rulesRoot = resolve(fileURLToPath(new URL('../../../../packages/rules', import.meta.url)));

const tscBin = createRequire(join(rulesRoot, 'package.json')).resolve('typescript/bin/tsc');

describe('PLT-008 AC1: the image can load @tournaments/rules', () => {
  it('PLT-008 AC1: the Dockerfile lays the compiled rules over the deployed package', () => {
    const dockerfile = readFileSync(resolve(rulesRoot, '../../Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(
      /^COPY --from=builder (--chown=node:node )?\/app\/packages\/rules\/dist \.\/apps\/server\/node_modules\/@tournaments\/rules\s*$/m,
    );
  });

  it('PLT-008 AC1: development keeps resolving the rules package to its TypeScript source', () => {
    const manifest = JSON.parse(readFileSync(join(rulesRoot, 'package.json'), 'utf8'));
    expect(manifest.exports['.'].default).toBe('./src/index.ts');
  });

  it('PLT-008 AC1: the compiled rules package loads from node_modules, as in the image', () => {
    execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.build.json'], { cwd: rulesRoot });
    execFileSync(process.execPath, [join(rulesRoot, 'scripts', 'write-manifest.mjs')], { cwd: rulesRoot });

    const sandbox = mkdtempSync(join(tmpdir(), 'rules-image-'));
    try {
      // The Dockerfile copies packages/rules/dist over node_modules/@tournaments/rules.
      const installed = join(sandbox, 'node_modules', '@tournaments', 'rules');
      mkdirSync(installed, { recursive: true });
      cpSync(join(rulesRoot, 'dist'), installed, { recursive: true });

      const script = "import('@tournaments/rules').then((m) => { console.log(Object.keys(m).length); });";
      const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: sandbox,
        encoding: 'utf8',
      });
      expect(Number(output.trim())).toBeGreaterThan(0);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, 60_000);
});
