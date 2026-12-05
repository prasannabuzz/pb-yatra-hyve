import { createHash } from 'node:crypto';
import { env } from '../config/env';
import { SecretBox } from './secret-box';

/**
 * The key for travellers' ID and passport numbers (AGENCY_DATA_KEY, with AGENCY_DATA_KEY_PREVIOUS while rotating):
 * agency travellers (5.3) and booking passengers (6.1). Development and tests fall back to a fixed key; production
 * refuses to start without AGENCY_DATA_KEY (config/env.ts).
 */
const DEV_KEY = createHash('sha256').update('yatrahyve-dev-only-agency-data-key').digest('hex');
let cached: { key: string | undefined; box: SecretBox } | null = null;

export function personalDataBox(): SecretBox {
  const e = env();
  const key = e.AGENCY_DATA_KEY ?? (e.NODE_ENV === 'production' ? undefined : DEV_KEY);
  if (!cached || cached.key !== key) cached = { key, box: new SecretBox(key, e.AGENCY_DATA_KEY_PREVIOUS) };
  return cached.box;
}
