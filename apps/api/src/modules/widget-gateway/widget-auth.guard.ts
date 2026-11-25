import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { WidgetTokenService, type WidgetVisitorPrincipal } from './widget-token.service.js';

export interface WidgetAuthenticatedRequest extends Request {
  widgetVisitor?: WidgetVisitorPrincipal;
}

@Injectable()
export class WidgetAuthGuard implements CanActivate {
  constructor(@Inject(WidgetTokenService) private readonly widgetTokenService: WidgetTokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const req = context.switchToHttp().getRequest<WidgetAuthenticatedRequest>();
    const authHeader = req.header('authorization')?.trim();
    if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Missing widget visitor Bearer token.');
    }

    const token = authHeader.slice(7).trim();
    const visitor = await this.widgetTokenService.verifyVisitorJwt(token);
    if (!visitor) {
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Invalid or expired widget visitor session.');
    }

    req.widgetVisitor = visitor;
    return true;
  }
}
