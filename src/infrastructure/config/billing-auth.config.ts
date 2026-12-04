import { createHash } from 'node:crypto';

export function createBillingTokenDigest(
  token: unknown,
  orderToken: unknown,
): Buffer {
  if (
    typeof token !== 'string' ||
    token.length < 32 ||
    /[^!-~]|,/.test(token) ||
    token === orderToken
  ) {
    throw new Error(
      'BILLING_SERVICE_TOKEN must be a distinct token with at least 32 printable ASCII characters, without spaces or commas',
    );
  }

  return createHash('sha256').update(token).digest();
}
