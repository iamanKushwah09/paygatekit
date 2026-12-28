import crypto from 'crypto';

/**
 * Verifies an HMAC-SHA256 hex signature using constant-time comparison
 * to prevent timing side-channel attacks.
 */
export function verifyHmacSha256(payload: string, signature: string, secret: string): boolean {
  if (
    typeof payload !== 'string' ||
    typeof signature !== 'string' ||
    typeof secret !== 'string' ||
    payload.length === 0 ||
    signature.length === 0 ||
    secret.length === 0
  ) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');

  if (signature.length !== expectedHex.length || !/^[0-9a-fA-F]+$/.test(signature)) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const receivedBuf = Buffer.from(signature, 'hex');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}
