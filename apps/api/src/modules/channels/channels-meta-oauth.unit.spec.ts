import type { ChannelConnectionDto } from '@operix/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../core/audit/audit.module.js';
import type { ApiEnvService } from '../../core/config/core-config.module.js';
import type { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import type { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { RedisService } from '../../core/redis/redis.module.js';
import { MetaOAuthClient } from '../../integrations/messaging/meta-oauth.client.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { ChannelsService } from './channels.service.js';
import { OAuthEphemeralStore } from './oauth-ephemeral.store.js';

const TENANT_ID = 'tenant-a';
const owner = { userId: 'user-owner' } as AuthenticatedPrincipal;
const stranger = { userId: 'user-stranger' } as AuthenticatedPrincipal;

const PAGES = [
  { id: 'page-1', name: 'Shop One', access_token: 'page-token-1' },
  {
    id: 'page-2',
    name: 'Shop Two',
    access_token: 'page-token-2',
    instagram_business_account: { id: 'ig-2', username: 'shop_two' },
  },
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function stubGraph(pages: unknown[] = PAGES) {
  const calls: Array<{ url: URL; method: string; authorization: string | null }> = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'),
    });
    if (url.pathname.endsWith('/oauth/access_token')) {
      const isExchange = url.searchParams.get('grant_type') === 'fb_exchange_token';
      return json({ access_token: isExchange ? 'long-user-token' : 'short-user-token' });
    }
    if (url.pathname.endsWith('/me/accounts')) return json({ data: pages });
    if (url.pathname.endsWith('/subscribed_apps')) return json({ success: true });
    if (url.pathname.endsWith('/me')) return json({ id: 'page-1' });
    return json({ error: { code: 100 } }, 400);
  });
  return calls;
}

