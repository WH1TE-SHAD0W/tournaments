import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  BlobStoreError,
  createBlobStoreFromEnv,
  createMemoryBlobStore,
  createR2BlobStore,
  diplomaFileKey,
  diplomaPrefix,
  isValidBlobKey,
  r2Endpoint,
  readR2Config,
  sponsorLogoKey,
  sponsorPrefix,
  type BlobStore,
  type S3Sender,
} from './blob-store.js';
import { EnvValidationError, parseR2Env } from './env.js';

const SHA = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
/** Synthetic settings, never a real account or key. */
const R2_ENV = {
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'test-access-key-id',
  R2_SECRET_ACCESS_KEY: 'test-secret-access-key-value',
  R2_BUCKET: 'tournaments-test',
};

const bytes = (text: string) => new TextEncoder().encode(text);

async function codeOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error instanceof BlobStoreError ? error.code : `other:${String(error)}`;
  }
}

/** A fake S3 endpoint: keeps objects in a map and records every command it gets. */
function fakeS3(options: { failWith?: Error; pageSize?: number } = {}) {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  const commands: Array<{ name: string; input: Record<string, unknown> }> = [];
  const sender: S3Sender = {
    async send(command) {
      const name = (command as object).constructor.name;
      const input = (command as { input: Record<string, unknown> }).input;
      commands.push({ name, input });
      if (options.failWith) throw options.failWith;
      if (command instanceof PutObjectCommand) {
        objects.set(String(input.Key), { body: input.Body as Uint8Array, contentType: String(input.ContentType) });
        return {};
      }
      if (command instanceof GetObjectCommand) {
        const found = objects.get(String(input.Key));
        if (!found) throw Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' });
        return { Body: { transformToByteArray: async () => found.body }, ContentType: found.contentType };
      }
      if (command instanceof HeadObjectCommand) {
        if (!objects.has(String(input.Key))) throw Object.assign(new Error('Not Found'), { name: 'NotFound' });
        return {};
      }
      if (command instanceof DeleteObjectCommand) {
        objects.delete(String(input.Key));
        return {};
      }
      if (command instanceof ListObjectsV2Command) {
        const size = options.pageSize ?? 1000;
        const all = [...objects.keys()].filter((key) => key.startsWith(String(input.Prefix))).sort();
        // Like S3, the token marks the last key listed, so deleting between pages skips nothing.
        const after = input.ContinuationToken ? String(input.ContinuationToken) : '';
        const rest = all.filter((key) => key > after);
        const page = rest.slice(0, size);
        const more = rest.length > size;
        return {
          Contents: page.map((Key) => ({ Key })),
          IsTruncated: more,
          NextContinuationToken: more ? page[page.length - 1] : undefined,
        };
      }
      if (command instanceof DeleteObjectsCommand) {
        const del = input.Delete as { Objects: Array<{ Key: string }> };
        for (const { Key } of del.Objects) objects.delete(Key);
        return { Errors: [] };
      }
      throw new Error(`unexpected command ${name}`);
    },
  };
  return { sender, objects, commands };
}

