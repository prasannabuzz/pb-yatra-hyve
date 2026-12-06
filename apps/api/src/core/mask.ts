/**
 * Masks secrets and passenger PII before anything is logged or stored in api_transactions.
 */
// eSIM activation details (6.2) are secrets too: whoever has them can install the eSIM.
const SECRET_KEYS =
  /^(password|pass|secret|secret_key|client_secret|token|access_token|authorization|x-signature|signature|api_key|apikey|cookie|set-cookie|lpa|qrcode|qrcode_url|qr_code_data|qr_code_url|matching_id|activation_code|smdp_address_and_activation_code|direct_apple_installation_url|direct_android_installation_url|confirmation_code)$/i;
const CREDENTIAL_KEYS = /^(username|agency_id)$/i;
const PII_KEYS =
  /^(first_name|last_name|firstname|lastname|contact_name|name|full_name|mobile_no|contact_phone|phone|mobile|email|contact_email|pan_no|royal_club_card_number|date_of_birth|dateofbirth|dob|passport.*|document_number|documentnumber|special_requests|specialrequests|pickup_?address|dropoff_?address|notes)$/i;

export function maskValue(value: string): string {
  if (value.length <= 2) return '*'.repeat(value.length);
  if (value.includes('@')) {
    const [user, domain] = value.split('@');
    return `${user.slice(0, 1)}***@${domain}`;
  }
  return `${value.slice(0, 1)}${'*'.repeat(Math.min(value.length - 2, 6))}${value.slice(-1)}`;
}

export function maskDeep<T>(input: T, depth = 0): T {
  if (depth > 12 || input === null || input === undefined) return input;
  if (Array.isArray(input)) return input.map((v) => maskDeep(v, depth + 1)) as T;
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SECRET_KEYS.test(k)) out[k] = v == null || v === '' ? v : '[REDACTED]';
      else if ((CREDENTIAL_KEYS.test(k) || PII_KEYS.test(k)) && typeof v === 'string' && v)
        out[k] = maskValue(v);
      // A personal-data object (a passport: number, country, expiry) is masked through and through.
      else if (PII_KEYS.test(k) && v && typeof v === 'object') out[k] = maskStrings(v, depth + 1);
      else out[k] = maskDeep(v, depth + 1);
    }
    return out as T;
  }
  return input;
}

function maskStrings(input: unknown, depth: number): unknown {
  if (depth > 12 || input === null || input === undefined) return input;
  if (typeof input === 'string') return input ? maskValue(input) : input;
  if (Array.isArray(input)) return input.map((v) => maskStrings(v, depth + 1));
  if (typeof input === 'object') return Object.fromEntries(Object.entries(input as Record<string, unknown>).map(([k, v]) => [k, maskStrings(v, depth + 1)]));
  return input;
}

export function maskHeaders(h: Record<string, string>): Record<string, string> {
  return maskDeep(h);
}
