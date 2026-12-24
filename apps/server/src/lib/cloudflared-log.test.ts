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
];
/** The note stands within this many lines after the command. */
const NEAR = 40;

const steps = readdirSync(RUNBOOKS)
  .filter((file) => file.endsWith('.md'))
  .flatMap((file) => {
    const lines = readFileSync(resolve(RUNBOOKS, file), 'utf8').split(/\r?\n/);
    return lines.flatMap((line, index) =>
      SHOWS_LOG.some((pattern) => pattern.test(line)) && !line.startsWith('Next: ')
        ? [{ name: `${file}:${index + 1}`, after: lines.slice(index, index + NEAR).join('\n') }]
        : [],
    );
  });

describe("cloudflared's log is private (PRV-005 item 6, #1544)", () => {
  it('PRV-005 AC6: the runbook steps that show it are found', () => {
    for (const file of ['server-setup.md', 'deploy-and-rollback.md', 'cluster.md']) {
      expect(steps.some((step) => step.name.startsWith(file)), file).toBe(true);
    }
  });

  it.each(steps)('PRV-005 AC6: $name says that what it shows is private', ({ after }) => {
    // Up to the next heading: a note in another section does not count.
    const section = after.split(/\n#{2,3} /, 1)[0] ?? '';
    expect(section).toMatch(/private\s*(?:\*\*\s*)?\(PRV-005 item 6/);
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
