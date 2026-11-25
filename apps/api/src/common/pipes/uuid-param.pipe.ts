import { type ArgumentMetadata, Injectable, type PipeTransform } from '@nestjs/common';
import { DomainException } from '../errors/domain.exception.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: string, label = 'id'): string {
  if (!UUID_REGEX.test(value)) {
    throw new DomainException('VALIDATION_ERROR', `Invalid ${label} UUID parameter.`);
  }
  return value;
}

@Injectable()
export class ParseUuidPipe implements PipeTransform<string, string> {
  transform(value: string, metadata: ArgumentMetadata): string {
    return assertUuid(value, metadata.data ?? 'id');
  }
}
