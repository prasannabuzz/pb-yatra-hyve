import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { AppError } from './errors';

/**
 * Authenticated encryption for secrets at rest (AES-256-GCM).
 * Format: v1.<keyId>.<iv>.<tag>.<ciphertext> (base64url parts). `context` is bound as associated data,
 * so a ciphertext copied to another record (e.g. another supplier) fails to decrypt.
 */

export function parseKey(raw: string): Buffer {
  const t = raw.trim();
  const buf = /^[0-9a-fA-F]{64}$/.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64');
  if (buf.length !== 32) throw new Error('Secret key must be 32 bytes (base64 or 64 hex characters)');
  return buf;
}

export const keyId = (key: Buffer) => createHash('sha256').update(key).digest('hex').slice(0, 12);

export class SecretBox {
  private readonly current: Buffer | null;
  private readonly keys = new Map<string, Buffer>();

  constructor(currentKey?: string | null, previousKey?: string | null) {
    this.current = currentKey ? parseKey(currentKey) : null;
    for (const k of [this.current, previousKey ? parseKey(previousKey) : null]) if (k) this.keys.set(keyId(k), k);
  }

  get available(): boolean {
    return this.current !== null;
  }

  get currentKeyId(): string | null {
    return this.current ? keyId(this.current) : null;
  }

  seal(plaintext: string, context: string): { encrypted: string; keyId: string } {
    if (!this.current) throw new AppError('PROVIDER_NOT_CONFIGURED', 'SUPPLIER_CREDENTIALS_KEY is not set, so credentials cannot be stored');
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.current, iv);
    c.setAAD(Buffer.from(context, 'utf8'));
    const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
    const id = keyId(this.current);
    const b = (x: Buffer) => x.toString('base64url');
    return { encrypted: ['v1', id, b(iv), b(c.getAuthTag()), b(ct)].join('.'), keyId: id };
  }

  open(sealed: string, context: string): string {
    const [v, id, iv, tag, ct] = sealed.split('.');
    if (v !== 'v1' || !id || !iv || !tag || ct === undefined) throw new Error('Unrecognised secret format');
    const key = this.keys.get(id);
    if (!key) throw new Error(`No key available for secret encrypted with key ${id}`);
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAAD(Buffer.from(context, 'utf8'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  }

  /** True if this secret should be re-encrypted with the current key. */
  needsRotation(sealed: string): boolean {
    return this.current !== null && sealed.split('.')[1] !== keyId(this.current);
  }
}
