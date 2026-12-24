import type { ZodError } from 'zod';

/**
 * What a log line may say about an error (PRV-005 item 3): its class, its code and where it was thrown. Never the
 * message or an own property, which can quote the values that failed (a Drizzle error holds the query and its values).
 */

/** An error code as Node, Postgres and Drizzle write them (`ECONNREFUSED`, `42P01`): anything else could be data. */
const CODE_RE = /^[A-Z0-9_]{2,60}$/;
const CLASS_RE = /^[A-Za-z_$][\w$]{0,79}$/;
/** The position at the end of a V8 stack line, `… (file:line:column)` or `at file:line:column`: a file, never a name. */
const POSITION_RE = /^\s+at (?:async |.*\()?((?:file:\/\/|node:|\/|[A-Za-z]:[\\/])[^()]*:\d+:\d+)\)?$/;

/**
 * A public answer that does not match its schema (PRV-001 AC2, #1538): nothing is sent. It carries zod's issue codes
 * and paths only, never the value or an unknown key.
 */
export class PublicAnswerError extends Error {
  readonly issues: Array<{ code: string; path: string }>;

  constructor(cause: ZodError) {
    super('PUBLIC_ANSWER_INVALID', { cause });
    this.name = 'PublicAnswerError';
    // One wrong field in a list gives an issue per row: the first few name the fault.
    this.issues = cause.issues.slice(0, 10).map((issue) => ({ code: issue.code, path: issue.path.join('.') }));
  }
}

/** The class of an error (`DrizzleQueryError`; its `name` is often plain `Error`), or the type of another thrown value. */
export function errorClass(err: unknown): string {
  if (!(err instanceof Error)) return err === null ? 'null' : typeof err;
  const name: unknown = err.constructor?.name;
  return typeof name === 'string' && CLASS_RE.test(name) ? name : 'Error';
}

/** The error's code: its own, or that of the cause Drizzle wraps. */
export function errorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current !== null && typeof current === 'object'; depth += 1) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === 'string' && CODE_RE.test(code)) return code;
    current = cause;
  }
  return undefined;
}

/**
 * The stack's own lines, innermost first. The message opens the stack text, so it is cut away first: a message of
 * several lines could hold one that looks like a position.
 */
function stackLines(err: unknown): string[] {
  if (!(err instanceof Error) || typeof err.stack !== 'string') return [];
  const { stack, message } = err;
  const at = message ? stack.indexOf(message) : -1;
  const frames = at >= 0 ? stack.slice(at + message.length) : stack;
  return frames.split('\n').filter((line) => POSITION_RE.test(line));
}

/** Where the error was thrown, innermost first, as `file:line:column`. */
export function stackPositions(err: unknown, limit = 10): string[] {
  return stackLines(err)
    .slice(0, limit)
    .map((line) => POSITION_RE.exec(line)![1]!.replace(/^file:\/\//, ''));
}

/** In a package that is not ours: the image keeps the rules at `node_modules/@tournaments/rules`. */
const PACKAGE_RE = /[\\/]node_modules[\\/](?!@tournaments[\\/])(?!.*[\\/]node_modules[\\/])/;

/**
 * The innermost position in our own code: not in a package, not in Node. A database error is often thrown where only the
 * driver is on the stack, so the errors it wraps are read too.
 */
export function ownPosition(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    const own = stackPositions(current, Infinity).find((at) => !at.startsWith('node:') && !PACKAGE_RE.test(at));
    if (own) return own;
    current = current.cause;
  }
  return undefined;
}

/**
 * A copy of the error for Sentry with only what may leave: the class, the code in place of the message, the stack's own
 * lines, and the same for its causes. Sentry reads frames from the whole stack text, message included, so a value in
 * the message (`params: Donat Kováč`) would be sent as a file name if it were given the error itself.
 */
export function safeError(err: unknown, depth = 0): Error {
  const cause = (err as { cause?: unknown } | null)?.cause;
  const safe = new Error(errorCode(err) ?? '', cause instanceof Error && depth < 5 ? { cause: safeError(cause, depth + 1) } : undefined);
  safe.name = errorClass(err);
  safe.stack = [safe.name, ...stackLines(err)].join('\n');
  return safe;
}
