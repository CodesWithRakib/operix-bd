import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import { Injectable } from '@nestjs/common';

const ARGON2_OPTIONS = {
  algorithm: 2, // Algorithm.Argon2id (numeric avoids isolatedModules const enum error)
  memoryCost: 65536, // 64 MiB per security architecture baseline
  timeCost: 2,
  parallelism: 1,
} as const;

@Injectable()
export class PasswordService {
  async hash(plaintextPassword: string): Promise<string> {
    return argon2Hash(plaintextPassword, ARGON2_OPTIONS);
  }

  async verify(storedHash: string, candidatePassword: string): Promise<boolean> {
    if (!storedHash || !candidatePassword) {
      return false;
    }
    try {
      return await argon2Verify(storedHash, candidatePassword, ARGON2_OPTIONS);
    } catch {
      return false;
    }
  }
}
