import { createHash, createHmac } from 'node:crypto';
import { normalizeCourierStatus, type CourierAreaDto } from '@operix/contracts';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { RedisService } from '../../core/redis/redis.module.js';
import {
  CourierAmbiguousError,
  CourierAuthError,
  type CourierCancelResult,
  type CourierCreateShipmentInput,
  type CourierCreateShipmentResult,
  type CourierCredentialsMap,
  type CourierFindByInvoiceResult,
  type CourierHttpFetch,
  type CourierProviderAdapter,
  type CourierTrackingResult,
  type CourierWebhookNormalizedEvent,
} from './courier-provider.interface.js';
import {
  defaultCourierHttpFetch,
  pickNumber,
  pickString,
  requestCourierJson,
  safeEqualString,
} from './http-courier-base.adapter.js';

const DEFAULT_PATHAO_BASE_URL = 'https://api-hermes.pathao.com';
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

export interface PathaoStoreDto {
  storeId: number;
  storeName: string;
  storeAddress: string;
  isActive: boolean;
  isDefaultStore: boolean;
  cityId: number | null;
  zoneId: number | null;
  hubId: number | null;
}

export interface PathaoCreateStoreInput {
  name: string;
  contactName: string;
  contactNumber: string;
  secondaryContact?: string;
  otpNumber?: string;
  address: string;
  cityId: number;
  zoneId: number;
  areaId: number;
}

export interface PathaoZoneDto {
  zoneId: number;
  zoneName: string;
}

export interface PathaoAreaDetailDto {
  areaId: number;
  areaName: string;
  homeDeliveryAvailable: boolean;
  pickupAvailable: boolean;
}

export interface PathaoPricePlanInput {
  storeId?: number;
  itemType?: number;
  deliveryType?: number;
  itemWeightKg: number;
  recipientCity: number;
  recipientZone: number;
}

export interface PathaoPricePlanResult {
  price: number;
  discount: number;
  promoDiscount: number;
  planId: number | null;
  codEnabled: boolean;
  codPercentage: number;
  additionalCharge: number;
  finalPrice: number;
  rawPayload: Record<string, unknown>;
}

interface CachedPathaoToken {
  accessToken: string;
  refreshToken: string | null;
  issuedAtMs: number;
  expiresAtMs: number;
}

function extractArrayData(res: Record<string, unknown>): Array<Record<string, unknown>> {
  const data = res.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const nested = (data as Record<string, unknown>).data;
    if (Array.isArray(nested)) {
      return nested.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
    }
  }
  if (Array.isArray(data)) {
    return data.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }
  return [];
}

function clampPathaoWeightKg(parcelWeightGrams: number): number {
  const kg = parcelWeightGrams > 0 ? parcelWeightGrams / 1000 : 0.5;
  return Number(Math.max(0.5, Math.min(10, kg)).toFixed(2));
}

export class PathaoAdapter implements CourierProviderAdapter {
  readonly code = 'PATHAO' as const;
  readonly displayName = 'Pathao Courier';
  readonly supportsApiBooking = true;
  readonly supportsWebhooks = true;

  private readonly memoryTokens = new Map<string, CachedPathaoToken>();
  private readonly inFlightTokenRequests = new Map<string, Promise<string>>();
  private readonly memoryDefaultStoreIds = new Map<string, number>();

  constructor(
    private readonly envService?: ApiEnvService,
    private readonly redisService?: RedisService,
  ) {}

  private resolveConfig(credentials: CourierCredentialsMap | null) {
    const env = this.envService?.env;
    const clientId = credentials?.clientId?.trim() || env?.PATHAO_CLIENT_ID?.trim() || '';
    const clientSecret = credentials?.clientSecret?.trim() || env?.PATHAO_CLIENT_SECRET?.trim() || '';
    const username = credentials?.username?.trim() || env?.PATHAO_USERNAME?.trim() || '';
    const password = credentials?.password?.trim() || env?.PATHAO_PASSWORD?.trim() || '';
    if (!clientId || !clientSecret || !username || !password) {
      throw new CourierAuthError(
        'Pathao requires clientId, clientSecret, username, and password credentials.',
      );
    }
    return {
      baseUrl: (
        credentials?.baseUrl?.trim() ||
        env?.PATHAO_BASE_URL?.trim() ||
        DEFAULT_PATHAO_BASE_URL
      ).replace(/\/+$/, ''),
      clientId,
      clientSecret,
      username,
      password,
      storeId: credentials?.storeId?.trim() || env?.PATHAO_STORE_ID?.trim() || null,
      webhookSecret: credentials?.webhookSecret?.trim() || clientSecret,
    };
  }

