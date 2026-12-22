import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { R2Env, ServerEnv } from './env.js';

/**
 * ADM-017 items 2 to 4, SPN-003: where the server keeps uploaded files (diploma templates, sponsor logos), outside Postgres.
 *
 * The browser never gets a bucket URL: the server reads and writes through this interface only. Production uses
 * a private Cloudflare R2 bucket (`createR2BlobStore`); tests, CI and development use `createMemoryBlobStore` and
 * never call R2.
 */
export interface StoredBlob {
  body: Uint8Array;
  contentType: string;
}

export interface BlobCallOptions {
  /** Aborting it ends the call and frees its connection; giving up on the promise alone would keep the connection. */
  signal?: AbortSignal;
}

export interface BlobStore {
  /** Writes (or overwrites) the object at `key`. */
  put(key: string, body: Uint8Array, contentType: string, options?: BlobCallOptions): Promise<void>;
  /** The object at `key`, or null when there is none. */
  get(key: string, options?: BlobCallOptions): Promise<StoredBlob | null>;
  /** Whether an object is at `key`, without reading it. */
  exists(key: string): Promise<boolean>;
  /** Removes the object at `key`; removing a missing object is not an error. */
  delete(key: string, options?: BlobCallOptions): Promise<void>;
  /** Removes every object whose key starts with `prefix` (which ends with `/`); returns how many it removed. */
  deletePrefix(prefix: string): Promise<number>;
}

export type BlobStoreErrorCode = 'BLOB_KEY_INVALID' | 'BLOB_STORE_FAILED';

/**
 * Raised when the store refuses a key or the backend fails. Carries a code only, never the backend's own message,
 * the bucket, the endpoint or a credential (ADM-017 item 2).
 */
export class BlobStoreError extends Error {
  readonly code: BlobStoreErrorCode;

  constructor(code: BlobStoreErrorCode) {
    super(code);
    this.name = 'BlobStoreError';
    this.code = code;
  }
}

/** Key segments: letters, digits, `_`, `-` and `.`, never `.` or `..` alone; joined by single `/`. */
const KEY_PATTERN = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;
const MAX_KEY_LENGTH = 512;

export function isValidBlobKey(key: string): boolean {
  return key.length <= MAX_KEY_LENGTH && KEY_PATTERN.test(key);
}

function assertKey(key: string): void {
  if (!isValidBlobKey(key)) throw new BlobStoreError('BLOB_KEY_INVALID');
}

/** A prefix is a valid key followed by `/`, so `tournaments/a/` never matches `tournaments/ab/…`. */
function assertPrefix(prefix: string): void {
  if (!prefix.endsWith('/') || !isValidBlobKey(prefix.slice(0, -1))) throw new BlobStoreError('BLOB_KEY_INVALID');
}

const TOURNAMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export type DiplomaPlace = 1 | 2 | 3;

/** ADM-017 item 4: every diploma file of a tournament is stored under this prefix. */
export function diplomaPrefix(tournamentId: string): string {
  if (!TOURNAMENT_ID_PATTERN.test(tournamentId)) throw new BlobStoreError('BLOB_KEY_INVALID');
  return `tournaments/${tournamentId}/diplomas/`;
}

/** ADM-017 item 4: `tournaments/<tournamentId>/diplomas/<place>-<sha256>`. */
export function diplomaFileKey(tournamentId: string, place: DiplomaPlace, sha256: string): string {
  if (place !== 1 && place !== 2 && place !== 3) throw new BlobStoreError('BLOB_KEY_INVALID');
  if (!SHA256_PATTERN.test(sha256)) throw new BlobStoreError('BLOB_KEY_INVALID');
  return `${diplomaPrefix(tournamentId)}${place}-${sha256}`;
}

const SPONSOR_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** SPN-003 item 2: every sponsor file of a tournament is stored under this prefix, beside `diplomas/`. */
export function sponsorPrefix(tournamentId: string): string {
  if (!TOURNAMENT_ID_PATTERN.test(tournamentId)) throw new BlobStoreError('BLOB_KEY_INVALID');
  return `tournaments/${tournamentId}/sponsors/`;
}

/** SPN-003 item 4: `tournaments/<tournamentId>/sponsors/<sponsorId>-<sha256>`. */
export function sponsorLogoKey(tournamentId: string, sponsorId: string, sha256: string): string {
  if (!SPONSOR_ID_PATTERN.test(sponsorId) || !SHA256_PATTERN.test(sha256)) throw new BlobStoreError('BLOB_KEY_INVALID');
  return `${sponsorPrefix(tournamentId)}${sponsorId}-${sha256}`;
}

