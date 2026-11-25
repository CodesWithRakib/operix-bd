import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  CHANNEL_OAUTH_STATE_TTL_SECONDS,
  REDIS_CHANNEL_OAUTH_STATE_PREFIX,
} from '@operix/config';
import type {
  ChannelConnectionDto,
  ChannelProvider,
  ChannelSetupGuidanceDto,
  ChannelsOverviewDto,
  ChannelType,
  ConnectChannelDto,
  ConnectChannelResponseDto,
  ConnectionStatus,
  DisconnectChannelDto,
} from '@operix/contracts';
import { and, asc, eq, ne } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import { channelConnections, channelCredentials } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { RedisService } from '../../core/redis/redis.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

interface StoredOAuthState {
  tenantId: string;
  userId: string;
  provider: ChannelProvider;
  redirectUri: string;
}

export function mapProviderToChannel(provider: ChannelProvider): ChannelType {
  switch (provider) {
    case 'META_MESSENGER':
      return 'MESSENGER';
    case 'META_INSTAGRAM':
      return 'INSTAGRAM';
    case 'WHATSAPP_CLOUD':
      return 'WHATSAPP';
  }
}

export function mapChannelToProvider(channel: ChannelType): ChannelProvider | 'WEBSITE_CHAT' {
  switch (channel) {
    case 'MESSENGER':
      return 'META_MESSENGER';
    case 'INSTAGRAM':
      return 'META_INSTAGRAM';
    case 'WHATSAPP':
      return 'WHATSAPP_CLOUD';
    case 'WEBSITE_CHAT':
      return 'WEBSITE_CHAT';
  }
}