/** The behaviour every store shares (ADM-017 items 2 and 4). */
function sharedContract(label: string, make: () => BlobStore) {
  describe(label, () => {
    it('ADM-017 AC2: puts, gets and overwrites an object with its content type', async () => {
      const store = make();
      const key = diplomaFileKey('t1', 1, SHA);
      await store.put(key, bytes('one'), 'image/png');
      expect(await store.get(key)).toEqual({ body: bytes('one'), contentType: 'image/png' });
      await store.put(key, bytes('two'), 'application/pdf');
      expect(await store.get(key)).toEqual({ body: bytes('two'), contentType: 'application/pdf' });
    });

    it('ADM-017 AC2: a missing object reads as null and deleting it is not an error', async () => {
      const store = make();
      const key = diplomaFileKey('t1', 2, SHA);
      expect(await store.get(key)).toBeNull();
      expect(await store.exists(key)).toBe(false);
      await store.put(key, bytes('x'), 'image/png');
      expect(await store.exists(key)).toBe(true);
      await store.delete(key);
      await expect(store.delete(key)).resolves.toBeUndefined();
    });

    it('ADM-017 AC3: deletePrefix removes only that tournament\'s diploma files', async () => {
      const store = make();
      for (const place of [1, 2, 3] as const) await store.put(diplomaFileKey('t1', place, SHA), bytes('x'), 'image/png');
      await store.put(diplomaFileKey('t10', 1, SHA), bytes('y'), 'image/png');
      await store.put(diplomaFileKey('t2', 1, SHA2), bytes('z'), 'image/png');

      expect(await store.deletePrefix(diplomaPrefix('t1'))).toBe(3);
      for (const place of [1, 2, 3] as const) expect(await store.get(diplomaFileKey('t1', place, SHA))).toBeNull();
      expect(await store.get(diplomaFileKey('t10', 1, SHA))).not.toBeNull();
      expect(await store.get(diplomaFileKey('t2', 1, SHA2))).not.toBeNull();
      expect(await store.deletePrefix(diplomaPrefix('t1'))).toBe(0);
    });

    it('SPN-003 AC2, AC5: sponsor logos have their own path, and removing it leaves the diplomas and other tournaments', async () => {
      const store = make();
      const id = '00000000-0000-4000-8000-000000000001';
      expect(sponsorLogoKey('t1', id, SHA)).toBe(`tournaments/t1/sponsors/${id}-${SHA}`);
      const kept = [diplomaFileKey('t1', 1, SHA), sponsorLogoKey('t10', id, SHA)];
      for (const key of [...kept, sponsorLogoKey('t1', id, SHA)]) await store.put(key, bytes('x'), 'image/png');
      expect(await store.deletePrefix(sponsorPrefix('t1'))).toBe(1);
      for (const key of kept) expect(await store.exists(key)).toBe(true);
      for (const run of [() => sponsorPrefix('../t1'), () => sponsorLogoKey('t1', '../x', SHA), () => sponsorLogoKey('t1', id, 'x')]) {
        expect(await codeOf(async () => run())).toBe('BLOB_KEY_INVALID');
      }
    });

    it('ADM-017 AC4: refuses keys that could escape their prefix', async () => {
      const store = make();
      for (const key of ['', '/abs', 'a//b', 'a/../b', '..', 'a/./b', 'a b', 'a/b/', 'é']) {
        expect(await codeOf(() => store.put(key, bytes('x'), 'image/png'))).toBe('BLOB_KEY_INVALID');
        expect(await codeOf(() => store.get(key))).toBe('BLOB_KEY_INVALID');
        expect(await codeOf(() => store.delete(key))).toBe('BLOB_KEY_INVALID');
      }
      for (const prefix of ['', '/', 'tournaments', 'tournaments/../', 'a//']) {
        expect(await codeOf(() => store.deletePrefix(prefix))).toBe('BLOB_KEY_INVALID');
      }
    });
  });
}

