import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * Encryption for single sensitive fields (bank account numbers). AES-256-GCM
 * with a random IV per value; the stored form is "v1:<iv>:<tag>:<ciphertext>"
 * in base64. The key is FIELD_ENCRYPTION_KEY: 32 random bytes, base64.
 * Generate one with:  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 *
 * Losing the key loses the data. Keep it in the hosting secret store and a
 * second safe place, never in the repository.
 */

function key(): Buffer | null {
  const raw = process.env.FIELD_ENCRYPTION_KEY;
  if (!raw) return null;
  const k = Buffer.from(raw, 'base64');
  if (k.length !== 32) throw new Error('FIELD_ENCRYPTION_KEY must be 32 bytes, base64.');
  return k;
}

export function encryptionReady(): boolean {
  try {
    return key() !== null;
  } catch {
    return false;
  }
}

export function encryptField(plain: string): string {
  const k = key();
  if (!k) throw new Error('FIELD_ENCRYPTION_KEY is not set.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function decryptField(stored: string): string {
  const k = key();
  if (!k) throw new Error('FIELD_ENCRYPTION_KEY is not set.');
  const [v, iv, tag, ct] = stored.split(':');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Not an encrypted field.');
  const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}
