/**
 * PLT-011 AC3: the one guard of the seed and rehearsal scripts (`pnpm seed`, `pnpm auto-play`, `pnpm load seed`,
 * `pnpm load run`). It is an allow-list (#1007): a script runs only against a target that is positively known not to
 * be production, so it never depends on how the production host happens to be named.
 *
 * A target passes when, in this order:
 *  1. `allowProd` is set (the scripts' `--allow-prod` flag): the one explicit override; or
 *  2. `NODE_ENV` is not `production` (otherwise it is refused, whatever else holds), and
 *  3. the target's host is `localhost`, `127.0.0.1` or `::1` (or a local Unix socket), or
 *  4. `ALLOW_SEED=1` is set, which only the local and staging `.env` (or shell) set, never production's.
 *
 * The messages never contain the target address (it may carry a password or a host name).
 */

/** The opt-in variable that marks a shell or `.env` as local or staging (#1007). */
export const SEED_OPT_IN_VARIABLE = 'ALLOW_SEED';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export interface ProdGuardOptions {
  /** The `--allow-prod` flag: lets the script run against any target. */
  allowProd?: boolean;
  /** Whether the script accepts `--allow-prod`, so the refusal names it (default true). */
  allowProdFlag?: boolean;
  /** Injected for tests; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
}

/**
 * True when the address (a Postgres connection string or an app's http(s) address) points at this machine: its host
 * is exactly `localhost`, `127.0.0.1` or `::1`. A Postgres `?host=` parameter overrides the URL's host (as in libpq);
 * a `?host=/path` is a local Unix socket. Anything that cannot be read (a URL with no host), or names another or
 * several hosts, is not local.
 */
export function isLocalTarget(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return false;
  }
  const hostParam = url.searchParams.get('host');
  if (hostParam !== null) {
    if (hostParam.startsWith('/')) return true;
    return LOCAL_HOSTS.has(hostParam.toLowerCase());
  }
  return LOCAL_HOSTS.has(url.hostname.toLowerCase());
}

export function ensureNotProduction(
  scriptName: string,
  connectionString?: string,
  options: ProdGuardOptions = {},
): void {
  if (options.allowProd) return;

  const env = options.env ?? process.env;
  const target = connectionString || env.DATABASE_URL || '';
  const override = options.allowProdFlag === false ? '' : ' Production itself needs --allow-prod.';

  if (env.NODE_ENV === 'production') {
    throw new Error(
      `PLT-011 AC3: Refusing to run ${scriptName} against production: NODE_ENV is production.${override}`,
    );
  }
  if (isLocalTarget(target)) return;
  if (env[SEED_OPT_IN_VARIABLE] === '1') return;

  throw new Error(
    `PLT-011 AC3: Refusing to run ${scriptName} against production or an unknown target: it is not localhost, ` +
      `127.0.0.1 or ::1, and ${SEED_OPT_IN_VARIABLE}=1 is not set. Set ${SEED_OPT_IN_VARIABLE}=1 only for a local ` +
      `or staging target.${override}`,
  );
}
