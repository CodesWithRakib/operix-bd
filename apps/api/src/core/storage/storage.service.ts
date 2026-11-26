import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import { MAX_UPLOAD_BYTES } from '@operix/config';
import type { PresignAttachmentResponseDto } from '@operix/contracts';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ApiEnvService } from '../config/core-config.module.js';
import {
  assertValidUploadDeclaration,
  type ValidatedAttachmentResult,
  validateMagicBytesBuffer,
} from './magic-bytes.validator.js';

const PUT_EXPIRES_SECONDS = 300;
const GET_EXPIRES_SECONDS = 900; // 15 minutes per PHASE-06 spec

interface LocalStoredObject {
  buffer: Buffer;
  mimeType: string;
  sizeBytes: number;
  createdAt: number;
}

function sanitizeFileName(fileName: string): string {
  const base = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
  const trimmed = base.replace(/^_+|_+$/g, '').slice(0, 120);
  return trimmed || 'attachment.bin';
}

export type TenantUploadFolder = 'inbox' | 'returns';

export function assertTenantScopedKey(
  tenantId: string,
  objectKey: string,
  folder: TenantUploadFolder = 'inbox',
): void {
  const expectedPrefix = `tenants/${tenantId}/${folder}/`;
  if (!objectKey.startsWith(expectedPrefix) || objectKey.includes('..')) {
    throw new DomainException(
      'TENANT_SCOPE_VIOLATION',
      `Attachment objectKey must belong strictly to the active tenant ${folder} prefix.`,
    );
  }
}

export function assertTenantScopedInboxKey(tenantId: string, objectKey: string): void {
  assertTenantScopedKey(tenantId, objectKey, 'inbox');
}

@Injectable()
export class StorageService {
  private readonly s3Client: S3Client | null;
  private readonly bucket: string;
  private readonly signingSecret: string;
  private readonly apiPublicUrl: string;
  private readonly localStore = new Map<string, LocalStoredObject>();

  constructor(@Inject(ApiEnvService) envService: ApiEnvService) {
    const {
      S3_ENDPOINT,
      S3_REGION,
      S3_BUCKET,
      S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY,
      S3_FORCE_PATH_STYLE,
      CREDENTIALS_MASTER_KEY_V1,
      API_PUBLIC_URL,
    } = envService.env;

    this.bucket = S3_BUCKET;
    this.signingSecret = CREDENTIALS_MASTER_KEY_V1;
    this.apiPublicUrl = API_PUBLIC_URL.replace(/\/+$/, '');

    if (S3_ENDPOINT && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY) {
      this.s3Client = new S3Client({
        region: S3_REGION,
        endpoint: S3_ENDPOINT,
        forcePathStyle: S3_FORCE_PATH_STYLE,
        credentials: {
          accessKeyId: S3_ACCESS_KEY_ID,
          secretAccessKey: S3_SECRET_ACCESS_KEY,
        },
      });
    } else {
      this.s3Client = null;
    }
  }

  get storageMode(): 'S3' | 'LOCAL_SIMULATED' {
    return this.s3Client ? 'S3' : 'LOCAL_SIMULATED';
  }

  private signLocalParams(parts: Record<string, string>): string {
    const canonical = Object.keys(parts)
      .sort()
      .map((k) => `${k}=${parts[k]}`)
      .join('&');
    return createHmac('sha256', this.signingSecret).update(canonical).digest('base64url');
  }

  verifyLocalSignature(parts: Record<string, string>, sig: string, expUnixSec: number): boolean {
    if (!sig || !Number.isFinite(expUnixSec) || Math.floor(Date.now() / 1000) > expUnixSec) {
      return false;
    }
    const expected = this.signLocalParams(parts);
    const a = Buffer.from(expected);
    const b = Buffer.from(sig);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async createPresignedUpload(input: {
    tenantId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    folder?: TenantUploadFolder;
  }): Promise<PresignAttachmentResponseDto> {
    assertValidUploadDeclaration(input.mimeType, input.sizeBytes);
    const folder = input.folder ?? 'inbox';
    const objectKey = `tenants/${input.tenantId}/${folder}/${randomUUID()}-${sanitizeFileName(input.fileName)}`;

    if (this.s3Client) {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        ContentType: input.mimeType,
        ContentLength: input.sizeBytes,
      });
      const uploadUrl = await getSignedUrl(this.s3Client, command, {
        expiresIn: PUT_EXPIRES_SECONDS,
      });
      return {
        uploadUrl,
        objectKey,
        expiresInSeconds: PUT_EXPIRES_SECONDS,
        storageMode: 'S3',
      };
    }

