/**
 * What a log line may say about an error (PRV-005 item 3): its class, its code and where it was thrown. Never the
 * message or an own property, which can quote the values that failed (a Drizzle error holds the query and its values).
 */

/** An error code as Node, Postgres and Drizzle write them (`ECONNREFUSED`, `42P01`): anything else could be data. */
const CODE_RE = /^[A-Z0-9_]{2,60}$/;
const CLASS_RE = /^[A-Za-z_$][\w$]{0,79}$/;
/** The position at the end of a V8 stack line, `… (file:line:column)` or `at file:line:column`: a file, never a name. */
const POSITION_RE = /^\s+at (?:async |.*\()?((?:file:\/\/|node:|\/|[A-Za-z]:[\\/])[^()]*:\d+:\d+)\)?$/;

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
 * Where the error was thrown, innermost first, as `file:line:column`. The message opens the stack text, so it is cut
 * away first: a message of several lines could hold one that looks like a position.
 */
export function stackPositions(err: unknown, limit = 10): string[] {
  if (!(err instanceof Error) || typeof err.stack !== 'string') return [];
  const { stack, message } = err;
  const at = message ? stack.indexOf(message) : -1;
  const frames = at >= 0 ? stack.slice(at + message.length) : stack;
  const positions: string[] = [];
  for (const line of frames.split('\n')) {
    const position = POSITION_RE.exec(line)?.[1];
    if (position) positions.push(position.replace(/^file:\/\//, ''));
    if (positions.length >= limit) break;
  }
  return positions;
}
