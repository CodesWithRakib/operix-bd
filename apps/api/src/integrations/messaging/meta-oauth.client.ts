import { Inject, Injectable } from '@nestjs/common';
import { META_PAGE_SUBSCRIBED_FIELDS } from '@operix/contracts';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';

const GRAPH_HOST = 'https://graph.facebook.com';
const REQUEST_TIMEOUT_MS = 12000;
const PAGE_LIST_LIMIT = 100;
const MAX_PAGE_LIST_REQUESTS = 10;

export interface MetaPage {
  id: string;
  name: string;
  accessToken: string;
  instagram: { id: string; username: string | null } | null;
}

interface GraphPage {
  id?: string;
  name?: string;
  access_token?: string;
  instagram_business_account?: { id: string; username?: string };
}

/**
 * Server-side Meta Graph calls used while connecting a channel.
 * Request URLs can carry secrets and tokens, so they are never logged or put into errors.
 */
@Injectable()
export class MetaOAuthClient {
  constructor(@Inject(ApiEnvService) private readonly envService: ApiEnvService) {}

  async exchangeCode(code: string, redirectUri: string): Promise<string> {
    return this.requestToken({ redirect_uri: redirectUri, code });
  }

  async exchangeLongLivedToken(shortLivedToken: string): Promise<string> {
    return this.requestToken({
      grant_type: 'fb_exchange_token',
      fb_exchange_token: shortLivedToken,
    });
  }

  async listPages(userToken: string): Promise<MetaPage[]> {
    const query = new URLSearchParams({
      fields: 'id,name,access_token,instagram_business_account{id,username}',
      limit: String(PAGE_LIST_LIMIT),
    });
    let url: string | null = this.graphUrl(`me/accounts?${query.toString()}`);
    const pages: MetaPage[] = [];

    for (let i = 0; url && i < MAX_PAGE_LIST_REQUESTS; i += 1) {
      const body: { data?: GraphPage[]; paging?: { next?: string } } = await this.request(
        'Page lookup',
        url,
        userToken,
      );
      for (const page of body.data ?? []) {
        if (!page.id || !page.access_token) continue;
        const ig = page.instagram_business_account;
        pages.push({
          id: page.id,
          name: page.name ?? page.id,
          accessToken: page.access_token,
          instagram: ig ? { id: ig.id, username: ig.username ?? null } : null,
        });
      }
      const next: string | undefined = body.paging?.next;
      // Only follow pagination links that stay on the Graph host, because the token is attached.
      url = next?.startsWith(`${GRAPH_HOST}/`) ? next : null;
    }

    return pages;
  }

  /** Resolves which Page (and linked Instagram account) a Page access token controls. */
  async resolvePageTokenAccount(
    pageToken: string,
  ): Promise<{ pageId: string; instagramAccountId: string | null }> {
    const body: { id?: string; instagram_business_account?: { id: string } } = await this.request(
      'Access token check',
      this.graphUrl('me?fields=id,instagram_business_account'),
      pageToken,
    );
    if (!body.id) {
      throw new DomainException('PROVIDER_POLICY_REJECTED', 'Meta access token check failed.');
    }
    return { pageId: body.id, instagramAccountId: body.instagram_business_account?.id ?? null };
  }

  /** Subscribes this Meta app to the Page so that message webhooks are delivered. */
  async subscribePage(pageId: string, pageToken: string): Promise<void> {
    const query = new URLSearchParams({
      subscribed_fields: META_PAGE_SUBSCRIBED_FIELDS.join(','),
    });
    const body: { success?: boolean } = await this.request(
      'Webhook subscription',
      this.graphUrl(`${encodeURIComponent(pageId)}/subscribed_apps?${query.toString()}`),
      pageToken,
      'POST',
    );
    if (body.success !== true) {
      throw new DomainException(
        'PROVIDER_POLICY_REJECTED',
        'Meta did not confirm the webhook subscription.',
      );
    }
  }

  private graphUrl(path: string): string {
    const version = this.envService.env.META_GRAPH_API_VERSION || 'v26.0';
    return `${GRAPH_HOST}/${version}/${path}`;
  }

  private async requestToken(params: Record<string, string>): Promise<string> {
    const { META_APP_ID, META_APP_SECRET } = this.envService.env;
    if (!META_APP_ID || !META_APP_SECRET) {
      throw new DomainException('CHANNEL_NOT_CONNECTED', 'Meta App credentials are not configured.');
    }
    const query = new URLSearchParams({
      client_id: META_APP_ID,
      client_secret: META_APP_SECRET,
      ...params,
    });
    const body: { access_token?: string } = await this.request(
      'OAuth token exchange',
      this.graphUrl(`oauth/access_token?${query.toString()}`),
    );
    if (!body.access_token) {
      throw new DomainException(
        'PROVIDER_POLICY_REJECTED',
        'Meta OAuth response did not include an access_token.',
      );
    }
    return body.access_token;
  }

  private async request<T>(
    operation: string,
    url: string,
    accessToken?: string,
    method: 'GET' | 'POST' = 'GET',
  ): Promise<T> {
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(url, {
        method,
        headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      body = await response.json();
    } catch {
      throw new DomainException(
        'PROVIDER_POLICY_REJECTED',
        `Meta ${operation} failed: no valid response from Graph API.`,
      );
    }
    if (!response.ok || !body || typeof body !== 'object') {
      const code = (body as { error?: { code?: number } } | null)?.error?.code;
      throw new DomainException(
        'PROVIDER_POLICY_REJECTED',
        `Meta ${operation} failed (HTTP ${response.status}${code ? `, code ${code}` : ''}).`,
      );
    }
    return body as T;
  }
}
