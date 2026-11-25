import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';

export interface GeneratedMfaEnrollment {
  secretEncrypted: string;
  manualKey: string;
  otpauthUri: string;
  qrDataUrl: string;
  backupCodesPlaintext: string[];
  backupCodesHashes: string[];
}

@Injectable()
export class MfaService {
  constructor(@Inject(AesGcmService) private readonly aesGcm: AesGcmService) {}

  async generateEnrollment(email: string): Promise<GeneratedMfaEnrollment> {
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = new OTPAuth.TOTP({
      issuer: 'Operix BD',
      label: email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });

    const otpauthUri = totp.toString();
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 1 });
    const secretEncrypted = this.aesGcm.encrypt(secret.base32, 'credentials');

    const backupCodesPlaintext: string[] = [];
    const backupCodesHashes: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const partA = randomBytes(2).toString('hex').toUpperCase();
      const partB = randomBytes(2).toString('hex').toUpperCase();
      const code = `${partA}-${partB}`;
      backupCodesPlaintext.push(code);
      backupCodesHashes.push(this.hashBackupCode(code));
    }

    return {
      secretEncrypted,
      manualKey: secret.base32,
      otpauthUri,
      qrDataUrl,
      backupCodesPlaintext,
      backupCodesHashes,
    };
  }

  verifyTotpCode(secretEncrypted: string, email: string, candidateCode: string): boolean {
    const clean = candidateCode.trim();
    if (!/^\d{6}$/.test(clean)) {
      return false;
    }

    const base32Secret = this.aesGcm.decrypt(secretEncrypted, 'credentials');
    const totp = new OTPAuth.TOTP({
      issuer: 'Operix BD',
      label: email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32Secret),
    });

    const delta = totp.validate({ token: clean, window: 1 });
    return delta !== null;
  }

  consumeBackupCode(
    storedHashes: readonly string[],
    candidateCode: string,
  ): { matched: boolean; remainingHashes: string[] } {
    const candidateHash = this.hashBackupCode(candidateCode);
    const candidateBuf = Buffer.from(candidateHash, 'utf8');

    let matchedIndex = -1;
    for (let i = 0; i < storedHashes.length; i += 1) {
      const item = storedHashes[i];
      if (!item) {
        continue;
      }
      const storedBuf = Buffer.from(item, 'utf8');
      if (storedBuf.length === candidateBuf.length && timingSafeEqual(storedBuf, candidateBuf)) {
        matchedIndex = i;
        break;
      }
    }

    if (matchedIndex === -1) {
      return { matched: false, remainingHashes: [...storedHashes] };
    }

    const remainingHashes = storedHashes.filter((_, idx) => idx !== matchedIndex);
    return { matched: true, remainingHashes };
  }

  hashBackupCode(code: string): string {
    const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return createHash('sha256').update(normalized).digest('hex');
  }
}
