import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// PRV-005 item 6 (#1544): cloudflared's log may hold a token, so every runbook step that shows it, or the output of a
// failed deploy, says that it is private; and cloudflared keeps its default log level.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const RUNBOOKS = resolve(REPO_ROOT, 'docs/runbooks');

/** A command that prints cloudflared's log, or a deploy or rollback whose failure prints its last lines. */
const SHOWS_LOG = [
  /\blogs\b[^`]*cloudflared/,
  /compose\/deploy\.sh (<stack>|staging|production) </,
  /\binventory\.yml (deploy|rollback)\.yml\b/,
  /deploy-logs\/<sha>\.log/,
  /^\| The deploy fails/i,
];
const isStep = (line: string) =>
  SHOWS_LOG.some((pattern) => pattern.test(line)) && !line.startsWith('Next: ');

const steps = readdirSync(RUNBOOKS)
  .filter((file) => file.endsWith('.md'))
  .flatMap((file) => {
    const lines = readFileSync(resolve(RUNBOOKS, file), 'utf8').split(/\r?\n/);
    return lines.flatMap((line, index) => {
      if (!isStep(line)) return [];
      // The step ends at the next heading or the next such step: a note further on belongs to another one.
      const next = lines.findIndex((other, at) => at > index && (/^#{2,3} /.test(other) || isStep(other)));
      return [{ name: `${file}:${index + 1}`, step: lines.slice(index, next < 0 ? undefined : next).join('\n') }];
    });
  });

describe("cloudflared's log is private (PRV-005 item 6, #1544)", () => {
  it('PRV-005 AC6: the runbook steps that show it are found', () => {
    for (const file of ['server-setup.md', 'deploy-and-rollback.md', 'cluster.md']) {
      expect(steps.some((step) => step.name.startsWith(file)), file).toBe(true);
    }
  });

  it.each(steps)('PRV-005 AC6: $name says that what it shows is private', ({ step }) => {
    expect(step).toMatch(/private\s*(?:\*\*\s*)?\(PRV-005\s+item\s+6/);
  });

  it.each(['compose.yml', 'staging.yml', 'production.yml', 'cluster/cluster.yml'])(
    'PRV-005 AC6: compose/%s leaves cloudflared at its default log level',
    (file) => {
      const text = readFileSync(resolve(REPO_ROOT, 'compose', file), 'utf8');
      expect(text).toMatch(/image: cloudflare\/cloudflared/);
      expect(text).not.toMatch(/loglevel|TUNNEL_LOGLEVEL|TUNNEL_TRANSPORT_LOGLEVEL/i);
    },
  );
});