  private getTokenCacheKey(cfg: ReturnType<PathaoAdapter['resolveConfig']>): string {
    const digest = createHash('sha256')
      .update(`${cfg.baseUrl}|${cfg.clientId}|${cfg.username}`)
      .digest('hex');
    return `courier:pathao:token:${digest}`;
  }

  private async readCachedToken(cacheKey: string): Promise<CachedPathaoToken | null> {
    if (this.redisService) {
      try {
        if (await this.redisService.ensureConnected()) {
          const raw = await this.redisService.client.get(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw) as Partial<CachedPathaoToken>;
            if (typeof parsed.accessToken === 'string' && typeof parsed.expiresAtMs === 'number') {
              const entry: CachedPathaoToken = {
                accessToken: parsed.accessToken,
                refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null,
                issuedAtMs: typeof parsed.issuedAtMs === 'number' ? parsed.issuedAtMs : Date.now(),
                expiresAtMs: parsed.expiresAtMs,
              };
              this.memoryTokens.set(cacheKey, entry);
              return entry;
            }
          }
        }
      } catch {
        // Non-fatal: fall back to process memory cache
      }
    }
    return this.memoryTokens.get(cacheKey) ?? null;
  }

  private async writeCachedToken(
    cacheKey: string,
    entry: CachedPathaoToken,
    expiresInSeconds: number,
  ): Promise<void> {
    this.memoryTokens.set(cacheKey, entry);
    if (this.redisService) {
      try {
        if (await this.redisService.ensureConnected()) {
          const redisTtlSeconds = Math.max(Math.round(expiresInSeconds) + 86400, 3600);
          await this.redisService.client.set(cacheKey, JSON.stringify(entry), 'EX', redisTtlSeconds);
        }
      } catch {
        // Non-fatal: memory cache remains valid
      }
    }
  }

  private isTokenStillFresh(entry: CachedPathaoToken, now: number): boolean {
    const totalLifetimeMs = Math.max(0, entry.expiresAtMs - entry.issuedAtMs);
    const bufferMs = Math.min(TOKEN_REFRESH_BUFFER_MS, Math.max(1_000, Math.floor(totalLifetimeMs * 0.1)));
    return entry.expiresAtMs - bufferMs > now;
  }

  private async requestTokenPayload(
    url: string,
    body: Record<string, string>,
    httpFetch: CourierHttpFetch,
  ): Promise<{ accessToken: string; refreshToken: string | null; expiresInSeconds: number }> {
    const tokenRes = await requestCourierJson(
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      },
      httpFetch,
      'Pathao OAuth',
    );
    const accessToken = pickString(tokenRes, 'access_token');
    if (!accessToken) {
      throw new CourierAuthError('Pathao issue-token returned no access_token.');
    }
    const refreshToken = pickString(tokenRes, 'refresh_token');
    const expiresInSeconds = pickNumber(tokenRes, 'expires_in') ?? 432000;
    return { accessToken, refreshToken, expiresInSeconds };
  }

  private async issueToken(
    cfg: ReturnType<PathaoAdapter['resolveConfig']>,
    httpFetch: CourierHttpFetch,
    forceRefresh = false,
  ): Promise<string> {
    const cacheKey = this.getTokenCacheKey(cfg);
    const inFlightKey = `${cacheKey}:${forceRefresh ? 'force' : 'normal'}`;
    const existingFlight = this.inFlightTokenRequests.get(inFlightKey);
    if (existingFlight) {
      return existingFlight;
    }

    const work = (async () => {
      const now = Date.now();
      const cached = await this.readCachedToken(cacheKey);
      if (!forceRefresh && cached && this.isTokenStillFresh(cached, now)) {
        return cached.accessToken;
      }

      const tokenUrl = `${cfg.baseUrl}/aladdin/api/v1/issue-token`;
      if (cached?.refreshToken) {
        try {
          const refreshed = await this.requestTokenPayload(
            tokenUrl,
            {
              client_id: cfg.clientId,
              client_secret: cfg.clientSecret,
              grant_type: 'refresh_token',
              refresh_token: cached.refreshToken,
            },
            httpFetch,
          );
          const issuedAtMs = Date.now();
          await this.writeCachedToken(
            cacheKey,
            {
              accessToken: refreshed.accessToken,
              refreshToken: refreshed.refreshToken ?? cached.refreshToken,
              issuedAtMs,
              expiresAtMs: issuedAtMs + refreshed.expiresInSeconds * 1000,
            },
            refreshed.expiresInSeconds,
          );
          return refreshed.accessToken;
        } catch {
          // Refresh token expired/revoked — fall back cleanly to password grant
        }
      }

      const issued = await this.requestTokenPayload(
        tokenUrl,
        {
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          username: cfg.username,
          password: cfg.password,
          grant_type: 'password',
        },
        httpFetch,
      );
      const issuedAtMs = Date.now();
      await this.writeCachedToken(
        cacheKey,
        {
          accessToken: issued.accessToken,
          refreshToken: issued.refreshToken,
          issuedAtMs,
          expiresAtMs: issuedAtMs + issued.expiresInSeconds * 1000,
        },
        issued.expiresInSeconds,
      );
      return issued.accessToken;
    })();

    this.inFlightTokenRequests.set(inFlightKey, work);
    try {
      return await work;
    } finally {
      this.inFlightTokenRequests.delete(inFlightKey);
    }
  }

  private async requestWithAuth(
    cfg: ReturnType<PathaoAdapter['resolveConfig']>,
    path: string,
    init: RequestInit,
    httpFetch: CourierHttpFetch,
    providerName = 'Pathao',
  ): Promise<Record<string, unknown>> {
    const token = await this.issueToken(cfg, httpFetch, false);
    const buildInit = (bearer: string): RequestInit => ({
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.headers as Record<string, string> | undefined),
        authorization: `Bearer ${bearer}`,
      },
    });
    try {
      return await requestCourierJson(`${cfg.baseUrl}${path}`, buildInit(token), httpFetch, providerName);
    } catch (error) {
      if (error instanceof CourierAuthError) {
        const refreshedToken = await this.issueToken(cfg, httpFetch, true);
        return requestCourierJson(
          `${cfg.baseUrl}${path}`,
          buildInit(refreshedToken),
          httpFetch,
          providerName,
        );
      }
      throw error;
    }
  }

  private async resolveStoreId(
    cfg: ReturnType<PathaoAdapter['resolveConfig']>,
    explicitStoreId: string | null | undefined,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch,
  ): Promise<number> {
    const direct = Number(explicitStoreId || cfg.storeId || 0);
    if (Number.isFinite(direct) && direct > 0) {
      return direct;
    }
    const cacheKey = this.getTokenCacheKey(cfg);
    const cachedStoreId = this.memoryDefaultStoreIds.get(cacheKey);
    if (cachedStoreId && cachedStoreId > 0) {
      return cachedStoreId;
    }
    try {
      const stores = await this.listStores(credentials, httpFetch);
      const preferred =
        stores.find((s) => s.isDefaultStore && s.isActive) ??
        stores.find((s) => s.isActive) ??
        stores[0];
      if (preferred && preferred.storeId > 0) {
        this.memoryDefaultStoreIds.set(cacheKey, preferred.storeId);
        return preferred.storeId;
      }
    } catch {
      // Non-fatal fallback if stores lookup fails or is stubbed in isolated tests
    }
    return 0;
  }

  isConfigured(credentials: CourierCredentialsMap | null): boolean {
    const env = this.envService?.env;
    const clientId = credentials?.clientId?.trim() || env?.PATHAO_CLIENT_ID?.trim() || '';
    const clientSecret = credentials?.clientSecret?.trim() || env?.PATHAO_CLIENT_SECRET?.trim() || '';
    const username = credentials?.username?.trim() || env?.PATHAO_USERNAME?.trim() || '';
    const password = credentials?.password?.trim() || env?.PATHAO_PASSWORD?.trim() || '';
    return Boolean(clientId && clientSecret && username && password);
  }

  async validateCredentials(
    credentials: CourierCredentialsMap,
  ): Promise<{ valid: boolean; reason?: string }> {
    if (
      !credentials?.clientId?.trim() ||
      !credentials?.clientSecret?.trim() ||
      !credentials?.username?.trim() ||
      !credentials?.password?.trim()
    ) {
      return {
        valid: false,
        reason: 'clientId, clientSecret, username, and password are required for Pathao.',
      };
    }
    return { valid: true };
  }

  async createShipment(
    input: CourierCreateShipmentInput,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierCreateShipmentResult> {
    const cfg = this.resolveConfig(credentials);
    const storeIdNum = await this.resolveStoreId(cfg, input.pickupStoreExternalId, credentials, httpFetch);

    const res = await this.requestWithAuth(
      cfg,
      '/aladdin/api/v1/orders',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(storeIdNum > 0 ? { store_id: storeIdNum } : {}),
          merchant_order_id: input.orderNumber,
          recipient_name: input.recipientName,
          recipient_phone: input.recipientPhone,
          recipient_address: `${input.recipientAddress}, ${input.recipientArea}, ${input.recipientDistrict}`,
          delivery_type: 48,
          item_type: 2,
          item_quantity: 1,
          item_weight: clampPathaoWeightKg(input.parcelWeightGrams),
          amount_to_collect: Math.round(input.codAmountMinor / 100),
          special_instruction: input.notes ?? '',
        }),
      },
      httpFetch,
      'Pathao',
    );

    const data =
      res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : res;
    const consignmentId = pickString(data, 'consignment_id', 'id');
    const rawStatus = pickString(data, 'order_status') ?? 'Pickup_Requested';
    if (!consignmentId) {
      throw new CourierAmbiguousError(
        'Pathao create order returned no consignment_id; reconciliation required.',
        'MISSING_CONSIGNMENT_ID',
      );
    }

    const feeBdt = pickNumber(data, 'delivery_fee');
    return {
      externalShipmentId: consignmentId,
      trackingNumber: consignmentId,
      rawStatus,
      status: normalizeCourierStatus('PATHAO', rawStatus),
      deliveryFeeMinor: feeBdt !== null ? Math.round(feeBdt * 100) : null,
      rawPayload: res,
    };
  }

  async createBulkShipments(
    inputs: CourierCreateShipmentInput[],
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<Record<string, unknown>> {
    const cfg = this.resolveConfig(credentials);
    const orders = await Promise.all(
      inputs.map(async (input) => {
        const storeIdNum = await this.resolveStoreId(
          cfg,
          input.pickupStoreExternalId,
          credentials,
          httpFetch,
        );
        return {
          ...(storeIdNum > 0 ? { store_id: storeIdNum } : {}),
          merchant_order_id: input.orderNumber,
          recipient_name: input.recipientName,
          recipient_phone: input.recipientPhone,
          recipient_address: `${input.recipientAddress}, ${input.recipientArea}, ${input.recipientDistrict}`,
          delivery_type: 48,
          item_type: 2,
          item_quantity: 1,
          item_weight: clampPathaoWeightKg(input.parcelWeightGrams),
          amount_to_collect: Math.round(input.codAmountMinor / 100),
          special_instruction: input.notes ?? '',
        };
      }),
    );

    return this.requestWithAuth(
      cfg,
      '/aladdin/api/v1/orders/bulk',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orders }),
      },
      httpFetch,
      'Pathao Bulk',
    );
  }

  async listStores(
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<PathaoStoreDto[]> {
    const cfg = this.resolveConfig(credentials);
    const res = await this.requestWithAuth(
      cfg,
      '/aladdin/api/v1/stores',
      { method: 'GET' },
      httpFetch,
      'Pathao Stores',
    );
    return extractArrayData(res)
      .map((s) => ({
        storeId: pickNumber(s, 'store_id', 'id') ?? 0,
        storeName: pickString(s, 'store_name', 'name') ?? 'Store',
        storeAddress: pickString(s, 'store_address', 'address') ?? '',
        isActive: Number(s.is_active ?? 1) === 1,
        isDefaultStore: Number(s.is_default_store ?? 0) === 1,
        cityId: pickNumber(s, 'city_id'),
        zoneId: pickNumber(s, 'zone_id'),
        hubId: pickNumber(s, 'hub_id'),
      }))
      .filter((s) => s.storeId > 0);
  }

  async createStore(
    input: PathaoCreateStoreInput,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<Record<string, unknown>> {
    const cfg = this.resolveConfig(credentials);
    return this.requestWithAuth(
      cfg,
      '/aladdin/api/v1/stores',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: input.name,
          contact_name: input.contactName,
          contact_number: input.contactNumber,
          ...(input.secondaryContact ? { secondary_contact: input.secondaryContact } : {}),
          ...(input.otpNumber ? { otp_number: input.otpNumber } : {}),
          address: input.address,
          city_id: input.cityId,
          zone_id: input.zoneId,
          area_id: input.areaId,
        }),
      },
      httpFetch,
      'Pathao Create Store',
    );
  }

  async findByInvoice(
    invoiceRef: string,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierFindByInvoiceResult> {
    const cfg = this.resolveConfig(credentials);
    try {
      const res = await this.requestWithAuth(
        cfg,
        `/aladdin/api/v1/orders/${encodeURIComponent(invoiceRef)}/info`,
        { method: 'GET' },
        httpFetch,
        'Pathao',
      );
      const data =
        res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : res;
      const cid = pickString(data, 'consignment_id', 'order_consignment_id');
      const rawStatus = pickString(data, 'order_status', 'order_status_slug');
      if (!cid && !rawStatus) {
        return {
          found: false,
          externalShipmentId: null,
          trackingNumber: null,
          rawStatus: null,
          status: 'UNKNOWN',
          rawPayload: res,
        };
      }
      return {
        found: true,
        externalShipmentId: cid,
        trackingNumber: cid,
        rawStatus: rawStatus ?? 'Pickup_Requested',
        status: normalizeCourierStatus('PATHAO', rawStatus ?? 'Pickup_Requested'),
        rawPayload: res,
      };
    } catch {
      return {
        found: false,
        externalShipmentId: null,
        trackingNumber: null,
        rawStatus: null,
        status: 'UNKNOWN',
        rawPayload: {},
      };
    }
  }

  async fetchTracking(
    externalOrTrackingId: string,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierTrackingResult> {
    const cfg = this.resolveConfig(credentials);
    const res = await this.requestWithAuth(
      cfg,
      `/aladdin/api/v1/orders/${encodeURIComponent(externalOrTrackingId)}/info`,
      { method: 'GET' },
      httpFetch,
      'Pathao',
    );
    const data =
      res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : res;
    const rawStatus = pickString(data, 'order_status', 'order_status_slug') ?? 'In_Transit';
    return {
      rawStatus,
      normalizedStatus: normalizeCourierStatus('PATHAO', rawStatus),
      description: pickString(data, 'reason', 'message'),
      occurredAt: new Date(),
      rawPayload: res,
    };
  }

  async cancelShipment(
    externalOrTrackingId: string,
    reason: string,
  ): Promise<CourierCancelResult> {
    return {
      cancelled: false,
      manualCheckRequired: true,
      message: `Pathao cancellation requires merchant panel / rider coordination for ${externalOrTrackingId}: ${reason}`,
    };
  }

  async listAreas(
    search: string | undefined,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<CourierAreaDto[]> {
    const defaults: CourierAreaDto[] = [
      { code: 'PTH-DHK-1', name: 'Dhaka North (Banani / Gulshan)', district: 'Dhaka', zoneId: 1, areaId: 10 },
      { code: 'PTH-DHK-2', name: 'Dhaka Mirpur', district: 'Dhaka', zoneId: 2, areaId: 20 },
      { code: 'PTH-CTG-1', name: 'Chattogram City', district: 'Chattogram', zoneId: 3, areaId: 30 },
    ];
    if (this.isConfigured(credentials)) {
      try {
        const cfg = this.resolveConfig(credentials);
        const res = await this.requestWithAuth(
          cfg,
          '/aladdin/api/v1/city-list',
          { method: 'GET' },
          httpFetch,
          'Pathao Areas',
        );
        const rawData = extractArrayData(res);
        if (rawData.length > 0) {
          const mapped = rawData.map((c) => ({
            code: `PTH-${String(c.city_id ?? c.id ?? '0')}`,
            name: String(c.city_name ?? 'Area'),
            district: String(c.city_name ?? 'Bangladesh'),
            zoneId: c.city_id ? String(c.city_id) : null,
          }));
          const q = search?.trim().toLowerCase();
          return q ? mapped.filter((a) => a.name.toLowerCase().includes(q)) : mapped;
        }
      } catch {
        // Fall back to curated Dhaka/BD zones when live Pathao API unreachable
      }
    }
    const q = search?.trim().toLowerCase();
    return q
      ? defaults.filter((a) => a.name.toLowerCase().includes(q) || a.district.toLowerCase().includes(q))
      : defaults;
  }

  async listZones(
    cityId: number,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<PathaoZoneDto[]> {
    const cfg = this.resolveConfig(credentials);
    const res = await this.requestWithAuth(
      cfg,
      `/aladdin/api/v1/cities/${encodeURIComponent(String(cityId))}/zone-list`,
      { method: 'GET' },
      httpFetch,
      'Pathao Zones',
    );
    return extractArrayData(res)
      .map((z) => ({
        zoneId: pickNumber(z, 'zone_id', 'id') ?? 0,
        zoneName: pickString(z, 'zone_name', 'name') ?? 'Zone',
      }))
      .filter((z) => z.zoneId > 0);
  }

  async listAreasInZone(
    zoneId: number,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<PathaoAreaDetailDto[]> {
    const cfg = this.resolveConfig(credentials);
    const res = await this.requestWithAuth(
      cfg,
      `/aladdin/api/v1/zones/${encodeURIComponent(String(zoneId))}/area-list`,
      { method: 'GET' },
      httpFetch,
      'Pathao Zone Areas',
    );
    return extractArrayData(res)
      .map((a) => ({
        areaId: pickNumber(a, 'area_id', 'id') ?? 0,
        areaName: pickString(a, 'area_name', 'name') ?? 'Area',
        homeDeliveryAvailable: Boolean(a.home_delivery_available ?? true),
        pickupAvailable: Boolean(a.pickup_available ?? true),
      }))
      .filter((a) => a.areaId > 0);
  }

  async calculatePricePlan(
    input: PathaoPricePlanInput,
    credentials: CourierCredentialsMap | null,
    httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  ): Promise<PathaoPricePlanResult> {
    const cfg = this.resolveConfig(credentials);
    const storeId = await this.resolveStoreId(
      cfg,
      input.storeId ? String(input.storeId) : null,
      credentials,
      httpFetch,
    );
    const res = await this.requestWithAuth(
      cfg,
      '/aladdin/api/v1/merchant/price-plan',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(storeId > 0 ? { store_id: storeId } : {}),
          item_type: input.itemType ?? 2,
          delivery_type: input.deliveryType ?? 48,
          item_weight: clampPathaoWeightKg(Math.round((input.itemWeightKg || 0.5) * 1000)),
          recipient_city: input.recipientCity,
          recipient_zone: input.recipientZone,
        }),
      },
      httpFetch,
      'Pathao Price Plan',
    );
    const data =
      res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : res;
    return {
      price: pickNumber(data, 'price') ?? 0,
      discount: pickNumber(data, 'discount') ?? 0,
      promoDiscount: pickNumber(data, 'promo_discount') ?? 0,
      planId: pickNumber(data, 'plan_id'),
      codEnabled: Boolean(data.cod_enabled ?? 1),
      codPercentage: pickNumber(data, 'cod_percentage') ?? 0,
      additionalCharge: pickNumber(data, 'additional_charge') ?? 0,
      finalPrice: pickNumber(data, 'final_price') ?? pickNumber(data, 'price') ?? 0,
      rawPayload: res,
    };
  }

  verifyWebhookAndNormalize(input: {
    rawBody: Buffer;
    headers: Record<string, string | undefined>;
    body: Record<string, unknown>;
    credentials: CourierCredentialsMap | null;
  }): CourierWebhookNormalizedEvent {
    const suppliedSig = input.headers['x-pathao-signature']?.trim() ?? '';
    const secret =
      input.credentials?.webhookSecret?.trim() ||
      input.credentials?.clientSecret?.trim() ||
      this.envService?.env.PATHAO_CLIENT_SECRET?.trim() ||
      '';
    const expectedHmac = secret
      ? createHmac('sha256', secret).update(input.rawBody).digest('hex')
      : '';
    const signatureValid =
      secret.length > 0 &&
      (safeEqualString(secret, suppliedSig) || safeEqualString(expectedHmac, suppliedSig));

    const rawStatus = pickString(input.body, 'event', 'order_status', 'status') ?? 'In_Transit';
    const consignmentId = pickString(input.body, 'consignment_id');
    const orderNumber = pickString(input.body, 'merchant_order_id');
    const updatedAt = pickString(input.body, 'updated_at', 'timestamp');
    const occurredAt = updatedAt && !Number.isNaN(Date.parse(updatedAt)) ? new Date(updatedAt) : new Date();

    return {
      externalEventId:
        pickString(input.body, 'event_id') ??
        `pth:${consignmentId ?? orderNumber ?? 'unknown'}:${rawStatus}:${occurredAt.getTime()}`,
      externalShipmentId: consignmentId,
      trackingNumber: consignmentId,
      orderNumber,
      rawStatus,
      normalizedStatus: normalizeCourierStatus('PATHAO', rawStatus),
      description: pickString(input.body, 'reason', 'message'),
      occurredAt,
      signatureValid,
    };
  }
}