/** ADM-017 item 4: the store of tests, CI and development; it keeps copies, so callers cannot change what is kept. */
export function createMemoryBlobStore(): BlobStore & { keys(): string[] } {
  const objects = new Map<string, StoredBlob>();
  return {
    async put(key, body, contentType) {
      assertKey(key);
      objects.set(key, { body: new Uint8Array(body), contentType });
    },
    async get(key) {
      assertKey(key);
      const found = objects.get(key);
      return found ? { body: new Uint8Array(found.body), contentType: found.contentType } : null;
    },
    async exists(key) {
      assertKey(key);
      return objects.has(key);
    },
    async delete(key) {
      assertKey(key);
      objects.delete(key);
    },
    async deletePrefix(prefix) {
      assertPrefix(prefix);
      let removed = 0;
      for (const key of [...objects.keys()]) {
        if (key.startsWith(prefix)) {
          objects.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
    keys() {
      return [...objects.keys()].sort();
    },
  };
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** The bucket's jurisdiction (`eu`), or undefined for the default endpoint. */
  jurisdiction?: 'eu';
}

/** The R2 settings of the server's `.env` (validated by `parseR2Env`), or null when R2 is not configured. */
export function readR2Config(env: R2Env): R2Config | null {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET) return null;
  return {
    accountId: env.R2_ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucket: env.R2_BUCKET,
    jurisdiction: env.R2_JURISDICTION,
  };
}

/** The part of the S3 client the adapter uses, so tests can hand in a fake and never reach R2. */
export interface S3Sender {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
}

/** The S3 endpoint of the account; a bucket in a jurisdiction answers only at the jurisdiction's endpoint. */
export function r2Endpoint(config: Pick<R2Config, 'accountId' | 'jurisdiction'>): string {
  const jurisdiction = config.jurisdiction ? `.${config.jurisdiction}` : '';
  return `https://${config.accountId}${jurisdiction}.r2.cloudflarestorage.com`;
}

export function createR2Client(config: R2Config): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: r2Endpoint(config),
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // R2 does not accept every checksum the SDK sends by default; send them only where S3 requires them.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 3,
  });
}

/** R2 allows at most 1000 keys per DeleteObjects call, like S3. */
const DELETE_BATCH = 1000;

/** Only a missing key is "not found"; a missing bucket (also a 404) is a configuration error and must fail. */
function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'NoSuchKey';
}

async function readBody(body: unknown): Promise<Uint8Array> {
  if (body instanceof Uint8Array) return body;
  if (body && typeof (body as { transformToByteArray?: unknown }).transformToByteArray === 'function') {
    return (body as { transformToByteArray(): Promise<Uint8Array> }).transformToByteArray();
  }
  throw new BlobStoreError('BLOB_STORE_FAILED');
}

/**
 * ADM-017 items 2 and 3: the private R2 bucket over R2's S3-compatible API. Every backend error becomes
 * `BLOB_STORE_FAILED` without the SDK's message (which can name the bucket or endpoint).
 */
export function createR2BlobStore(config: Pick<R2Config, 'bucket'>, client: S3Sender): BlobStore {
  const Bucket = config.bucket;

  async function call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof BlobStoreError) throw error;
      throw new BlobStoreError('BLOB_STORE_FAILED');
    }
  }

  return {
    async put(key, body, contentType, options) {
      assertKey(key);
      await call(() =>
        client.send(
          new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType, ContentLength: body.byteLength }),
          { abortSignal: options?.signal },
        ),
      );
    },
    async get(key, options) {
      assertKey(key);
      try {
        const out = (await client.send(new GetObjectCommand({ Bucket, Key: key }), { abortSignal: options?.signal })) as {
          Body?: unknown;
          ContentType?: string;
        };
        const body = await readBody(out.Body);
        return { body, contentType: out.ContentType ?? 'application/octet-stream' };
      } catch (error) {
        if (isNotFound(error)) return null;
        if (error instanceof BlobStoreError) throw error;
        throw new BlobStoreError('BLOB_STORE_FAILED');
      }
    },
    async exists(key) {
      assertKey(key);
      try {
        await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return true;
      } catch (error) {
        // HEAD has no body, so a missing key comes back as `NotFound`; a missing bucket stays an error.
        const name = (error as { name?: unknown } | null)?.name;
        if (name === 'NotFound' || name === 'NoSuchKey') return false;
        throw new BlobStoreError('BLOB_STORE_FAILED');
      }
    },
    async delete(key, options) {
      assertKey(key);
      await call(() => client.send(new DeleteObjectCommand({ Bucket, Key: key }), { abortSignal: options?.signal }));
    },
    async deletePrefix(prefix) {
      assertPrefix(prefix);
      return call(async () => {
        let removed = 0;
        let token: string | undefined;
        do {
          const page = (await client.send(
            new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: DELETE_BATCH }),
          )) as { Contents?: Array<{ Key?: string }>; IsTruncated?: boolean; NextContinuationToken?: string };
          const keys = (page.Contents ?? [])
            .map((item) => item.Key)
            .filter((key): key is string => typeof key === 'string' && key.startsWith(prefix));
          if (keys.length > 0) {
            const out = (await client.send(
              new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }),
            )) as { Errors?: unknown[] };
            if (out.Errors && out.Errors.length > 0) throw new BlobStoreError('BLOB_STORE_FAILED');
            removed += keys.length;
          }
          token = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (token);
        return removed;
      });
    },
  };
}

/**
 * The store the server uses: R2 when its four settings are in `.env`; otherwise, outside production, an in-memory
 * store (files are lost on restart; fine for development); in production without R2, null: uploads are off.
 */
export function createBlobStoreFromEnv(env: R2Env & Pick<ServerEnv, 'NODE_ENV'>): BlobStore | null {
  const config = readR2Config(env);
  if (config) return createR2BlobStore(config, createR2Client(config));
  return env.NODE_ENV === 'production' ? null : createMemoryBlobStore();
}
