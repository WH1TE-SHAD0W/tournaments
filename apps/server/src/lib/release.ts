const COMMIT_SHA_RE = /^[0-9a-f]{40}$/;

/**
 * The running version for error reports (PLT-006 item 3): the image tag, a full commit SHA, which Compose passes
 * as `APP_RELEASE`. Anything else (development, a test tag) gives `null`, and reports then carry no version.
 */
export function releaseOf(value: string | null | undefined): string | null {
  const tag = value?.trim() ?? '';
  return COMMIT_SHA_RE.test(tag) ? tag : null;
}
