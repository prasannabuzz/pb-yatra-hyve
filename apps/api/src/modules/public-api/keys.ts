import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import type { ApiEnvironment } from '@yatrahyve/shared';

/**
 * API keys (7.3). A key looks like `yh_live_3f9a1c2b_<secret>` (`yh_test_…` for a sandbox client): the first part
 * is public and finds the key, the secret is 32 random bytes. Only the secret's SHA-256 is stored, so a leaked
 * database doesn't leak working keys; the full key is shown once, when it is made.
 */

const KEY_RE = /^(yh_(live|test)_[0-9a-f]{8})_([A-Za-z0-9_-]{43})$/;

export const keyPrefix = (env: ApiEnvironment) => `yh_${env === 'LIVE' ? 'live' : 'test'}_${randomBytes(4).toString('hex')}`;
export const hashSecret = (secret: string) => createHash('sha256').update(secret, 'utf8').digest('hex');

export function newKey(env: ApiEnvironment) {
  const prefix = keyPrefix(env);
  const secret = randomBytes(32).toString('base64url');
  return { prefix, secretHash: hashSecret(secret), last4: secret.slice(-4), full: `${prefix}_${secret}` };
}

export function parseKey(raw: string): { prefix: string; environment: ApiEnvironment; secret: string } | null {
  const m = KEY_RE.exec(raw.trim());
  return m ? { prefix: m[1], environment: m[2] === 'live' ? 'LIVE' : 'SANDBOX', secret: m[3] } : null;
}

export function secretMatches(secret: string, storedHash: string): boolean {
  const a = Buffer.from(hashSecret(secret), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- IP allowlist

/** An address or CIDR range ("203.0.113.7", "203.0.113.0/24", "2001:db8::/32"); null if not valid. */
export function normaliseIpEntry(raw: string): string | null {
  const t = raw.trim();
  const [addr, bits, extra] = t.split('/');
  if (extra !== undefined) return null;
  const v = isIP(addr);
  if (!v) return null;
  if (bits === undefined) return addr.toLowerCase();
  if (!/^\d{1,3}$/.test(bits)) return null;
  const n = Number(bits);
  if (n > (v === 4 ? 32 : 128)) return null;
  return `${addr.toLowerCase()}/${n}`;
}

/** "::ffff:203.0.113.7" (an IPv4 client seen by an IPv6 socket) is 203.0.113.7. */
const plainIp = (ip: string) => (ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip);

export function ipAllowed(ip: string | undefined, allowlist: string[]): boolean {
  if (!allowlist.length) return true;
  if (!ip) return false;
  const addr = plainIp(ip);
  const family = isIP(addr);
  if (!family) return false;
  const list = new BlockList();
  for (const e of allowlist) {
    const [a, bits] = e.split('/');
    const t = isIP(a) === 6 ? 'ipv6' : 'ipv4';
    if (bits === undefined) list.addAddress(a, t);
    else list.addSubnet(a, Number(bits), t);
  }
  return list.check(addr, family === 6 ? 'ipv6' : 'ipv4');
}
