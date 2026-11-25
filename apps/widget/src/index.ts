import { mountChatWindow } from './chat-window';
import { mountShadowWidgetHost } from './shadow-host';
import { WidgetTransport } from './transport';
import type { WidgetLocale } from './types';

function resolveScriptConfig(): {
  widgetKey: string;
  apiBaseUrl: string;
  wsBaseUrl: string;
  locale: WidgetLocale;
} | null {
  const scriptEl =
    (document.currentScript as HTMLScriptElement | null) ??
    document.querySelector<HTMLScriptElement>('script[data-widget-key]');

  if (!scriptEl) {
    return null;
  }

  const widgetKey = scriptEl.getAttribute('data-widget-key')?.trim() ?? '';
  if (!widgetKey) {
    return null;
  }

  const apiUrlAttr = scriptEl.getAttribute('data-api-url')?.trim();
  const apiBaseUrl =
    apiUrlAttr ||
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
      ? 'http://localhost:4000/api/v1'
      : 'https://api.operixbd.com/api/v1');

  let wsBaseUrl = 'http://localhost:4000';
  try {
    const parsedApi = new URL(apiBaseUrl);
    wsBaseUrl = `${parsedApi.protocol}//${parsedApi.host}`;
  } catch {
    // Keep default wsBaseUrl
  }

  const langAttr = scriptEl.getAttribute('data-lang')?.trim().toLowerCase();
  const locale: WidgetLocale = langAttr === 'en' ? 'en' : 'bn';

  return { widgetKey, apiBaseUrl, wsBaseUrl, locale };
}

async function bootWidget(): Promise<void> {
  const cfg = resolveScriptConfig();
  if (!cfg) {
    return;
  }

  const transport = new WidgetTransport(cfg.apiBaseUrl, cfg.wsBaseUrl, cfg.widgetKey);
  try {
    const publicCfg = await transport.fetchConfig();
    if (!publicCfg.isEnabled) {
      return;
    }
    const host = mountShadowWidgetHost(publicCfg.brandColor);
    mountChatWindow(host.container, publicCfg, transport, cfg.locale);
  } catch {
    // Disallowed origin or disabled widget cleanly stays unmounted without errors on host page
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      void bootWidget();
    });
  } else {
    void bootWidget();
  }
}
