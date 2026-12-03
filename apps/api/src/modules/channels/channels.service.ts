import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  CHANNEL_OAUTH_STATE_TTL_SECONDS,
  REDIS_CHANNEL_OAUTH_SELECTION_PREFIX,
  REDIS_CHANNEL_OAUTH_STATE_PREFIX,
} from '@operix/config';
import {
  META_OAUTH_SCOPES,
  type ChannelConnectErrorCode,
  type ChannelConnectionDto,
  type ChannelProvider,
  type ChannelSetupGuidanceDto,
  type ChannelsOverviewDto,
  type ChannelType,
  type CompleteMetaOAuthSelectionDto,
  type ConnectChannelDto,
  type ConnectChannelResponseDto,
  type ConnectionStatus,
  type DisconnectChannelDto,
  type MetaOAuthSelectionDto,
} from '@operix/contracts';
import { and, asc, eq, ne } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import { channelConnections, channelCredentials } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { MetaOAuthClient, type MetaPage } from '../../integrations/messaging/meta-oauth.client.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { OAuthEphemeralStore } from './oauth-ephemeral.store.js';

interface StoredOAuthState {
  tenantId: string;
  userId: string;
  provider: ChannelProvider;
  redirectUri: string;
}

type MetaPageProvider = Extract<ChannelProvider, 'META_MESSENGER' | 'META_INSTAGRAM'>;

interface SelectableAccount {
  externalAccountId: string;
  displayName: string;
  pageId: string;
  pageName: string;
  encryptedPageToken: string;
}

interface StoredOAuthSelection {
  tenantId: string;
  userId: string;
  provider: MetaPageProvider;
  accounts: SelectableAccount[];
}

export type OAuthCallbackResult =
  | { kind: 'CONNECTED'; redirectUri: string; connection: ChannelConnectionDto }
  | { kind: 'SELECTION'; redirectUri: string; tenantId: string; selection: MetaOAuthSelectionDto }
  | {
      kind: 'FAILED';
      redirectUri: string;
      errorCode: ChannelConnectErrorCode;
      exception: DomainException;
    };

function isMetaPageProvider(provider: ChannelProvider): provider is MetaPageProvider {
  return provider === 'META_MESSENGER' || provider === 'META_INSTAGRAM';
}

