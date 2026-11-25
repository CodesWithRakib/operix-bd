import { createHmac, timingSafeEqual } from 'node:crypto';

export function computeMetaSignature256(rawBody: Buffer, appSecret: string): string {
  const digest = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return `sha256=${digest}`;
}

export function verifyMetaSignature256(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret || rawBody.byteLength === 0) {
    return false;
  }
  const normalized = signatureHeader.trim().toLowerCase();
  if (!normalized.startsWith('sha256=') || normalized.length !== 71) {
    return false;
  }

  const expected = computeMetaSignature256(rawBody, appSecret).toLowerCase();
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(normalized, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
