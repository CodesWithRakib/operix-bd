import { Injectable, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { DomainException } from '../errors/domain.exception.js';

@Injectable()
export class ZodValidationPipe<TOutput> implements PipeTransform<unknown, TOutput> {
  constructor(private readonly schema: ZodType<TOutput>) {}

  transform(value: unknown): TOutput {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
        const existing = fieldErrors[key] ?? [];
        existing.push(issue.message);
        fieldErrors[key] = existing;
      }
      throw new DomainException('VALIDATION_ERROR', 'One or more request fields are invalid.', {
        fieldErrors,
      });
    }
    return parsed.data;
  }
}
