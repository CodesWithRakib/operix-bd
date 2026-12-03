import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  ChannelTypeSchema,
  ConnectionStatusSchema,
  type ChannelType,
  type ConnectionStatus,
} from './enums.js';

export const ChannelProviderSchema = z.enum([
  'META_MESSENGER',
  'META_INSTAGRAM',
  'WHATSAPP_CLOUD',
]);
export type ChannelProvider = z.infer<typeof ChannelProviderSchema>;

/** Facebook Login scopes per provider. Human Agent is an App Review feature, not a scope. */
export const META_OAUTH_SCOPES = {
  META_MESSENGER: [
    'pages_show_list',
    'pages_messaging',
    'pages_manage_metadata',
    'business_management',
  ],
  META_INSTAGRAM: [
    'instagram_basic',
    'instagram_manage_messages',
    'pages_show_list',
    'pages_read_engagement',
    'pages_manage_metadata',
    'pages_messaging',
    'business_management',
  ],
  WHATSAPP_CLOUD: ['whatsapp_business_messaging', 'whatsapp_business_management'],
} as const satisfies Record<ChannelProvider, readonly string[]>;

/**
 * Page webhook fields. Messenger and Instagram share one list because each subscribe call
 * replaces the app's field set on that Page.
 */
export const META_PAGE_SUBSCRIBED_FIELDS = [
  'messages',
  'messaging_postbacks',
  'message_deliveries',
  'message_reads',
] as const;

export const CompleteMetaOAuthSelectionSchema = z
  .object({
    externalAccountId: z.string().trim().min(1).max(255),
  })
  .strict();
export type CompleteMetaOAuthSelectionDto = z.infer<typeof CompleteMetaOAuthSelectionSchema>;

export interface MetaOAuthAccountDto {
  externalAccountId: string;
  displayName: string;
  pageId: string;
  pageName: string;
}

export interface MetaOAuthSelectionDto {
  selectionId: string;
  provider: ChannelProvider;
  accounts: MetaOAuthAccountDto[];
}

export type ChannelConnectErrorCode =
  | 'denied'
  | 'no_account'
  | 'provider_error'
  | 'whatsapp_unsupported';

export const WebhookProviderParamSchema = z.enum([
  'meta',
  'messenger',
  'instagram',
  'whatsapp',
]);
export type WebhookProviderParam = z.infer<typeof WebhookProviderParamSchema>;

export const ConnectChannelSchema = z
  .object({
    redirectUri: z.string().url().max(1000).optional(),
    code: z.string().trim().min(1).max(2000).optional(),
    externalAccountId: z.string().trim().min(1).max(255).optional(),
    displayName: z.string().trim().min(2).max(255).optional(),
    accessToken: z.string().trim().min(8).max(4000).optional(),
    wabaPayload: z
      .object({
        wabaId: z.string().trim().min(1).max(255),
        phoneNumberId: z.string().trim().min(1).max(255),
        displayPhoneNumber: z.string().trim().min(4).max(64).optional(),
        code: z.string().trim().min(1).max(2000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ConnectChannelDto = z.infer<typeof ConnectChannelSchema>;

export const DisconnectChannelSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type DisconnectChannelDto = z.infer<typeof DisconnectChannelSchema>;

export const WebhookEventsQuerySchema = OffsetPaginationQuerySchema.extend({
  provider: z.string().trim().max(40).optional(),
  status: z.string().trim().max(24).optional(),
  tenantId: z.string().uuid().optional(),
});
export type WebhookEventsQueryDto = z.infer<typeof WebhookEventsQuerySchema>;

export interface ChannelSetupGuidanceDto {
  channel: ChannelType;
  provider: ChannelProvider | 'WEBSITE_CHAT';
  liveCredentialsConfigured: boolean;
  appReviewRequired: boolean;
  requiredPermissions: string[];
  actionableStepsEn: string[];
  actionableStepsBn: string[];
}

export interface ChannelConnectionDto {
  id: string;
  tenantId: string;
  channel: ChannelType;
  provider: ChannelProvider | 'WEBSITE_CHAT' | 'LOOPBACK';
  externalAccountId: string;
  displayName: string;
  status: ConnectionStatus;
  hasStoredCredentials: boolean;
  appReviewPending: boolean;
  tokenExpiresAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelsOverviewDto {
  connections: ChannelConnectionDto[];
  guidance: ChannelSetupGuidanceDto[];
  metaAppConfigured: boolean;
  whatsappEmbeddedConfigured: boolean;
  graphApiVersion: string;
}

export interface ConnectChannelResponseDto {
  mode: 'OAUTH_REDIRECT' | 'CONNECTED';
  authUrl: string | null;
  state: string | null;
  sandboxMode: boolean;
  connection: ChannelConnectionDto | null;
}

export interface WebhookEventDto {
  id: string;
  provider: string;
  externalEventId: string;
  tenantId: string | null;
  signatureValid: boolean;
  status: string;
  errorMessage: string | null;
  payloadSanitized: Record<string, unknown>;
  receivedAt: string;
  processedAt: string | null;
}

export const ChannelHealthCheckSchema = z.object({
  channel: ChannelTypeSchema,
  status: ConnectionStatusSchema,
});
