/**
 * Fields that must never reach logs, audit payloads or error reports.
 * Spec requirement: no passwords, Aadhaar, bank accounts or tokens in logs.
 */
const SENSITIVE = [
  'password', 'passwordhash', 'newpassword', 'currentpassword',
  'aadhaar', 'aadhar', 'aadhaarnumber', 'aadhaarhash',
  'accountnumber', 'bankaccount', 'ifsc',
  'token', 'accesstoken', 'refreshtoken', 'authorization',
  'mfasecret', 'otp', 'pan',
  'accountnumberconfirm', 'accountencrypted', 'code', 'session', 'x-join-session',
  'filebase64', 'selfie',
];

/** Joining-link tokens are keys: keep them out of logged and returned paths. */
export function redactPath(url: string): string {
  return url.replace(/\/public\/join\/[^/?#]+/, '/public/join/[token]');
}

export function redact<T>(value: T, depth = 0): T {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1)) as unknown as T;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE.includes(key.toLowerCase()) ? '[redacted]' : redact(val, depth + 1);
  }
  return out as T;
}