function toSelectionDto(selectionId: string, stored: StoredOAuthSelection): MetaOAuthSelectionDto {
  return {
    selectionId,
    provider: stored.provider,
    accounts: stored.accounts.map(({ externalAccountId, displayName, pageId, pageName }) => ({
      externalAccountId,
      displayName,
      pageId,
      pageName,
    })),
  };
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
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(OAuthEphemeralStore) private readonly oauthStore: OAuthEphemeralStore,
    @Inject(MetaOAuthClient) private readonly metaOAuth: MetaOAuthClient,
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
        requiredPermissions: [...META_OAUTH_SCOPES.META_MESSENGER],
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
        requiredPermissions: [...META_OAUTH_SCOPES.META_INSTAGRAM],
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
        requiredPermissions: [...META_OAUTH_SCOPES.WHATSAPP_CLOUD],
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

  private get callbackBaseUrl(): string {
    return `${this.envService.env.API_PUBLIC_URL.replace(/\/+$/, '')}/api/v1/channels`;
  }

  /** Restricts post-OAuth redirects to our own web origins. */
  private resolveRedirectUri(requested: string | undefined): string {
    const { APP_URL, PORTAL_URL, CORS_ORIGINS } = this.envService.env;
    if (!requested) {
      return new URL('/portal/settings/channels', APP_URL).toString();
    }
    const allowed = new Set([APP_URL, PORTAL_URL, ...CORS_ORIGINS].map((u) => new URL(u).origin));
    if (!allowed.has(new URL(requested).origin)) {
      throw new DomainException('VALIDATION_ERROR', 'redirectUri origin is not allowed.');
    }
    return requested;
  }

  /** Keeps (channel, external account) unique across ALL tenants so webhooks never misroute. */
  private async assertAccountAvailable(
    channel: ChannelType,
    externalAccountId: string,
    tenantId: string,
  ): Promise<void> {
    await this.tenantDb.withSystemBypass(async (tx) => {
      const [conflict] = await tx
        .select({ id: channelConnections.id, tenantId: channelConnections.tenantId })
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.channel, channel),
            eq(channelConnections.externalAccountId, externalAccountId),
            ne(channelConnections.tenantId, tenantId),
          ),
        )
        .limit(1);

      if (conflict) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `External ${channel} account "${externalAccountId}" is already bound to another tenant workspace.`,
        );
      }
    });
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

    await this.assertAccountAvailable(channel, input.externalAccountId, input.tenantId);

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
    const redirectUri = this.resolveRedirectUri(input.dto.redirectUri);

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
      const { externalAccountId, accessToken } = input.dto;
      let metadata: Record<string, unknown> | undefined;

      // With a live Meta app, a supplied ID is accepted only if the token proves control of it.
      if (this.metaAppConfigured && accessToken && isMetaPageProvider(input.provider)) {
        const owned = await this.metaOAuth.resolvePageTokenAccount(accessToken);
        const ownedId =
          input.provider === 'META_INSTAGRAM' ? owned.instagramAccountId : owned.pageId;
        if (ownedId !== externalAccountId) {
          throw new DomainException(
            'PROVIDER_POLICY_REJECTED',
            'The access token does not belong to the supplied account ID.',
          );
        }
        await this.assertAccountAvailable(
          mapProviderToChannel(input.provider),
          externalAccountId,
          input.tenantId,
        );
        await this.metaOAuth.subscribePage(owned.pageId, accessToken);
        metadata = { pageId: owned.pageId };
      }

      const connection = await this.persistConnectedChannel({
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        provider: input.provider,
        externalAccountId,
        displayName: input.dto.displayName ?? `${input.provider} (${externalAccountId})`,
        accessToken: accessToken ?? `sandbox_meta_token_${randomUUID()}`,
        metadata,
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
    await this.oauthStore.put<StoredOAuthState>(
      `${REDIS_CHANNEL_OAUTH_STATE_PREFIX}${state}`,
      {
        tenantId: input.tenantId,
        userId: input.principal.userId,
        provider: input.provider,
        redirectUri,
      },
      CHANNEL_OAUTH_STATE_TTL_SECONDS,
    );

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

    const callbackUrl = `${this.callbackBaseUrl}/${input.provider}/callback`;

    if (this.metaAppConfigured) {
      const scopes = META_OAUTH_SCOPES[input.provider].join(',');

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
    providerError?: string;
    ipAddress: string | null;
  }): Promise<OAuthCallbackResult> {
    if (!input.state || (!input.code && !input.providerError)) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Missing required OAuth callback state or authorization code.',
      );
    }

    const storedState = await this.oauthStore.consume<StoredOAuthState>(
      `${REDIS_CHANNEL_OAUTH_STATE_PREFIX}${input.state}`,
    );
    if (!storedState || storedState.provider !== input.provider) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Invalid, expired, or already-used channel OAuth state nonce.',
      );
    }
    const { redirectUri, provider } = storedState;
    const failed = (errorCode: ChannelConnectErrorCode, message: string): OAuthCallbackResult => ({
      kind: 'FAILED',
      redirectUri,
      errorCode,
      exception: new DomainException('PROVIDER_POLICY_REJECTED', message),
    });

    if (!input.code) {
      return failed('denied', 'Meta authorization was cancelled or denied.');
    }

    // Sandbox mode exists only while no Meta app is configured.
    if (!this.metaAppConfigured) {
      const connection = await this.persistConnectedChannel({
        tenantId: storedState.tenantId,
        actorUserId: storedState.userId,
        provider,
        externalAccountId:
          input.externalAccountId ?? `${provider.toLowerCase()}_${randomUUID().slice(0, 8)}`,
        displayName:
          input.displayName ??
          (provider === 'META_INSTAGRAM'
            ? 'Instagram Sandbox Account'
            : provider === 'WHATSAPP_CLOUD'
              ? 'WhatsApp Sandbox Number'
              : 'Facebook Sandbox Page'),
        accessToken: `sandbox_oauth_${randomUUID()}`,
        ipAddress: input.ipAddress,
      });
      return { kind: 'CONNECTED', redirectUri, connection };
    }

    if (!isMetaPageProvider(provider)) {
      return failed(
        'whatsapp_unsupported',
        'WhatsApp onboarding through the OAuth redirect is not supported yet.',
      );
    }

    let pages: MetaPage[];
    try {
      const shortLived = await this.metaOAuth.exchangeCode(
        input.code,
        `${this.callbackBaseUrl}/${provider}/callback`,
      );
      // Page tokens issued from a long-lived user token do not expire on a timer.
      const longLived = await this.metaOAuth.exchangeLongLivedToken(shortLived);
      pages = await this.metaOAuth.listPages(longLived);
    } catch (err) {
      if (err instanceof DomainException) {
        return { kind: 'FAILED', redirectUri, errorCode: 'provider_error', exception: err };
      }
      throw err;
    }

    const accounts = this.toSelectableAccounts(provider, pages);
    if (accounts.length === 0) {
      return failed(
        'no_account',
        provider === 'META_INSTAGRAM'
          ? 'No Instagram professional account linked to an authorized Facebook Page was found.'
          : 'No authorized Facebook Page was found.',
      );
    }

    // An account is bound only after the user who started the flow confirms the choice.
    const selectionId = randomBytes(24).toString('base64url');
    const selection: StoredOAuthSelection = {
      tenantId: storedState.tenantId,
      userId: storedState.userId,
      provider,
      accounts,
    };
    await this.oauthStore.put(
      `${REDIS_CHANNEL_OAUTH_SELECTION_PREFIX}${selectionId}`,
      selection,
      CHANNEL_OAUTH_STATE_TTL_SECONDS,
    );

    return {
      kind: 'SELECTION',
      redirectUri,
      tenantId: storedState.tenantId,
      selection: toSelectionDto(selectionId, selection),
    };
  }

  private toSelectableAccounts(provider: MetaPageProvider, pages: MetaPage[]): SelectableAccount[] {
    return pages.flatMap((page) => {
      if (provider === 'META_INSTAGRAM' && !page.instagram) {
        return [];
      }
      const instagram = provider === 'META_INSTAGRAM' ? page.instagram : null;
      return [
        {
          externalAccountId: instagram?.id ?? page.id,
          displayName: instagram?.username ?? page.name,
          pageId: page.id,
          pageName: page.name,
          encryptedPageToken: this.aes.encrypt(page.accessToken, 'credentials'),
        },
      ];
    });
  }

  /** Returns a pending selection only to the tenant and user that started the OAuth flow. */
  private async loadOwnedSelection(
    selectionId: string,
    tenantId: string,
    userId: string,
  ): Promise<StoredOAuthSelection> {
    const stored = await this.oauthStore.peek<StoredOAuthSelection>(
      `${REDIS_CHANNEL_OAUTH_SELECTION_PREFIX}${selectionId}`,
    );
    if (!stored || stored.tenantId !== tenantId || stored.userId !== userId) {
      throw this.selectionNotFound();
    }
    return stored;
  }

  private selectionNotFound(): DomainException {
    return new DomainException(
      'RESOURCE_NOT_FOUND',
      'Account selection not found or expired. Please start the connection again.',
    );
  }

  async getOAuthSelection(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    selectionId: string;
  }): Promise<MetaOAuthSelectionDto> {
    const stored = await this.loadOwnedSelection(
      input.selectionId,
      input.tenantId,
      input.principal.userId,
    );
    return toSelectionDto(input.selectionId, stored);
  }

  async completeOAuthSelection(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    selectionId: string;
    dto: CompleteMetaOAuthSelectionDto;
    ipAddress: string | null;
  }): Promise<ChannelConnectionDto> {
    const stored = await this.loadOwnedSelection(
      input.selectionId,
      input.tenantId,
      input.principal.userId,
    );
    const account = stored.accounts.find(
      (a) => a.externalAccountId === input.dto.externalAccountId,
    );
    if (!account) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'The chosen account was not part of this Meta authorization.',
      );
    }
    await this.assertAccountAvailable(
      mapProviderToChannel(stored.provider),
      account.externalAccountId,
      input.tenantId,
    );

    const claimed = await this.oauthStore.consume<StoredOAuthSelection>(
      `${REDIS_CHANNEL_OAUTH_SELECTION_PREFIX}${input.selectionId}`,
    );
    if (!claimed) {
      throw this.selectionNotFound();
    }

    const pageToken = this.aes.decrypt(account.encryptedPageToken, 'credentials');
    // Subscribe before persisting: a connection that cannot receive webhooks must not show ACTIVE.
    await this.metaOAuth.subscribePage(account.pageId, pageToken);

    return this.persistConnectedChannel({
      tenantId: input.tenantId,
      actorUserId: input.principal.userId,
      provider: stored.provider,
      externalAccountId: account.externalAccountId,
      displayName: account.displayName,
      accessToken: pageToken,
      metadata: { pageId: account.pageId, pageName: account.pageName },
      ipAddress: input.ipAddress,
    });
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
