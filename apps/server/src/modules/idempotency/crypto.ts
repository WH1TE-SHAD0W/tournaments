import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** Marks a stored reply as encrypted; rows without it were written before encryption existed. */
export const ENCRYPTED_PREFIX = 'enc1.';

const KEY_LABEL = 'tournaments/idempotency/reply-v1';

let developmentSecret: string | undefined;

/** The server secret the keys come from. Production sets it (env.ts refuses to start without it). */
function serverSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (secret && secret.trim() !== '') return secret;
  // Development and tests without a secret: random per process; stored replies do not survive a restart.
  developmentSecret ??= randomBytes(32).toString('hex');
  return developmentSecret;
}

function derive(label: string): Buffer {
  // HKDF with its own label, so the key is not used for anything else (never derived from the request id).
  return Buffer.from(hkdfSync('sha256', serverSecret(), Buffer.alloc(0), label, 32));
}

/** AES-256-GCM, random 12-byte nonce, the request id as additional authenticated data. */
export function encryptReply(requestId: string, plaintext: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive(KEY_LABEL), nonce);
  cipher.setAAD(Buffer.from(requestId, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ENCRYPTED_PREFIX + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url');
}

/** Returns the plaintext, or null when the value cannot be read (changed secret, other request id, damaged). */
export function decryptReply(requestId: string, stored: string): string | null {
  try {
    const raw = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64url');
    if (raw.length < 12 + 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', derive(KEY_LABEL), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(requestId, 'utf8'));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
