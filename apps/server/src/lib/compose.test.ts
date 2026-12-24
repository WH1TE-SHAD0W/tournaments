import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const composeText = readFileSync(resolve(REPO_ROOT, 'compose/compose.yml'), 'utf8');
const envExampleText = readFileSync(resolve(REPO_ROOT, '.env.example'), 'utf8');

function serviceBlock(name: string): string {
  const match = composeText.match(
    new RegExp(`^  ${name}:\\r?\\n([\\s\\S]*?)(?=^  [a-z]+:|^volumes:)`, 'm'),
  );
  if (!match) {
    throw new Error(`Service ${name} not found in compose/compose.yml`);
  }
  return match[1];
}

describe('compose/compose.yml (PLT-008)', () => {
  it('PLT-008 AC2: defines app, postgres 16+ with named volume, one-off migrate before app, and two cloudflared replicas', () => {
    const postgres = serviceBlock('postgres');
    const migrate = serviceBlock('migrate');
    const app = serviceBlock('app');
    const cloudflared1 = serviceBlock('cloudflared-1');
    const cloudflared2 = serviceBlock('cloudflared-2');

    expect(postgres).toMatch(/image:\s*postgres:16/);
    expect(postgres).toContain('tournaments_pgdata:/var/lib/postgresql/data');
    expect(composeText).toMatch(/^volumes:\r?\n\s+tournaments_pgdata:/m);

    expect(migrate).toMatch(/restart:\s*'no'/);
    expect(migrate).toContain('condition: service_healthy');

    expect(app).toContain('migrate:');
    expect(app).toContain('condition: service_completed_successfully');

    expect(cloudflared1).toContain('cloudflare/cloudflared');
    expect(cloudflared1).toContain('${CLOUDFLARE_TUNNEL_TOKEN');
    expect(cloudflared2).toContain('cloudflare/cloudflared');
    expect(cloudflared2).toContain('${CLOUDFLARE_TUNNEL_TOKEN');
    expect(envExampleText).toMatch(/^CLOUDFLARE_TUNNEL_TOKEN=/m);
  });

  it('PLT-008 AC3: parameterizes image tag via IMAGE_TAG for deploy and rollback', () => {
    const migrate = serviceBlock('migrate');
    const app = serviceBlock('app');

    expect(migrate).toContain('${IMAGE_TAG');
    expect(app).toContain('${IMAGE_TAG');
    expect(envExampleText).toMatch(/^IMAGE_TAG=/m);
  });

  it('PLT-008 AC4: reads secrets from .env variables without hardcoded secrets', () => {
    expect(composeText).toContain('${POSTGRES_PASSWORD');
    expect(composeText).toContain('${DATABASE_URL');
    expect(composeText).toContain('${BETTER_AUTH_SECRET');
    expect(composeText).toContain('${REFEREE_COOKIE_SECRET');
    expect(envExampleText).toMatch(/^POSTGRES_PASSWORD=/m);
  });

  it('PLT-008 AC5: exposes no inbound host ports', () => {
    expect(composeText).not.toMatch(/^\s+ports:/m);
  });

  it('PLT-008 AC6: keeps host names in configuration rather than code', () => {
    expect(composeText).toContain('${APP_ORIGIN');
    expect(composeText).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
  });
});

describe('SMTP settings in every Compose file (ADM-001 AC1, #698)', () => {
  const smtpNames = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'];
  const composeExample = readFileSync(resolve(REPO_ROOT, 'compose/.env.example'), 'utf8');

  for (const file of ['compose.yml', 'staging.yml', 'production.yml']) {
    it(`ADM-001 AC1: compose/${file} passes the five SMTP settings to the app as optional`, () => {
      const text = readFileSync(resolve(REPO_ROOT, 'compose', file), 'utf8');
      for (const name of smtpNames) {
        expect(text).toMatch(new RegExp(`^\\s+${name}: \\$\\{${name}:-\\}\\r?$`, 'm'));
      }
    });
  }

  it('ADM-001 AC1: compose/.env.example lists the five SMTP settings empty', () => {
    for (const name of smtpNames) {
      expect(composeExample).toMatch(new RegExp(`^${name}=\\r?$`, 'm'));
    }
  });
});

describe('Postgres keeps the values of a refused row out of its log (PRV-005 item 5, #1543)', () => {
  const composeDir = resolve(REPO_ROOT, 'compose');
  /** The files of the folder that start a Postgres of their own; dev.yml holds synthetic data only. */
  const singleNode = readdirSync(composeDir).filter(
    (file) =>
      file.endsWith('.yml') &&
      file !== 'dev.yml' &&
      /^ {4}image: postgres:/m.test(readFileSync(resolve(composeDir, file), 'utf8')),
  );

  it('PRV-005 AC5: the check covers every single-node stack', () => {
    expect(singleNode.sort()).toEqual(['compose.yml', 'production.yml', 'staging.yml']);
  });

  for (const file of singleNode) {
    it(`PRV-005 AC5: compose/${file} starts Postgres with log_error_verbosity=terse`, () => {
      const text = readFileSync(resolve(composeDir, file), 'utf8');
      const postgres = /^ {2}postgres:\r?\n([\s\S]*?)(?=^ {2}[a-z])/m.exec(text)?.[1] ?? '';
      expect(postgres).toMatch(/^ {4}command: \['postgres', '-c', 'log_error_verbosity=terse'\]\r?$/m);
      expect(text.match(/log_error_verbosity/g)).toHaveLength(1);
    });
  }

  it("PRV-005 AC5: the cluster's Patroni configuration sets it on each node, not only when the cluster is created", () => {
    const text = readFileSync(resolve(composeDir, 'cluster/patroni/patroni.yml.tmpl'), 'utf8');
    // The top-level `postgresql:` section: Patroni applies it at every start; `bootstrap:` only once.
    const local = /^postgresql:\r?\n([\s\S]*?)(?=^[a-z])/m.exec(text)?.[1] ?? '';
    const parameters = /^ {2}parameters:\r?\n((?: {4}.*\r?\n)+)/m.exec(local)?.[1] ?? '';
    expect(parameters).toMatch(/^ {4}log_error_verbosity: terse\r?$/m);
    expect(text.match(/^\s*log_error_verbosity:/gm)).toHaveLength(1);
  });
});