describe('blob store (ADM-017)', () => {
  it('ADM-017 AC4: diploma files live under tournaments/<tournamentId>/diplomas/<place>-<sha256>', () => {
    expect(diplomaFileKey('t-1_x', 3, SHA)).toBe(`tournaments/t-1_x/diplomas/3-${SHA}`);
    expect(diplomaPrefix('t-1_x')).toBe('tournaments/t-1_x/diplomas/');
    expect(isValidBlobKey(diplomaFileKey('t-1_x', 1, SHA))).toBe(true);
  });

  it('ADM-017 AC4: the key helpers refuse a bad tournament id, place or checksum', () => {
    expect(() => diplomaPrefix('../x')).toThrow(BlobStoreError);
    expect(() => diplomaPrefix('')).toThrow(BlobStoreError);
    expect(() => diplomaFileKey('t1', 4 as 1, SHA)).toThrow(BlobStoreError);
    expect(() => diplomaFileKey('t1', 1, 'A'.repeat(64))).toThrow(BlobStoreError);
    expect(() => diplomaFileKey('t1', 1, 'a'.repeat(63))).toThrow(BlobStoreError);
  });

  sharedContract('in-memory store', () => createMemoryBlobStore());
  sharedContract('R2 adapter over a fake S3 endpoint', () => createR2BlobStore({ bucket: 'b' }, fakeS3().sender));

  it.each(['before the answer', 'in the middle of the body'])('SPN-005 AC4: aborting a call to a bucket that stalls %s closes its connection', async (when) => {
    const open = new Set<Socket>();
    const server = createServer((_req, res) => {
      if (when !== 'before the answer') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '1000' });
        res.write('part');
      }
    });
    server.on('connection', (socket) => {
      open.add(socket);
      socket.on('close', () => open.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const client = new S3Client({
      region: 'auto',
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      forcePathStyle: true,
      credentials: { accessKeyId: 'example-not-a-secret', secretAccessKey: 'example-not-a-secret' },
    });
    try {
      const controller = new AbortController();
      const reading = codeOf(() => createR2BlobStore({ bucket: 'b' }, client).get('t/logo', { signal: controller.signal }));
      await vi.waitFor(() => expect(open.size).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 100));
      controller.abort();
      expect(await reading).toBe('BLOB_STORE_FAILED');
      await vi.waitFor(() => expect(open.size).toBe(0));
    } finally {
      client.destroy();
      for (const socket of open) socket.destroy();
      server.close();
    }
  });

  it('ADM-017 AC4: the in-memory store keeps its own copy of the bytes', async () => {
    const store = createMemoryBlobStore();
    const body = bytes('abc');
    const key = diplomaFileKey('t1', 1, SHA);
    await store.put(key, body, 'image/png');
    body[0] = 0;
    const read = await store.get(key);
    expect(read?.body).toEqual(bytes('abc'));
    read!.body[1] = 0;
    expect((await store.get(key))?.body).toEqual(bytes('abc'));
    expect(store.keys()).toEqual([key]);
  });

  it('ADM-017 AC2: the R2 adapter sends the bucket, key, content type and length to S3', async () => {
    const s3 = fakeS3();
    const store = createR2BlobStore({ bucket: 'tournaments-test' }, s3.sender);
    const key = diplomaFileKey('t1', 1, SHA);
    await store.put(key, bytes('abcd'), 'image/jpeg');
    expect(s3.commands[0]).toMatchObject({
      name: 'PutObjectCommand',
      input: { Bucket: 'tournaments-test', Key: key, ContentType: 'image/jpeg', ContentLength: 4 },
    });
  });

  it('ADM-017 AC3: deletePrefix pages through the listing and deletes in batches', async () => {
    const s3 = fakeS3({ pageSize: 2 });
    const store = createR2BlobStore({ bucket: 'b' }, s3.sender);
    for (const place of [1, 2, 3] as const) await store.put(diplomaFileKey('t1', place, SHA), bytes('x'), 'image/png');
    expect(await store.deletePrefix(diplomaPrefix('t1'))).toBe(3);
    expect(s3.objects.size).toBe(0);
    const names = s3.commands.map((c) => c.name).filter((n) => n !== 'PutObjectCommand');
    expect(names).toEqual(['ListObjectsV2Command', 'DeleteObjectsCommand', 'ListObjectsV2Command', 'DeleteObjectsCommand']);
  });

  it('ADM-017 AC2: a backend failure is BLOB_STORE_FAILED without the backend message', async () => {
    const leaky = new Error('Access denied for tournaments-test at 0123456789abcdef.r2.cloudflarestorage.com');
    const store = createR2BlobStore({ bucket: 'tournaments-test' }, fakeS3({ failWith: leaky }).sender);
    const key = diplomaFileKey('t1', 1, SHA);
    for (const run of [
      () => store.put(key, bytes('x'), 'image/png'),
      () => store.get(key),
      () => store.delete(key),
      () => store.deletePrefix(diplomaPrefix('t1')),
    ]) {
      const error = await run().then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(BlobStoreError);
      expect((error as Error).message).toBe('BLOB_STORE_FAILED');
      expect(String((error as Error).stack)).not.toContain('r2.cloudflarestorage.com');
    }
  });

  it('ADM-017 AC2: a missing bucket is BLOB_STORE_FAILED, not an absent file', async () => {
    const noBucket = Object.assign(new Error('The specified bucket does not exist'), {
      name: 'NoSuchBucket',
      $metadata: { httpStatusCode: 404 },
    });
    const store = createR2BlobStore({ bucket: 'b' }, fakeS3({ failWith: noBucket }).sender);
    expect(await codeOf(() => store.get(diplomaFileKey('t1', 1, SHA)))).toBe('BLOB_STORE_FAILED');
    expect(await codeOf(() => store.exists(diplomaFileKey('t1', 1, SHA)))).toBe('BLOB_STORE_FAILED');
  });

  it('ADM-017 AC2: a DeleteObjects answer with errors fails the prefix delete', async () => {
    const s3 = fakeS3();
    const store = createR2BlobStore({ bucket: 'b' }, {
      async send(command) {
        if (command instanceof DeleteObjectsCommand) return { Errors: [{ Key: 'k', Code: 'InternalError' }] };
        return s3.sender.send(command);
      },
    });
    await store.put(diplomaFileKey('t1', 1, SHA), bytes('x'), 'image/png');
    expect(await codeOf(() => store.deletePrefix(diplomaPrefix('t1')))).toBe('BLOB_STORE_FAILED');
  });
});

