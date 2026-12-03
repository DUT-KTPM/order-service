import { createPublicKey, type KeyObject } from 'node:crypto';

export function createJwtPublicKey(value: unknown): KeyObject {
  if (typeof value === 'string') {
    const pem = value.replace(/\\n/g, '\n').trim();
    if (/^-----BEGIN (?:RSA )?PUBLIC KEY-----\r?\n/.test(pem)) {
      try {
        const key = createPublicKey(pem);
        if (key.asymmetricKeyType === 'rsa') return key;
      } catch {
        // Keep malformed key material out of configuration errors.
      }
    }
  }
  throw new Error(
    'JWT_PUBLIC_KEY must contain an RSA public key in PEM format',
  );
}
