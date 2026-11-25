import { describe, expect, it } from 'vitest';
import { parseApiEnv } from '@operix/config';
import { ApiEnvService } from '../config/core-config.module.js';
import { validateMagicBytesBuffer } from './magic-bytes.validator.js';
import { StorageService } from './storage.service.js';

// Valid minimal 1x1 transparent PNG
const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

describe('Storage magic-byte & tenant prefix validation (TEST-123)', () => {
  it('accepts genuine PNG and PDF magic bytes matching declared MIME types', async () => {
    const pngRes = await validateMagicBytesBuffer({
      buffer: VALID_PNG_BYTES,
      declaredMimeType: 'image/png',
    });
    expect(pngRes.mimeType).toBe('image/png');
    expect(pngRes.checksumSha256).toHaveLength(64);

    const pdfRes = await validateMagicBytesBuffer({
      buffer: VALID_PDF_BYTES,
      declaredMimeType: 'application/pdf',
    });
    expect(pdfRes.mimeType).toBe('application/pdf');
  });

  it('rejects spoofed .png file whose content is HTML or executable bytes', async () => {
    const spoofedHtml = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>', 'utf8');
    await expect(
      validateMagicBytesBuffer({
        buffer: spoofedHtml,
        declaredMimeType: 'image/png',
      }),
    ).rejects.toThrowError(/signature/i);

    const exeHeader = Buffer.from('4d5a90000300000004000000ffff0000', 'hex');
    await expect(
      validateMagicBytesBuffer({
        buffer: exeHeader,
        declaredMimeType: 'image/png',
      }),
    ).rejects.toThrowError(/allowlist|signature/i);

    await expect(
      validateMagicBytesBuffer({
        buffer: VALID_PDF_BYTES,
        declaredMimeType: 'image/png',
      }),
    ).rejects.toThrowError(/does not match declared MIME type/i);
  });

  it('rejects oversized uploads (>15 MB) and disallowed MIME declarations', async () => {
    await expect(
      validateMagicBytesBuffer({
        buffer: VALID_PNG_BYTES,
        declaredMimeType: 'image/svg+xml',
      }),
    ).rejects.toThrowError(/Unsupported file MIME type/i);

    await expect(
      validateMagicBytesBuffer({
        buffer: VALID_PNG_BYTES,
        declaredMimeType: 'image/png',
        totalSizeBytes: 16 * 1024 * 1024,
      }),
    ).rejects.toThrowError(/15 MiB/i);
  });

  it('enforces tenant prefix isolation on StorageService attachment checks', async () => {
    const env = parseApiEnv(process.env);
    const storage = new StorageService({ env } as ApiEnvService);
    const tenantA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const tenantB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const presign = await storage.createPresignedUpload({
      tenantId: tenantA,
      fileName: 'product.png',
      mimeType: 'image/png',
      sizeBytes: VALID_PNG_BYTES.byteLength,
    });
    expect(presign.objectKey.startsWith(`tenants/${tenantA}/inbox/`)).toBe(true);

    await storage.storeLocalObject({
      objectKey: presign.objectKey,
      mimeType: 'image/png',
      buffer: VALID_PNG_BYTES,
    });

    await expect(
      storage.validateUploadedAttachment({
        tenantId: tenantB,
        objectKey: presign.objectKey,
        declaredMimeType: 'image/png',
      }),
    ).rejects.toThrowError(/active tenant inbox prefix/i);

    const verified = await storage.validateUploadedAttachment({
      tenantId: tenantA,
      objectKey: presign.objectKey,
      declaredMimeType: 'image/png',
    });
    expect(verified.mimeType).toBe('image/png');
    const getUrl = await storage.createSignedDownloadUrl(presign.objectKey);
    expect(getUrl).toContain('sig=');
  });
});
