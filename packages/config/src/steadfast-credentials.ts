const DEFAULT_STEADFAST_BASE_URL = 'https://portal.packzy.com/api/v1';

export interface SteadfastCredentials {
  source: 'ACCOUNT' | 'PLATFORM';
  baseUrl: string;
  apiKey: string;
  secretKey: string;
  webhookSecret: string;
}

export interface SteadfastPlatformEnv {
  STEADFAST_BASE_URL?: string;
  STEADFAST_API_KEY?: string;
  STEADFAST_SECRET_KEY?: string;
  STEADFAST_WEBHOOK_SECRET?: string;
}

/**
 * Resolves the credentials for a Steadfast courier account.
 *
 * An account that stores any key of its own must store the complete pair. Platform
 * keys apply only when it stores neither, and are then sent to the platform base URL
 * only, so an account-supplied URL can never receive them.
 */
export function resolveSteadfastCredentials(
  account: Record<string, string> | null,
  env?: SteadfastPlatformEnv,
): SteadfastCredentials | null {
  const accountApiKey = account?.apiKey?.trim() ?? '';
  const accountSecretKey = account?.secretKey?.trim() ?? '';
  const source = accountApiKey || accountSecretKey ? 'ACCOUNT' : 'PLATFORM';

  const apiKey = source === 'ACCOUNT' ? accountApiKey : (env?.STEADFAST_API_KEY?.trim() ?? '');
  const secretKey =
    source === 'ACCOUNT' ? accountSecretKey : (env?.STEADFAST_SECRET_KEY?.trim() ?? '');
  if (!apiKey || !secretKey) {
    return null;
  }

  const baseUrl = source === 'ACCOUNT' ? account?.baseUrl : env?.STEADFAST_BASE_URL;
  const webhookSecret =
    source === 'ACCOUNT' ? account?.webhookSecret : env?.STEADFAST_WEBHOOK_SECRET;

  return {
    source,
    baseUrl: (baseUrl?.trim() || DEFAULT_STEADFAST_BASE_URL).replace(/\/+$/, ''),
    apiKey,
    secretKey,
    webhookSecret: webhookSecret?.trim() || secretKey,
  };
}
