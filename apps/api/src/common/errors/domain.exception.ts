import { HttpException } from '@nestjs/common';
import { ERROR_HTTP_STATUS, type ErrorCode } from '@operix/contracts';

export interface DomainExceptionDetails {
  fieldErrors?: Record<string, string[]>;
  [key: string]: unknown;
}

export class DomainException extends HttpException {
  readonly code: ErrorCode;
  readonly details?: DomainExceptionDetails;

  constructor(code: ErrorCode, message: string, details?: DomainExceptionDetails) {
    super({ code, message, details }, ERROR_HTTP_STATUS[code]);
    this.code = code;
    this.details = details;
  }
}