@Injectable()
export class ChannelsService {
  private readonly fallbackOAuthStates = new Map<
    string,
    { state: StoredOAuthState; expiresAtMs: number }
  >();

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
  ) {}

  get metaAppConfigured(): boolean {
    return Boolean(this.envService.env.META_APP_ID && this.envService.env.META_APP_SECRET);
  }

  get whatsappEmbeddedConfigured(): boolean {
    return this.metaAppConfigured && Boolean(this.envService.env.WHATSAPP_EMBEDDED_CONFIG_ID);
  }

  private get graphVersion(): string {
    return this.envService.env.META_GRAPH_API_VERSION || 'v26.0';
  }

  private toDto(row: typeof channelConnections.$inferSelect): ChannelConnectionDto {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const providerRaw =
      typeof meta.provider === 'string'
        ? (meta.provider as ChannelConnectionDto['provider'])
        : mapChannelToProvider(row.channel as ChannelType);

    return {
      id: row.id,
      tenantId: row.tenantId,
      channel: row.channel as ChannelType,
      provider: providerRaw,
      externalAccountId: row.externalAccountId,
      displayName: row.displayName,
      status: row.status as ConnectionStatus,
      hasStoredCredentials: Boolean(row.credentialId),
      appReviewPending:
        row.channel !== 'WEBSITE_CHAT' && (!this.metaAppConfigured || meta.appReviewStatus !== 'VERIFIED'),
      tokenExpiresAt: row.tokenExpiresAt?.toISOString() ?? null,
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      lastError: row.lastError,
      metadata: meta,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  buildSetupGuidance(): ChannelSetupGuidanceDto[] {
    const metaReady = this.metaAppConfigured;
    const waReady = this.whatsappEmbeddedConfigured;

    return [
      {
        channel: 'MESSENGER',
        provider: 'META_MESSENGER',
        liveCredentialsConfigured: metaReady,
        appReviewRequired: true,
        requiredPermissions: ['pages_messaging', 'pages_manage_metadata', 'HUMAN_AGENT'],
        actionableStepsEn: [
          metaReady
            ? 'Meta App credentials loaded. Authorize a Facebook Page to subscribe webhooks.'
            : 'META_APP_ID / META_APP_SECRET not configured — Development Mode sandbox connection available.',
          'Complete Meta Business Verification & App Review (pages_messaging, HUMAN_AGENT) before onboarding external sellers.',
        ],
        actionableStepsBn: [
          metaReady
            ? 'Meta অ্যাপ ক্রেডেনশিয়াল সেট করা আছে। ওয়েবহুক সাবস্ক্রাইব করতে Facebook পেজ অনুমোদন করুন।'
            : 'META_APP_ID / META_APP_SECRET কনফিগার করা হয়নি — ডেভেলপমেন্ট স্যান্ডবক্স মোড চালু আছে।',
          'বহিরাগত সেলারদের লাইভ পেজ যুক্ত করার আগে Meta Business Verification ও App Review সম্পন্ন করুন।',
        ],
      },
      {
        channel: 'INSTAGRAM',
        provider: 'META_INSTAGRAM',
        liveCredentialsConfigured: metaReady,
        appReviewRequired: true,
        requiredPermissions: ['instagram_basic', 'instagram_manage_messages', 'pages_messaging'],
        actionableStepsEn: [
          'Target Instagram account must be a Professional (Business/Creator) account linked to a Facebook Page.',
          'Enable Connected Tools -> Allow Access to Messages in seller Instagram Privacy settings.',
        ],
        actionableStepsBn: [
          'ইনস্টাগ্রাম অ্যাকাউন্টটি অবশ্যই প্রফেশনাল (Business/Creator) হতে হবে এবং একটি Facebook পেজের সাথে লিংক থাকতে হবে।',
          'সেলারের Instagram প্রাইভেসি সেটিংসে "Allow Access to Messages" চালু থাকতে হবে।',
        ],
      },
      {
        channel: 'WHATSAPP',
        provider: 'WHATSAPP_CLOUD',
        liveCredentialsConfigured: waReady,
        appReviewRequired: true,
        requiredPermissions: ['whatsapp_business_messaging', 'whatsapp_business_management'],
        actionableStepsEn: [
          waReady
            ? 'WhatsApp Embedded Signup ready for WABA & Phone Number ID onboarding.'
            : 'WHATSAPP_EMBEDDED_CONFIG_ID pending — Development Mode / sandbox WABA registration supported.',
          'Outside the 24-hour customer care window, Meta-approved WhatsApp templates are mandatory.',
        ],
        actionableStepsBn: [
          waReady
            ? 'WhatsApp Embedded Signup WABA ও নম্বর সংযোগের জন্য প্রস্তুত।'
            : 'WHATSAPP_EMBEDDED_CONFIG_ID সেট নেই — স্যান্ডবক্স WABA সংযোগ সমর্থিত।',
          '২৪ ঘণ্টার কাস্টমার কেয়ার উইন্ডো শেষ হলে অনুমোদিত WhatsApp টেমপ্লেট পাঠানো বাধ্যতামূলক।',
        ],
      },
      {
        channel: 'WEBSITE_CHAT',
        provider: 'WEBSITE_CHAT',
        liveCredentialsConfigured: true,
        appReviewRequired: false,
        requiredPermissions: ['ALLOWED_ORIGINS_HTTPS'],
        actionableStepsEn: [
          'Operix-owned Shadow-DOM live chat widget ready — configure HTTPS allowed origins & embed script below.',
        ],
        actionableStepsBn: [
          'অপেরিক্সের নিজস্ব শ্যাডো-ডম লাইভ চ্যাট উইজেট সক্রিয় — নিচে ডোমেইন অনুমোদন ও এম্বেড কোড সেটআপ করুন।',
        ],
      },
    ];
  }

  async listChannels(tenantId: string): Promise<ChannelsOverviewDto> {
    const connections = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(channelConnections)
        .where(eq(channelConnections.tenantId, tenantId))
        .orderBy(asc(channelConnections.channel), asc(channelConnections.displayName));

      return rows.map((r) => this.toDto(r));
    });

    return {
      connections,
      guidance: this.buildSetupGuidance(),
      metaAppConfigured: this.metaAppConfigured,
      whatsappEmbeddedConfigured: this.whatsappEmbeddedConfigured,
      graphApiVersion: this.graphVersion,
    };
  }

  private async saveOAuthState(state: string, payload: StoredOAuthState): Promise<void> {
    if (await this.redisService.ensureConnected()) {
      await this.redisService.client.set(
        `${REDIS_CHANNEL_OAUTH_STATE_PREFIX}${state}`,
        JSON.stringify(payload),
        'EX',
        CHANNEL_OAUTH_STATE_TTL_SECONDS,
      );
      return;
    }
    this.fallbackOAuthStates.set(state, {
      state: payload,
      expiresAtMs: Date.now() + CHANNEL_OAUTH_STATE_TTL_SECONDS * 1000,
    });
  }

  private async consumeOAuthState(state: string): Promise<StoredOAuthState | null> {
    if (await this.redisService.ensureConnected()) {
      const key = `${REDIS_CHANNEL_OAUTH_STATE_PREFIX}${state}`;
      const raw = await this.redisService.client.get(key);
      if (!raw) {
        return null;
      }
      const deleted = await this.redisService.client.del(key);
      if (deleted !== 1) {
        return null;
      }
      return JSON.parse(raw) as StoredOAuthState;
    }

    const entry = this.fallbackOAuthStates.get(state);
    this.fallbackOAuthStates.delete(state);
    if (!entry || Date.now() > entry.expiresAtMs) {
      return null;
    }
    return entry.state;
  }

  private async persistConnectedChannel(input: {
    tenantId: string;
    actorUserId: string;
    provider: ChannelProvider;
    externalAccountId: string;
    displayName: string;
    accessToken: string;
    metadata?: Record<string, unknown>;
    tokenExpiresAt?: Date | null;
    ipAddress: string | null;
  }): Promise<ChannelConnectionDto> {
    const channel = mapProviderToChannel(input.provider);

    // Ensure unique (channel, external_account_id) globally across ALL tenants so webhooks never misroute
    await this.tenantDb.withSystemBypass(async (tx) => {
      const [conflict] = await tx
        .select({ id: channelConnections.id, tenantId: channelConnections.tenantId })
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.channel, channel),
            eq(channelConnections.externalAccountId, input.externalAccountId),
            ne(channelConnections.tenantId, input.tenantId),
          ),
        )
        .limit(1);

      if (conflict) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `External ${channel} account "${input.externalAccountId}" is already bound to another tenant workspace.`,
        );
      }
    });

    const ciphertext = this.aes.encrypt(
      JSON.stringify({
        accessToken: input.accessToken,
        provider: input.provider,
        externalAccountId: input.externalAccountId,
        boundAt: new Date().toISOString(),
      }),
      'credentials',
    );

    const connRow = await this.tenantDb.withTenant(input.tenantId, async (tx: OperixTx) => {
      const now = new Date();
      const [existingConn] = await tx
        .select()
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.tenantId, input.tenantId),
            eq(channelConnections.channel, channel),
            eq(channelConnections.externalAccountId, input.externalAccountId),
          ),
        )
        .limit(1);

      let credentialId = existingConn?.credentialId ?? null;
      if (credentialId) {
        await tx
          .update(channelCredentials)
          .set({
            provider: input.provider,
            encryptedTokenPayload: ciphertext,
            rotatedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(channelCredentials.id, credentialId),
              eq(channelCredentials.tenantId, input.tenantId),
            ),
          );
      } else {
        const [cred] = await tx
          .insert(channelCredentials)
          .values({
            tenantId: input.tenantId,
            provider: input.provider,
            secretRef: `aes-v1:${input.provider}:${input.externalAccountId}`,
            encryptedTokenPayload: ciphertext,
            keyVersion: 1,
          })
          .returning({ id: channelCredentials.id });
        if (!cred) {
          throw new Error('Failed to store encrypted channel credential');
        }
        credentialId = cred.id;
      }

      const mergedMeta: Record<string, unknown> = {
        provider: input.provider,
        adapter: this.metaAppConfigured ? 'META_GRAPH_API' : 'SANDBOX_META_DEV',
        appReviewStatus: this.metaAppConfigured ? 'VERIFIED' : 'DEV_MODE_SANDBOX',
        ...input.metadata,
      };

      let savedConn: typeof channelConnections.$inferSelect | undefined;
      if (existingConn) {
        const [updated] = await tx
          .update(channelConnections)
          .set({
            displayName: input.displayName,
            status: 'ACTIVE',
            credentialId,
            metadata: mergedMeta,
            tokenExpiresAt: input.tokenExpiresAt ?? null,
            lastSyncedAt: now,
            lastError: null,
            updatedAt: now,
          })
          .where(eq(channelConnections.id, existingConn.id))
          .returning();
        savedConn = updated;
      } else {
        const [created] = await tx
          .insert(channelConnections)
          .values({
            tenantId: input.tenantId,
            channel,
            externalAccountId: input.externalAccountId,
            displayName: input.displayName,
            status: 'ACTIVE',
            credentialId,
            metadata: mergedMeta,
            tokenExpiresAt: input.tokenExpiresAt ?? null,
            lastSyncedAt: now,
          })
          .returning();
        savedConn = created;
      }

      if (!savedConn) {
        throw new Error('Failed to persist channel connection');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        actorType: 'USER',
        action: 'channels.connected',
        entityType: 'channel_connection',
        entityId: savedConn.id,
        afterData: {
          channel,
          provider: input.provider,
          externalAccountId: input.externalAccountId,
          displayName: input.displayName,
          status: 'ACTIVE',
        },
        ipAddress: input.ipAddress,
      });

      return savedConn;
    });

    return this.toDto(connRow);
  }

  async connectChannel(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    provider: ChannelProvider;
    dto: ConnectChannelDto;
    ipAddress: string | null;
  }): Promise<ConnectChannelResponseDto> {
    const redirectUri =
      input.dto.redirectUri ??
      `${this.envService.env.API_PUBLIC_URL.replace(/\/+$/, '')}/api/v1/channels/${input.provider}/callback`;

    if (input.provider === 'WHATSAPP_CLOUD' && input.dto.wabaPayload) {
      const connection = await this.persistConnectedChannel({
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        provider: input.provider,
        externalAccountId: input.dto.wabaPayload.phoneNumberId,
        displayName:
          input.dto.displayName ??
          input.dto.wabaPayload.displayPhoneNumber ??
          `WhatsApp (${input.dto.wabaPayload.phoneNumberId})`,
        accessToken:
          input.dto.accessToken ?? `sandbox_wa_token_${randomUUID()}`,
        metadata: {
          wabaId: input.dto.wabaPayload.wabaId,
          phoneNumberId: input.dto.wabaPayload.phoneNumberId,
          displayPhoneNumber: input.dto.wabaPayload.displayPhoneNumber ?? null,
        },
        ipAddress: input.ipAddress,
      });
      return {
        mode: 'CONNECTED',
        authUrl: null,
        state: null,
        sandboxMode: !this.metaAppConfigured,
        connection,
      };
    }

    if (input.dto.externalAccountId && (input.dto.accessToken || !this.metaAppConfigured)) {
      const connection = await this.persistConnectedChannel({
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        provider: input.provider,
        externalAccountId: input.dto.externalAccountId,
        displayName:
          input.dto.displayName ?? `${input.provider} (${input.dto.externalAccountId})`,
        accessToken: input.dto.accessToken ?? `sandbox_meta_token_${randomUUID()}`,
        ipAddress: input.ipAddress,
      });
      return {
        mode: 'CONNECTED',
        authUrl: null,
        state: null,
        sandboxMode: !this.metaAppConfigured,
        connection,
      };
    }

    const state = randomBytes(24).toString('base64url');
    await this.saveOAuthState(state, {
      tenantId: input.tenantId,
      userId: input.principal.userId,
      provider: input.provider,
      redirectUri,
    });

    await this.tenantDb.withTenant(input.tenantId, (tx) =>
      this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'channels.connect_started',
        entityType: 'channel_connection',
        afterData: { provider: input.provider },
        ipAddress: input.ipAddress,
      }),
    );

    const callbackUrl = `${this.envService.env.API_PUBLIC_URL.replace(/\/+$/, '')}/api/v1/channels/${input.provider}/callback`;

    if (this.metaAppConfigured) {
      const scopes =
        input.provider === 'META_INSTAGRAM'
          ? 'instagram_basic,instagram_manage_messages,pages_messaging'
          : input.provider === 'WHATSAPP_CLOUD'
            ? 'whatsapp_business_messaging,whatsapp_business_management'
            : 'pages_messaging,pages_manage_metadata,HUMAN_AGENT';

      const qs = new URLSearchParams({
        client_id: this.envService.env.META_APP_ID!,
        redirect_uri: callbackUrl,
        state,
        scope: scopes,
        response_type: 'code',
      });
      if (input.provider === 'WHATSAPP_CLOUD' && this.envService.env.WHATSAPP_EMBEDDED_CONFIG_ID) {
        qs.set('config_id', this.envService.env.WHATSAPP_EMBEDDED_CONFIG_ID);
      }

      return {
        mode: 'OAUTH_REDIRECT',
        authUrl: `https://www.facebook.com/${this.graphVersion}/dialog/oauth?${qs.toString()}`,
        state,
        sandboxMode: false,
        connection: null,
      };
    }

    const devQs = new URLSearchParams({
      code: `sandbox_code_${randomUUID().slice(0, 8)}`,
      state,
    });
    return {
      mode: 'OAUTH_REDIRECT',
      authUrl: `${callbackUrl}?${devQs.toString()}`,
      state,
      sandboxMode: true,
      connection: null,
    };
  }

  async handleOAuthCallback(input: {
    provider: ChannelProvider;
    code?: string;
    state?: string;
    externalAccountId?: string;
    displayName?: string;
    ipAddress: string | null;
  }): Promise<{ redirectUri: string; connection: ChannelConnectionDto }> {
    if (!input.state || !input.code) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Missing required OAuth callback state or authorization code.',
      );
    }

    const storedState = await this.consumeOAuthState(input.state);
    if (!storedState || storedState.provider !== input.provider) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Invalid, expired, or already-used channel OAuth state nonce.',
      );
    }

    let exchangedToken = `sandbox_oauth_${randomUUID()}`;
    let resolvedAccountId =
      input.externalAccountId ?? `${storedState.provider.toLowerCase()}_${randomUUID().slice(0, 8)}`;
    let resolvedDisplayName =
      input.displayName ??
      (storedState.provider === 'META_INSTAGRAM'
        ? 'Instagram Sandbox Account'
        : storedState.provider === 'WHATSAPP_CLOUD'
          ? 'WhatsApp Sandbox Number'
          : 'Facebook Sandbox Page');

    if (this.metaAppConfigured && !input.code.startsWith('sandbox_code_')) {
      const callbackUrl = `${this.envService.env.API_PUBLIC_URL.replace(/\/+$/, '')}/api/v1/channels/${input.provider}/callback`;
      const tokenQs = new URLSearchParams({
        client_id: this.envService.env.META_APP_ID!,
        client_secret: this.envService.env.META_APP_SECRET!,
        redirect_uri: callbackUrl,
        code: input.code,
      });

      const res = await fetch(
        `https://graph.facebook.com/${this.graphVersion}/oauth/access_token?${tokenQs.toString()}`,
      );
      if (!res.ok) {
        throw new DomainException(
          'PROVIDER_POLICY_REJECTED',
          `Meta OAuth token exchange failed (${res.status}).`,
        );
      }
      const tokenData = (await res.json()) as { access_token?: string };
      if (!tokenData.access_token) {
        throw new DomainException(
          'PROVIDER_POLICY_REJECTED',
          'Meta OAuth response did not include an access_token.',
        );
      }
      exchangedToken = tokenData.access_token;

      if (storedState.provider === 'META_MESSENGER' || storedState.provider === 'META_INSTAGRAM') {
        const accountsRes = await fetch(
          `https://graph.facebook.com/${this.graphVersion}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}`,
          { headers: { authorization: `Bearer ${exchangedToken}` } },
        );
        if (accountsRes.ok) {
          const accJson = (await accountsRes.json()) as {
            data?: Array<{
              id: string;
              name: string;
              access_token?: string;
              instagram_business_account?: { id: string; username?: string };
            }>;
          };
          const firstPage = accJson.data?.[0];
          if (firstPage) {
            if (storedState.provider === 'META_INSTAGRAM' && firstPage.instagram_business_account) {
              resolvedAccountId = firstPage.instagram_business_account.id;
              resolvedDisplayName =
                firstPage.instagram_business_account.username ?? firstPage.name;
            } else {
              resolvedAccountId = firstPage.id;
              resolvedDisplayName = firstPage.name;
            }
            if (firstPage.access_token) {
              exchangedToken = firstPage.access_token;
            }
          }
        }
      }
    }

    const connection = await this.persistConnectedChannel({
      tenantId: storedState.tenantId,
      actorUserId: storedState.userId,
      provider: storedState.provider,
      externalAccountId: resolvedAccountId,
      displayName: resolvedDisplayName,
      accessToken: exchangedToken,
      ipAddress: input.ipAddress,
    });

    return {
      redirectUri: storedState.redirectUri,
      connection,
    };
  }

  async disconnectChannel(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    connectionId: string;
    dto: DisconnectChannelDto;
    ipAddress: string | null;
  }): Promise<{ disconnected: boolean }> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.tenantId, input.tenantId),
            eq(channelConnections.id, input.connectionId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new DomainException(
          'RESOURCE_NOT_FOUND',
          'Channel connection not found in active tenant.',
        );
      }

      const prevCredId = existing.credentialId;
      await tx
        .update(channelConnections)
        .set({
          status: 'DISCONNECTED',
          credentialId: null,
          tokenExpiresAt: null,
          lastError: input.dto.reason ?? 'Disconnected by authorized administrator',
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, existing.id));

      if (prevCredId) {
        await tx
          .delete(channelCredentials)
          .where(
            and(
              eq(channelCredentials.id, prevCredId),
              eq(channelCredentials.tenantId, input.tenantId),
            ),
          );
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'channels.disconnected',
        entityType: 'channel_connection',
        entityId: existing.id,
        beforeData: { status: existing.status, hasCredential: Boolean(prevCredId) },
        afterData: { status: 'DISCONNECTED', hasCredential: false },
        reason: input.dto.reason ?? null,
        ipAddress: input.ipAddress,
      });
    });

    return { disconnected: true };
  }
}
