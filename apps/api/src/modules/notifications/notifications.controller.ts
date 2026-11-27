import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  NotificationDeliveriesQuerySchema,
  type NotificationDeliveriesQueryDto,
  NotificationTemplatesQuerySchema,
  type NotificationTemplatesQueryDto,
  NotificationsQuerySchema,
  type NotificationsQueryDto,
  UpdateNotificationPrefsSchema,
  type UpdateNotificationPrefsDto,
  UpsertNotificationTemplateSchema,
  type UpsertNotificationTemplateDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';
import { NotificationsService } from './notifications.service.js';

const UuidParamSchema = z.string().uuid('Invalid notification UUID identifier');

@ApiTags('Notification Centre')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) {}

  @Get()
  @RequirePermissions('notifications.read')
  @ApiOperation({
    summary: 'List notifications for current user with cursor pagination and updatedAfter delta sync (API-133)',
  })
  async listNotifications(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(NotificationsQuerySchema)) query: NotificationsQueryDto,
  ) {
    return this.notificationsService.listNotifications(principal, query);
  }

  @Get('unread-count')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Return unread notification count for Topbar Bell badge (API-133)' })
  async getUnreadCount(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.notificationsService.getUnreadCount(principal);
  }

  @Post(':id/read')
  @HttpCode(200)
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Mark single notification as read (API-133)' })
  async markRead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', new ZodValidationPipe(UuidParamSchema)) id: string,
  ) {
    return this.notificationsService.markRead(principal, id);
  }

  @Post('read-all')
  @HttpCode(200)
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Mark all unread notifications as read for current user (API-133)' })
  async markAllRead(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.notificationsService.markAllRead(principal);
  }

  @Get('deliveries')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Inspect per-channel delivery telemetry for current user (DB-102)' })
  async listDeliveries(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(NotificationDeliveriesQuerySchema))
    query: NotificationDeliveriesQueryDto,
  ) {
    return this.notificationsService.listDeliveries(principal, query);
  }

  @Get('preferences')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Read current user channel preferences and quiet hours (API-134)' })
  async getPreferences(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.notificationsService.getPreferences(principal);
  }

  @Put('preferences')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Update per-category preferences, quiet hours, and Web Push subscription (API-134)' })
  async updatePreferences(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(UpdateNotificationPrefsSchema)) dto: UpdateNotificationPrefsDto,
    @Req() req: Request,
  ) {
    return this.notificationsService.updatePreferences({
      principal,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Get('templates')
  @RequirePermissions('notifications.templates.manage')
  @ApiOperation({ summary: 'List localized (en/bn) notification templates (PERM-092)' })
  async listTemplates(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(NotificationTemplatesQuerySchema))
    query: NotificationTemplatesQueryDto,
  ) {
    return this.notificationsService.listTemplates(principal, query);
  }

  @Put('templates')
  @RequirePermissions('notifications.templates.manage')
  @ApiOperation({ summary: 'Create or update localized notification template with PII guard (PERM-092)' })
  async upsertTemplate(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(UpsertNotificationTemplateSchema))
    dto: UpsertNotificationTemplateDto,
    @Req() req: Request,
  ) {
    return this.notificationsService.upsertTemplate({
      principal,
      dto,
      ipAddress: req.ip || null,
    });
  }
}