function createService() {
  const env = {
    env: {
      META_APP_ID: 'app-id',
      META_APP_SECRET: 'app-secret',
      META_GRAPH_API_VERSION: 'v26.0',
      API_PUBLIC_URL: 'https://api.example.test',
      APP_URL: 'https://app.example.test',
      PORTAL_URL: 'https://app.example.test',
      CORS_ORIGINS: ['https://app.example.test'],
    },
  } as unknown as ApiEnvService;
  const persisted = { tenantId: TENANT_ID } as unknown as ChannelConnectionDto;
  const withTenant = vi.fn(async () => ({
    id: 'conn-1',
    tenantId: TENANT_ID,
    channel: 'MESSENGER',
    metadata: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const tenantDb = {
    withTenant,
    withSystemBypass: vi.fn(async () => undefined),
  } as unknown as TenantDbService;
  const aes = {
    encrypt: (value: string) => `enc(${value})`,
    decrypt: (value: string) => value.slice(4, -1),
  } as unknown as AesGcmService;
  const redis = { ensureConnected: async () => false } as unknown as RedisService;

  const service = new ChannelsService(
    tenantDb,
    aes,
    new OAuthEphemeralStore(redis),
    new MetaOAuthClient(env),
    { record: vi.fn() } as unknown as AuditService,
    env,
  );
  return { service, withTenant, persisted };
}

async function startFlow(service: ChannelsService, provider: 'META_MESSENGER' | 'META_INSTAGRAM') {
  const started = await service.connectChannel({
    principal: owner,
    tenantId: TENANT_ID,
    provider,
    dto: {},
    ipAddress: null,
  });
  return { state: started.state!, authUrl: new URL(started.authUrl!) };
}

describe('Meta channel OAuth connection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requests only valid login scopes', async () => {
    const { service } = createService();
    const { authUrl } = await startFlow(service, 'META_INSTAGRAM');
    const scopes = authUrl.searchParams.get('scope')!.split(',');

    expect(scopes).toContain('pages_show_list');
    expect(scopes).toContain('pages_manage_metadata');
    expect(scopes).not.toContain('HUMAN_AGENT');
  });

  it('rejects a redirectUri on a foreign origin', async () => {
    const { service } = createService();
    await expect(
      service.connectChannel({
        principal: owner,
        tenantId: TENANT_ID,
        provider: 'META_MESSENGER',
        dto: { redirectUri: 'https://evil.example.test/steal' },
        ipAddress: null,
      }),
    ).rejects.toThrow('redirectUri origin is not allowed');
  });

  it('offers every Page without persisting or exposing tokens', async () => {
    const calls = stubGraph();
    const { service, withTenant } = createService();
    const { state } = await startFlow(service, 'META_MESSENGER');
    withTenant.mockClear();

    const result = await service.handleOAuthCallback({
      provider: 'META_MESSENGER',
      code: 'sandbox_code_forged',
      state,
      externalAccountId: 'forged-account',
      ipAddress: null,
    });

    expect(result.kind).toBe('SELECTION');
    if (result.kind !== 'SELECTION') return;
    expect(result.selection.accounts.map((a) => a.externalAccountId)).toEqual(['page-1', 'page-2']);
    expect(JSON.stringify(result)).not.toContain('page-token');
    expect(withTenant).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.searchParams.get('grant_type') === 'fb_exchange_token')).toBe(
      true,
    );
    expect(calls.find((c) => c.url.pathname.endsWith('/me/accounts'))?.authorization).toBe(
      'Bearer long-user-token',
    );
  });

  it('lists only Pages with a linked Instagram account for Instagram', async () => {
    stubGraph();
    const { service } = createService();
    const { state } = await startFlow(service, 'META_INSTAGRAM');
    const result = await service.handleOAuthCallback({
      provider: 'META_INSTAGRAM',
      code: 'real-code',
      state,
      ipAddress: null,
    });

    expect(result.kind === 'SELECTION' && result.selection.accounts).toEqual([
      { externalAccountId: 'ig-2', displayName: 'shop_two', pageId: 'page-2', pageName: 'Shop Two' },
    ]);
  });

  it('fails instead of inventing an account when no Page is returned', async () => {
    stubGraph([]);
    const { service } = createService();
    const { state } = await startFlow(service, 'META_MESSENGER');
    const result = await service.handleOAuthCallback({
      provider: 'META_MESSENGER',
      code: 'real-code',
      state,
      ipAddress: null,
    });

    expect(result).toMatchObject({ kind: 'FAILED', errorCode: 'no_account' });
  });

  it('reports a cancelled authorization', async () => {
    const { service } = createService();
    const { state } = await startFlow(service, 'META_MESSENGER');
    const result = await service.handleOAuthCallback({
      provider: 'META_MESSENGER',
      state,
      providerError: 'access_denied',
      ipAddress: null,
    });

    expect(result).toMatchObject({ kind: 'FAILED', errorCode: 'denied' });
  });

  it('binds the selected Page only for its owner, subscribes it, and is single-use', async () => {
    const calls = stubGraph();
    const { service } = createService();
    const { state } = await startFlow(service, 'META_MESSENGER');
    const result = await service.handleOAuthCallback({
      provider: 'META_MESSENGER',
      code: 'real-code',
      state,
      ipAddress: null,
    });
    if (result.kind !== 'SELECTION') throw new Error('expected selection');
    const { selectionId } = result.selection;
    const complete = (principal: AuthenticatedPrincipal, tenantId: string, accountId: string) =>
      service.completeOAuthSelection({
        principal,
        tenantId,
        selectionId,
        dto: { externalAccountId: accountId },
        ipAddress: null,
      });

    await expect(complete(stranger, TENANT_ID, 'page-2')).rejects.toThrow('not found or expired');
    await expect(complete(owner, 'tenant-b', 'page-2')).rejects.toThrow('not found or expired');
    await expect(complete(owner, TENANT_ID, 'page-9')).rejects.toThrow('not part of');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await complete(owner, TENANT_ID, 'page-2');
    const subscribe = calls.find((c) => c.method === 'POST')!;
    expect(subscribe.url.pathname).toBe('/v26.0/page-2/subscribed_apps');
    expect(subscribe.url.searchParams.get('subscribed_fields')).toContain('messages');
    expect(subscribe.authorization).toBe('Bearer page-token-2');

    await expect(complete(owner, TENANT_ID, 'page-2')).rejects.toThrow('not found or expired');
  });

  it('rejects a manual account ID that the supplied token does not control', async () => {
    stubGraph();
    const { service, withTenant } = createService();
    await expect(
      service.connectChannel({
        principal: owner,
        tenantId: TENANT_ID,
        provider: 'META_MESSENGER',
        dto: { externalAccountId: 'page-of-someone-else', accessToken: 'page-token-1' },
        ipAddress: null,
      }),
    ).rejects.toThrow('does not belong');
    expect(withTenant).not.toHaveBeenCalled();
  });
});