    const exp = String(Math.floor(Date.now() / 1000) + PUT_EXPIRES_SECONDS);
    const sig = this.signLocalParams({
      op: 'put',
      key: objectKey,
      mime: input.mimeType,
      exp,
    });
    const qs = new URLSearchParams({ key: objectKey, mime: input.mimeType, exp, sig });
    return {
      uploadUrl: `${this.apiPublicUrl}/api/v1/inbox/attachments/local-upload?${qs.toString()}`,
      objectKey,
      expiresInSeconds: PUT_EXPIRES_SECONDS,
      storageMode: 'LOCAL_SIMULATED',
    };
  }

  async storeLocalObject(input: {
    objectKey: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<void> {
    if (input.buffer.byteLength === 0 || input.buffer.byteLength > MAX_UPLOAD_BYTES) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `Attachment payload must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes.`,
      );
    }

    if (this.s3Client) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: input.objectKey,
          Body: input.buffer,
          ContentType: input.mimeType,
          ContentLength: input.buffer.byteLength,
        }),
      );
      return;
    }

    if (this.localStore.size >= 256) {
      const oldestKey = this.localStore.keys().next().value;
      if (oldestKey) {
        this.localStore.delete(oldestKey);
      }
    }
    this.localStore.set(input.objectKey, {
      buffer: input.buffer,
      mimeType: input.mimeType,
      sizeBytes: input.buffer.byteLength,
      createdAt: Date.now(),
    });
  }

  getLocalObject(objectKey: string): LocalStoredObject | null {
    return this.localStore.get(objectKey) ?? null;
  }

  async validateUploadedAttachment(input: {
    tenantId: string;
    objectKey: string;
    declaredMimeType: string;
    folder?: TenantUploadFolder;
  }): Promise<ValidatedAttachmentResult> {
    assertTenantScopedKey(input.tenantId, input.objectKey, input.folder ?? 'inbox');

    if (this.s3Client) {
      let contentLength = 0;
      let prefixBytes: Buffer;
      try {
        const head = await this.s3Client.send(
          new HeadObjectCommand({ Bucket: this.bucket, Key: input.objectKey }),
        );
        contentLength = Number(head.ContentLength ?? 0);
        const obj = await this.s3Client.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: input.objectKey,
            Range: 'bytes=0-4095',
          }),
        );
        const chunks: Uint8Array[] = [];
        if (obj.Body && typeof obj.Body === 'object' && Symbol.asyncIterator in obj.Body) {
          for await (const chunk of obj.Body as AsyncIterable<Uint8Array>) {
            chunks.push(chunk);
          }
        }
        prefixBytes = Buffer.concat(chunks);
      } catch {
        throw new DomainException(
          'VALIDATION_ERROR',
          `Uploaded attachment object ${input.objectKey} was not found in storage.`,
        );
      }

      return validateMagicBytesBuffer({
        buffer: prefixBytes,
        declaredMimeType: input.declaredMimeType,
        totalSizeBytes: contentLength || prefixBytes.byteLength,
      });
    }

    const stored = this.localStore.get(input.objectKey);
    if (!stored) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `Uploaded attachment object ${input.objectKey} must be uploaded before attaching to a message.`,
      );
    }

    return validateMagicBytesBuffer({
      buffer: stored.buffer,
      declaredMimeType: input.declaredMimeType,
      totalSizeBytes: stored.sizeBytes,
    });
  }

  async createSignedDownloadUrl(objectKey: string): Promise<string> {
    if (this.s3Client) {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      });
      return getSignedUrl(this.s3Client, command, { expiresIn: GET_EXPIRES_SECONDS });
    }

    const exp = String(Math.floor(Date.now() / 1000) + GET_EXPIRES_SECONDS);
    const sig = this.signLocalParams({
      op: 'get',
      key: objectKey,
      exp,
    });
    const qs = new URLSearchParams({ key: objectKey, exp, sig });
    return `${this.apiPublicUrl}/api/v1/inbox/attachments/local-download?${qs.toString()}`;
  }

  /**
   * Persists a backend-generated tenant artifact (e.g. CSV error report) and returns
   * its scoped objectKey and signed download URL cleanly across S3 and local simulated storage.
   */
  async storeGeneratedObject(input: {
    tenantId: string;
    folder: 'exports' | 'catalog';
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<{ objectKey: string; downloadUrl: string }> {
    const objectKey = `tenants/${input.tenantId}/${input.folder}/${randomUUID()}-${sanitizeFileName(input.fileName)}`;
    await this.storeLocalObject({
      objectKey,
      mimeType: input.mimeType,
      buffer: input.buffer,
    });
    const downloadUrl = await this.createSignedDownloadUrl(objectKey);
    return { objectKey, downloadUrl };
  }
}
