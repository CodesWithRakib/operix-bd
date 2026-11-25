import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export function decryptAesGcmEnvelope(envelope: string, base64Key: string): string {
  const parts = envelope.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid AES-GCM envelope format');
  }
  const [version, ivB64, tagB64, dataB64] = parts;
  if (version !== 'v1' || !ivB64 || !tagB64 || !dataB64) {
    throw new Error('Malformed or unsupported AES-GCM key version');
  }
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) {
    throw new Error('Encryption key must decode to 32 bytes');
  }

  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'), {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function encryptAesGcmEnvelope(plaintext: string, base64Key: string): string {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) {
    throw new Error('Encryption key must decode to 32 bytes');
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_BYTES });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(
    ':',
  );
}

export function computeTenantPhoneBlindIndex(
  tenantId: string,
  normalizedPhone: string,
  pepper: string,
): string {
  return createHmac('sha256', pepper).update(`${tenantId}:${normalizedPhone}`).digest('hex');
}
