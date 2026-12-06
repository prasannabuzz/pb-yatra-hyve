import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashSecret, ipAllowed, newKey, normaliseIpEntry, parseKey, secretMatches } from '../../src/modules/public-api/keys';
import { eventFor, signPayload } from '../../src/modules/public-api/webhooks.service';

describe('API keys (7.3)', () => {
  it('makes keys that parse back, keeps only a hash, and tells live from sandbox', () => {
    const live = newKey('LIVE');
    const p = parseKey(live.full)!;
    expect(p).toMatchObject({ prefix: live.prefix, environment: 'LIVE' });
    expect(live.secretHash).toBe(hashSecret(p.secret));
    expect(secretMatches(p.secret, live.secretHash)).toBe(true);
    expect(secretMatches(`${p.secret.slice(0, -1)}x`, live.secretHash)).toBe(false);
    expect(parseKey(newKey('SANDBOX').full)?.environment).toBe('SANDBOX');
    for (const bad of ['', 'yh_live_123', `yh_prod_${'0'.repeat(8)}_${'a'.repeat(43)}`, `${live.full}x`]) expect(parseKey(bad)).toBeNull();
  });

  it('checks addresses against an allowlist of addresses and ranges', () => {
    expect(normaliseIpEntry(' 203.0.113.7 ')).toBe('203.0.113.7');
    expect(normaliseIpEntry('203.0.113.0/24')).toBe('203.0.113.0/24');
    expect(normaliseIpEntry('2001:DB8::/32')).toBe('2001:db8::/32');
    for (const bad of ['example.com', '203.0.113.0/33', '1.2.3.4/x', '1.2.3.4/8/9']) expect(normaliseIpEntry(bad)).toBeNull();
    const list = ['203.0.113.0/24', '2001:db8::/32', '198.51.100.9'];
    expect(ipAllowed('203.0.113.200', list)).toBe(true);
    expect(ipAllowed('::ffff:203.0.113.5', list)).toBe(true);
    expect(ipAllowed('2001:db8::1', list)).toBe(true);
    expect(ipAllowed('198.51.100.9', list)).toBe(true);
    expect(ipAllowed('198.51.100.10', list)).toBe(false);
    expect(ipAllowed(undefined, list)).toBe(false);
    expect(ipAllowed('10.0.0.1', [])).toBe(true);
  });
});

describe('webhooks (7.3)', () => {
  it('raises the four booking events', () => {
    expect(eventFor('TICKETED')).toBe('booking.confirmed');
    expect(eventFor('FAILED')).toBe('booking.failed');
    expect(eventFor('TICKETING_FAILED')).toBe('booking.failed');
    expect(eventFor('EXPIRED')).toBe('booking.failed');
    expect(eventFor('CANCELLED')).toBe('booking.cancelled');
    expect(eventFor('REFUNDED')).toBe('booking.refunded');
    expect(eventFor('RESERVED')).toBeNull();
    expect(eventFor('PAYMENT_SUCCESS')).toBeNull();
  });

  it('signs "<timestamp>.<body>" with HMAC-SHA256', () => {
    const body = JSON.stringify({ id: 'e1', type: 'booking.confirmed' });
    const sig = signPayload('whsec_test', body, 1_800_000_000);
    expect(sig).toBe(`t=1800000000,v1=${createHmac('sha256', 'whsec_test').update(`1800000000.${body}`).digest('hex')}`);
    expect(signPayload('whsec_other', body, 1_800_000_000)).not.toBe(sig);
  });
});
