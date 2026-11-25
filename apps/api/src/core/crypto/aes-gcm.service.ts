import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ApiEnvService } from '../config/core-config.module.js';

export type EncryptionPurpose = 'pii' | 'credentials';

const CURRENT_KEY_VERSION = 'v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

@Injectable()
export class AesGcmService {
  private readonly keys: Record<EncryptionPurpose, Record<string, Buffer>>;

  constructor(@Inject(ApiEnvService) envService: ApiEnvService) {
    this.keys = {
      pii: {
        v1: this.decodeKey(envService.env.PII_ENCRYPTION_KEY_V1, 'PII_ENCRYPTION_KEY_V1'),
      },
      credentials: {
        v1: this.decodeKey(envService.env.CREDENTIALS_MASTER_KEY_V1, 'CREDENTIALS_MASTER_KEY_V1'),
      },
    };
  }

  encrypt(plaintext: string, purpose: EncryptionPurpose = 'pii'): string {
    const key = this.keys[purpose][CURRENT_KEY_VERSION];
    if (!key) {
      throw new Error(`Missing encryption key version ${CURRENT_KEY_VERSION} for ${purpose}`);
    }
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_BYTES });
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    return [
      CURRENT_KEY_VERSION,
      iv.toString('base64'),
      tag.toString('base64'),
      encrypted.toString('base64'),
    ].join(':');
  }

  decrypt(ciphertextEnvelope: string, purpose: EncryptionPurpose = 'pii'): string {
    const parts = ciphertextEnvelope.split(':');
    if (parts.length !== 4) {
      throw new Error('Invalid encrypted payload format');
    }
    const [version, ivB64, tagB64, dataB64] = parts;
    if (!version || !ivB64 || !tagB64 || !dataB64) {
      throw new Error('Malformed encrypted payload components');
    }
    const key = this.keys[purpose][version];
    if (!key) {
      throw new Error(`Unknown encryption key version: ${version}`);
    }

    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'), {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  private decodeKey(rawBase64: string, envName: string): Buffer {
    const buf = Buffer.from(rawBase64, 'base64');
    if (buf.length !== 32) {
      throw new Error(`${envName} must decode to exactly 32 bytes (AES-256), got ${buf.length}`);
    }
    return buf;
  }
}