describe('R2 settings (ADM-017 item 2)', () => {
  it('ADM-017 AC2: without the R2 settings R2 is off: memory store outside production, none in production', () => {
    const r2 = parseR2Env({});
    expect(readR2Config(r2)).toBeNull();
    expect(createBlobStoreFromEnv({ ...r2, NODE_ENV: 'development' })).not.toBeNull();
    expect(createBlobStoreFromEnv({ ...r2, NODE_ENV: 'test' })).not.toBeNull();
    expect(createBlobStoreFromEnv({ ...r2, NODE_ENV: 'production' })).toBeNull();
  });

  it('ADM-017 AC2: all four settings make an R2 store without calling R2', () => {
    const env = parseR2Env({ ...R2_ENV });
    expect(readR2Config(env)).toEqual({
      accountId: R2_ENV.R2_ACCOUNT_ID,
      accessKeyId: R2_ENV.R2_ACCESS_KEY_ID,
      secretAccessKey: R2_ENV.R2_SECRET_ACCESS_KEY,
      bucket: R2_ENV.R2_BUCKET,
    });
    expect(createBlobStoreFromEnv({ ...env, NODE_ENV: 'production' })).not.toBeNull();
  });

  it('ADM-017 AC2: R2_JURISDICTION=eu selects the EU endpoint; empty keeps the default endpoint', () => {
    const eu = readR2Config(parseR2Env({ ...R2_ENV, R2_JURISDICTION: 'eu' }));
    expect(eu?.jurisdiction).toBe('eu');
    expect(r2Endpoint(eu!)).toBe(`https://${R2_ENV.R2_ACCOUNT_ID}.eu.r2.cloudflarestorage.com`);
    expect(readR2Config(parseR2Env({ ...R2_ENV, R2_JURISDICTION: ' EU ' }))?.jurisdiction).toBe('eu');

    const plain = readR2Config(parseR2Env({ ...R2_ENV, R2_JURISDICTION: '' }));
    expect(plain?.jurisdiction).toBeUndefined();
    expect(r2Endpoint(plain!)).toBe(`https://${R2_ENV.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`);
    expect(createBlobStoreFromEnv({ ...parseR2Env({ ...R2_ENV, R2_JURISDICTION: 'eu' }), NODE_ENV: 'production' })).not.toBeNull();
  });

  it('ADM-017 AC2: an unknown R2_JURISDICTION stops the start, naming only the variable', () => {
    const error = (() => {
      try {
        parseR2Env({ ...R2_ENV, R2_JURISDICTION: 'mars' });
        return null;
      } catch (caught) {
        return caught as EnvValidationError;
      }
    })();
    expect(error).toBeInstanceOf(EnvValidationError);
    expect(error!.issues.map((i) => i.variable)).toEqual(['R2_JURISDICTION']);
    expect(error!.message).not.toContain('mars');
  });

  it('ADM-017 AC2: empty values count as absent', () => {
    const env = parseR2Env({ R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: ' ', R2_SECRET_ACCESS_KEY: '', R2_BUCKET: '' });
    expect(readR2Config(env)).toBeNull();
  });

  it('ADM-017 AC2: a partial or malformed R2 setting stops the start, naming the variables but never a value', () => {
    const partial = (() => {
      try {
        parseR2Env({ R2_ACCOUNT_ID: R2_ENV.R2_ACCOUNT_ID, R2_SECRET_ACCESS_KEY: R2_ENV.R2_SECRET_ACCESS_KEY });
        return null;
      } catch (error) {
        return error as EnvValidationError;
      }
    })();
    expect(partial).toBeInstanceOf(EnvValidationError);
    expect(partial!.issues.map((i) => i.variable).sort()).toEqual(['R2_ACCESS_KEY_ID', 'R2_BUCKET']);
    expect(partial!.message).not.toContain(R2_ENV.R2_SECRET_ACCESS_KEY);
    expect(partial!.message).not.toContain(R2_ENV.R2_ACCOUNT_ID);

    expect(() => parseR2Env({ ...R2_ENV, R2_ACCOUNT_ID: 'not-an-account' })).toThrow(EnvValidationError);
    expect(() => parseR2Env({ ...R2_ENV, R2_BUCKET: 'Bad_Bucket' })).toThrow(EnvValidationError);
  });
});
