import { MAX_CSV_IMPORT_BYTES } from '@operix/config';
import {
  type CsvImportMode,
  CsvImportModeSchema,
  CsvImportPayloadSchema,
} from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';

export interface ExtractedCsvUpload {
  csvContent: string;
  fileName: string;
  mode: CsvImportMode;
}

async function readRawRequestBuffer(req: Request, maxBytes: number): Promise<Buffer> {
  const existingRaw = (req as Request & { rawBody?: Buffer }).rawBody;
  if (Buffer.isBuffer(existingRaw) && existingRaw.byteLength > 0) {
    if (existingRaw.byteLength > maxBytes) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `CSV upload exceeds maximum limit of ${maxBytes} bytes.`,
      );
    }
    return existingRaw;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `CSV upload exceeds maximum limit of ${maxBytes} bytes.`,
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function parseMultipartCsv(rawBuf: Buffer, contentType: string): ExtractedCsvUpload {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary) {
    throw new DomainException('VALIDATION_ERROR', 'Malformed multipart/form-data boundary.');
  }

  const rawText = rawBuf.toString('utf8');
  const delimiter = `--${boundary}`;
  const parts = rawText.split(delimiter).slice(1);

  let csvContent = '';
  let fileName = 'upload.csv';
  let mode: CsvImportMode = 'ATOMIC_ALL_OR_NOTHING';

  for (const part of parts) {
    if (part.startsWith('--') || part.trim().length === 0) {
      continue;
    }
    const normalized = part.replace(/^\r?\n/, '');
    const sepIndex = normalized.search(/\r?\n\r?\n/);
    if (sepIndex === -1) {
      continue;
    }

    const headerBlock = normalized.slice(0, sepIndex);
    const body = normalized.slice(sepIndex).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');

    const nameMatch = /name="([^"]+)"/i.exec(headerBlock);
    const fieldName = nameMatch?.[1] ?? '';
    const fileMatch = /filename="([^"]+)"/i.exec(headerBlock);

    if (fileMatch || fieldName === 'file' || fieldName === 'csv') {
      csvContent = body;
      if (fileMatch?.[1]) {
        fileName = fileMatch[1];
      }
    } else if (fieldName === 'mode') {
      const parsedMode = CsvImportModeSchema.safeParse(body.trim());
      if (parsedMode.success) {
        mode = parsedMode.data;
      }
    }
  }

  if (!csvContent.trim()) {
    throw new DomainException(
      'VALIDATION_ERROR',
      'Uploaded multipart form must contain a non-empty CSV file.',
    );
  }

  return { csvContent, fileName, mode };
}

export async function extractCsvUploadFromRequest(req: Request): Promise<ExtractedCsvUpload> {
  if (
    req.body &&
    typeof req.body === 'object' &&
    !Buffer.isBuffer(req.body) &&
    'csvContent' in req.body
  ) {
    const parsed = CsvImportPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid CSV import payload.', {
        fieldErrors: { csvContent: parsed.error.issues.map((i) => i.message) },
      });
    }
    if (Buffer.byteLength(parsed.data.csvContent, 'utf8') > MAX_CSV_IMPORT_BYTES) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `CSV upload exceeds maximum limit of ${MAX_CSV_IMPORT_BYTES} bytes.`,
      );
    }
    return {
      csvContent: parsed.data.csvContent,
      fileName: parsed.data.fileName ?? 'import.csv',
      mode: parsed.data.mode,
    };
  }

  const contentType = req.header('content-type') ?? '';
  const rawBuf = await readRawRequestBuffer(req, MAX_CSV_IMPORT_BYTES);

  if (contentType.toLowerCase().includes('multipart/form-data')) {
    return parseMultipartCsv(rawBuf, contentType);
  }

  const csvContent = rawBuf.toString('utf8');
  if (!csvContent.trim()) {
    throw new DomainException('VALIDATION_ERROR', 'CSV request body cannot be empty.');
  }

  const modeQuery =
    typeof req.query.mode === 'string' ? CsvImportModeSchema.safeParse(req.query.mode) : null;
  return {
    csvContent,
    fileName: 'import.csv',
    mode: modeQuery?.success ? modeQuery.data : 'ATOMIC_ALL_OR_NOTHING',
  };
}
