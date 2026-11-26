import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  BackupRecordsQuerySchema,
  type BackupRecordsQueryDto,
  FeatureFlagKeySchema,
  JobFailuresQuerySchema,
  type JobFailuresQueryDto,
  LogRestoreDrillSchema,
  type LogRestoreDrillDto,
  ReplayWebhookSchema,
  type ReplayWebhookDto,
  RetryJobFailureSchema,
  type RetryJobFailureDto,
  SecurityEventsQuerySchema,
  type SecurityEventsQueryDto,
  ToggleFeatureFlagSchema,
  type ToggleFeatureFlagDto,
  UpdateIntegrationConfigSchema,
  type UpdateIntegrationConfigDto,
  UpdatePlatformSettingsSchema,
  type UpdatePlatformSettingsDto,
  WebhookEventsQuerySchema,
  type WebhookEventsQueryDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  Public,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { BackupsService } from './backups.service.js';
import { FeatureFlagsService } from './feature-flags.service.js';
import { JobRecoveryService } from './job-recovery.service.js';
import { PlatformHealthService } from './platform-health.service.js';
import { WebhookInspectorService } from './webhook-inspector.service.js';

const UuidParamSchema = z.string().uuid('Invalid resource UUID identifier');
const ProviderParamSchema = z.string().trim().min(2).max(60);

@ApiTags('Platform Operations')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('admin')
export class PlatformController {
  constructor(
    @Inject(PlatformHealthService) private readonly platformHealthService: PlatformHealthService,
    @Inject(FeatureFlagsService) private readonly featureFlagsService: FeatureFlagsService,
    @Inject(WebhookInspectorService)
    private readonly webhookInspectorService: WebhookInspectorService,
    @Inject(JobRecoveryService) private readonly jobRecoveryService: JobRecoveryService,
    @Inject(BackupsService) private readonly backupsService: BackupsService,
  ) {}

  @Get('health')
  @RequirePermissions('platform.dashboard.read')
  @ApiOperation({
    summary: 'Composite platform health separating core infra from third-party APIs (API-144)',
  })
  async getCompositeHealth() {
    return this.platformHealthService.getCompositeHealth();
  }

  @Get('settings')
  @RequirePermissions('platform.settings.manage')
  @ApiOperation({ summary: 'Read global platform settings and maintenance banner state (API-150)' })
  async getSettings() {
    return this.platformHealthService.getPlatformSettings();
  }

