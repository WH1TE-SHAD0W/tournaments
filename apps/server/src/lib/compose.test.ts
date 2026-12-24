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

describe('The app knows its version (PLT-006 item 3, #1545)', () => {
  for (const file of ['compose.yml', 'staging.yml', 'production.yml', 'cluster/cluster.yml']) {
    it(`PLT-006 AC3: compose/${file} passes the image tag to the app, and only to it`, () => {
      const text = readFileSync(resolve(REPO_ROOT, 'compose', file), 'utf8');
      const app = /^ {2}app:\r?\n([\s\S]*?)(?=^ {2}[a-z])/m.exec(text)?.[1] ?? '';
      expect(app).toMatch(/^ {6}APP_RELEASE: \$\{IMAGE_TAG\}\r?$/m);
      expect(text.match(/APP_RELEASE/g)).toHaveLength(1);
    });
  }
});

describe('Both Sentry set-ups get the version (PLT-006 item 3, #1545)', () => {
  // The entry files start a server and a page, so a unit test cannot load them.
  const source = (file: string) => readFileSync(resolve(REPO_ROOT, file), 'utf8').replace(/\s+/g, ' ');

  it('PLT-006 AC3: the server passes APP_RELEASE to its reporter', () => {
    expect(source('apps/server/src/index.ts')).toMatch(
      /createSentryReporter\(\{[^}]*release: releaseOf\(process\.env\.APP_RELEASE\)/,
    );
  });

  it('PLT-006 AC3: the web app passes the version from GET /api/config', () => {
    expect(source('apps/web/src/main.tsx')).toMatch(/initSentry\(\{[^}]*release: releaseFor\(state\)/);
  });
});

describe('Every container limits its own log (PLT-005 item 3, #1545)', () => {
  const composeDir = resolve(REPO_ROOT, 'compose');
  const files = [
    ...readdirSync(composeDir).filter((name) => name.endsWith('.yml')),
    ...readdirSync(resolve(composeDir, 'cluster'))
      .filter((name) => name.endsWith('.yml'))
      .map((name) => `cluster/${name}`),
  ];

  it('PLT-005 AC3: the check covers every Compose file', () => {
    expect(files.sort()).toEqual(['cluster/cluster.yml', 'compose.yml', 'dev.yml', 'production.yml', 'staging.yml']);
  });

  for (const file of files) {
    it(`PLT-005 AC3: every service in compose/${file} keeps at most 3 log files of 10 MB`, () => {
      const text = readFileSync(resolve(composeDir, file), 'utf8').replaceAll('\r\n', '\n');
      expect(text).toContain(
        "\nx-log-limit: &log-limit\n  driver: json-file\n  options:\n    max-size: 10m\n    max-file: '3'\n",
      );
      const services = /^services:\n([\s\S]*?)(?=^\S|(?![\s\S]))/m.exec(text)?.[1] ?? '';
      const blocks = services.split(/^(?= {2}[a-z0-9-]+:$)/m).filter((block) => /^ {2}[a-z]/.test(block));
      expect(blocks.length).toBeGreaterThan(0);
      for (const block of blocks) {
        expect(block, block.split('\n', 1)[0]).toMatch(/^ {4}logging: \*log-limit$/m);
      }
    });
  }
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
