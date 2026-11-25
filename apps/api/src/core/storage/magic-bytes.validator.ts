import { createHash } from 'node:crypto';
import { ALLOWED_UPLOAD_MIME_TYPES, MAX_UPLOAD_BYTES } from '@operix/config';
import { fileTypeFromBuffer } from 'file-type';
import { DomainException } from '../../common/errors/domain.exception.js';

const ALLOWED_MIME_SET = new Set<string>(ALLOWED_UPLOAD_MIME_TYPES);

export interface ValidatedAttachmentResult {
  mimeType: string;
  extension: string;
  sizeBytes: number;
  checksumSha256: string;
}

export function assertValidUploadDeclaration(mimeType: string, sizeBytes: number): void {
  if (!ALLOWED_MIME_SET.has(mimeType)) {
    throw new DomainException(
      'VALIDATION_ERROR',
      `Unsupported file MIME type: ${mimeType}. Allowed types: ${ALLOWED_UPLOAD_MIME_TYPES.join(', ')}.`,
    );
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_UPLOAD_BYTES) {
    throw new DomainException(
      'VALIDATION_ERROR',
      `Attachment size must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes (15 MiB).`,
    );
  }
}

export async function validateMagicBytesBuffer(input: {
  buffer: Uint8Array;
  declaredMimeType: string;
  totalSizeBytes?: number;
}): Promise<ValidatedAttachmentResult> {
  const actualSize = input.totalSizeBytes ?? input.buffer.byteLength;
  assertValidUploadDeclaration(input.declaredMimeType, actualSize);

  if (input.buffer.byteLength === 0) {
    throw new DomainException('VALIDATION_ERROR', 'Uploaded file payload is empty.');
  }

  const detected = await fileTypeFromBuffer(input.buffer);
  if (!detected) {
    throw new DomainException(
      'VALIDATION_ERROR',
      'File signature could not be verified. Spoofed, plain-text, SVG, or HTML files are rejected.',
    );
  }

  if (!ALLOWED_MIME_SET.has(detected.mime)) {
    throw new DomainException(
      'VALIDATION_ERROR',
      `Detected binary signature (${detected.mime}) is not on the approved upload allowlist.`,
    );
  }

  if (detected.mime !== input.declaredMimeType) {
    throw new DomainException(
      'VALIDATION_ERROR',
      `File content signature (${detected.mime}) does not match declared MIME type (${input.declaredMimeType}).`,
    );
  }

  const checksumSha256 = createHash('sha256').update(input.buffer).digest('hex');
  return {
    mimeType: detected.mime,
    extension: detected.ext,
    sizeBytes: actualSize,
    checksumSha256,
  };
}