  @Patch('settings')
  @RequirePermissions('platform.settings.manage')
  @ApiOperation({ summary: 'Update global maintenance mode and retention settings (API-150)' })
  async updateSettings(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(UpdatePlatformSettingsSchema)) dto: UpdatePlatformSettingsDto,
    @Req() req: Request,
  ) {
    return this.platformHealthService.updatePlatformSettings({
      dto,
      principal,
      ipAddress: req.ip || null,
    });
  }

  @Get('integrations')
  @RequirePermissions('platform.integrations.manage')
  @ApiOperation({ summary: 'List third-party integration provider health and configuration (REQ-116)' })
  async listIntegrations() {
    return this.platformHealthService.listIntegrations();
  }

  @Patch('integrations/:provider')
  @RequirePermissions('platform.integrations.manage')
  @ApiOperation({ summary: 'Update global provider health telemetry or configuration (REQ-116)' })
  async updateIntegration(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('provider', new ZodValidationPipe(ProviderParamSchema)) provider: string,
    @Body(new ZodValidationPipe(UpdateIntegrationConfigSchema)) dto: UpdateIntegrationConfigDto,
    @Req() req: Request,
  ) {
    return this.platformHealthService.updateIntegration({
      provider,
      dto,
      principal,
      ipAddress: req.ip || null,
    });
  }

  @Get('webhooks')
  @RequirePermissions('platform.integrations.manage')
  @ApiOperation({ summary: 'Inspect sanitized webhook events globally across tenants (API-145)' })
  async listWebhooks(
    @Query(new ZodValidationPipe(WebhookEventsQuerySchema)) query: WebhookEventsQueryDto,
  ) {
    return this.webhookInspectorService.listWebhooks(query);
  }

  @Post('webhooks/:eventId/replay')
  @RequirePermissions('platform.jobs.retry')
  @ApiOperation({ summary: 'Replay failed verified webhook event idempotently (API-145)' })
  async replayWebhook(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('eventId', new ZodValidationPipe(UuidParamSchema)) eventId: string,
    @Body(new ZodValidationPipe(ReplayWebhookSchema)) dto: ReplayWebhookDto,
    @Req() req: Request,
  ) {
    return this.webhookInspectorService.replayWebhook({
      eventId,
      dto,
      principal,
      ipAddress: req.ip || null,
    });
  }

  @Get('jobs/queues')
  @RequirePermissions('platform.jobs.read')
  @ApiOperation({ summary: 'Inspect BullMQ queue depths (waiting, active, delayed, failed) (API-146)' })
  async getQueueDepths() {
    return this.jobRecoveryService.getQueueDepths();
  }

  @Get('jobs/failures')
  @RequirePermissions('platform.jobs.read')
  @ApiOperation({ summary: 'List dead-lettered and retried background job failures (API-146)' })
  async listJobFailures(
    @Query(new ZodValidationPipe(JobFailuresQuerySchema)) query: JobFailuresQueryDto,
  ) {
    return this.jobRecoveryService.listFailures(query);
  }

  @Post('jobs/failures/:id/retry')
  @RequirePermissions('platform.jobs.retry')
  @ApiOperation({
    summary: 'Safely retry DLQ job after reason check and courier/payment reconciliation (API-146)',
  })
  async retryJobFailure(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', new ZodValidationPipe(UuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(RetryJobFailureSchema)) dto: RetryJobFailureDto,
    @Req() req: Request,
  ) {
    return this.jobRecoveryService.retryFailure({
      failureId: id,
      dto,
      principal,
      ipAddress: req.ip || null,
    });
  }

  @Get('feature-flags')
  @RequirePermissions('platform.feature_flags.manage')
  @ApiOperation({ summary: 'List global feature flags and per-tenant overrides (API-147)' })
  async listFeatureFlags() {
    return this.featureFlagsService.listFlags();
  }

  @Patch('feature-flags/:key')
  @RequirePermissions('platform.feature_flags.manage')
  @ApiOperation({ summary: 'Toggle global feature flag or per-tenant override (API-147)' })
  async updateFeatureFlag(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('key', new ZodValidationPipe(FeatureFlagKeySchema)) key: string,
    @Body(new ZodValidationPipe(ToggleFeatureFlagSchema)) dto: ToggleFeatureFlagDto,
    @Req() req: Request,
  ) {
    return this.featureFlagsService.updateFlag({
      flagKey: key,
      dto,
      principal,
      ipAddress: req.ip || null,
    });
  }

  @Get('backups')
  @RequirePermissions('platform.backups.read')
  @ApiOperation({ summary: 'List automated PostgreSQL backup and restore drill logs (API-148)' })
  async listBackups(
    @Query(new ZodValidationPipe(BackupRecordsQuerySchema)) query: BackupRecordsQueryDto,
  ) {
    return this.backupsService.listBackups(query);
  }

  @Post('backups/drills')
  @RequirePermissions('platform.backups.read')
  @ApiOperation({ summary: 'Record verified PostgreSQL restore drill RPO/RTO evidence (API-148)' })
  async logRestoreDrill(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(LogRestoreDrillSchema)) dto: LogRestoreDrillDto,
    @Req() req: Request,
  ) {
    return this.backupsService.logRestoreDrill({
      dto,
      principal,
      ipAddress: req.ip || null,
    });
  }

  @Get('security-events')
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'List platform-wide security anomaly events (UI-085)' })
  async listSecurityEvents(
    @Query(new ZodValidationPipe(SecurityEventsQuerySchema)) query: SecurityEventsQueryDto,
  ) {
    return this.backupsService.listSecurityEvents(query);
  }
}

@ApiTags('Platform Status')
@Public()
@Controller('platform')
export class PlatformStatusController {
  constructor(
    @Inject(PlatformHealthService) private readonly platformHealthService: PlatformHealthService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Public maintenance banner state without sensitive infrastructure details' })
  async getPublicStatus() {
    const settings = await this.platformHealthService.getPlatformSettings();
    return {
      maintenanceMode: settings.maintenanceMode,
      maintenanceMessage: settings.maintenanceMessage,
    };
  }
}
