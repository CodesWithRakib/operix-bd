import { Controller, Get, Inject, Put, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES } from '@operix/config';
import type { Request, Response } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { StorageService } from '../../core/storage/storage.service.js';
import { Public } from '../access-control/auth.decorators.js';

async function readRawRequestStream(req: Request, maxBytes: number): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `Upload exceeds maximum size of ${maxBytes} bytes.`,
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

@ApiExcludeController()
@Controller('inbox/attachments')
export class AttachmentsLocalController {
  constructor(@Inject(StorageService) private readonly storageService: StorageService) {}

  @Public()
  @Put('local-upload')
  async localUpload(
    @Query('key') key: string,
    @Query('mime') mime: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (
      !key ||
      !mime ||
      !exp ||
      !sig ||
      !this.storageService.verifyLocalSignature({ op: 'put', key, mime, exp }, sig, Number(exp))
    ) {
      res.status(403).json({
        success: false,
        error: { code: 'PERMISSION_DENIED', message: 'Invalid or expired upload signature.' },
      });
      return;
    }

    const buffer = await readRawRequestStream(req, MAX_UPLOAD_BYTES);
    await this.storageService.storeLocalObject({
      objectKey: key,
      mimeType: mime,
      buffer,
    });
    res.status(200).json({ uploaded: true, objectKey: key, sizeBytes: buffer.byteLength });
  }

  @Public()
  @Get('local-download')
  async localDownload(
    @Query('key') key: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Query('filename') filename: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    if (
      !key ||
      !exp ||
      !sig ||
      !this.storageService.verifyLocalSignature({ op: 'get', key, exp }, sig, Number(exp))
    ) {
      res.status(403).json({
        success: false,
        error: { code: 'PERMISSION_DENIED', message: 'Invalid or expired download URL signature.' },
      });
      return;
    }

    const obj = await this.storageService.getLocalObjectAsync(key);
    if (!obj) {
      res.status(404).json({
        success: false,
        error: { code: 'RESOURCE_NOT_FOUND', message: 'Attachment object not found.' },
      });
      return;
    }

    res.setHeader('Content-Type', obj.mimeType);
    const isAttachment =
      Boolean(filename) ||
      key.includes('/exports/') ||
      obj.mimeType.startsWith('text/csv') ||
      obj.mimeType.includes('spreadsheetml');
    const safeFilename = filename ? filename.replace(/[^a-zA-Z0-9._-]/g, '_') : '';
    const disposition = isAttachment
      ? safeFilename
        ? `attachment; filename="${safeFilename}"`
        : 'attachment'
      : 'inline';
    res.setHeader('Content-Disposition', disposition);
    res.status(200).send(obj.buffer);
  }
}
