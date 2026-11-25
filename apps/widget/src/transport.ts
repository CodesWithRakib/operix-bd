import { io, type Socket } from 'socket.io-client';
import type { PublicWidgetConfig, StoredVisitorSession, WidgetMessageItem } from './types';

export function buildSessionStorageKey(widgetKey: string): string {
  return `operix_widget_session:${widgetKey}`;
}

export function loadConsentedSession(widgetKey: string): StoredVisitorSession | null {
  try {
    const raw = window.localStorage.getItem(buildSessionStorageKey(widgetKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredVisitorSession>;
    if (typeof parsed.visitorJwt === 'string' && typeof parsed.visitorTokenId === 'string') {
      return {
        visitorJwt: parsed.visitorJwt,
        visitorTokenId: parsed.visitorTokenId,
        conversationId: typeof parsed.conversationId === 'string' ? parsed.conversationId : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveConsentedSession(widgetKey: string, session: StoredVisitorSession): void {
  try {
    window.localStorage.setItem(buildSessionStorageKey(widgetKey), JSON.stringify(session));
  } catch {
    // Storage quota or private browsing restriction ignored cleanly
  }
}

export function mergeIncomingWidgetMessage(
  existing: WidgetMessageItem[],
  incoming: WidgetMessageItem,
): WidgetMessageItem[] {
  const idx = existing.findIndex(
    (m) =>
      m.id === incoming.id ||
      (incoming.tempId && (m.tempId === incoming.tempId || m.id === incoming.tempId)),
  );
  if (idx >= 0) {
    const updated = [...existing];
    updated[idx] = { ...incoming, pendingLocal: incoming.pendingLocal ?? false };
    return updated;
  }
  return [...existing, { ...incoming, pendingLocal: incoming.pendingLocal ?? false }];
}

export class WidgetTransport {
  private socket: Socket | null = null;

  constructor(
    private readonly apiBaseUrl: string,
    private readonly wsBaseUrl: string,
    private readonly widgetKey: string,
  ) {}

  private async requestJson<T>(
    path: string,
    options?: RequestInit,
  ): Promise<T> {
    const res = await fetch(`${this.apiBaseUrl.replace(/\/+$/, '')}${path}`, options);
    const json = (await res.json()) as {
      success?: boolean;
      data?: T;
      error?: { message?: string };
    };
    if (!res.ok || !json.success || json.data === undefined) {
      throw new Error(json.error?.message ?? `Request failed (${res.status})`);
    }
    return json.data;
  }

  async fetchConfig(): Promise<PublicWidgetConfig> {
    return this.requestJson<PublicWidgetConfig>(
      `/widget/config?widgetKey=${encodeURIComponent(this.widgetKey)}`,
    );
  }

  async startSession(input: {
    displayName?: string;
    phone?: string;
    visitorTokenId?: string;
  }): Promise<StoredVisitorSession> {
    const data = await this.requestJson<{
      visitorJwt: string;
      visitorTokenId: string;
      conversationId: string | null;
    }>('/widget/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        widgetKey: this.widgetKey,
        visitorTokenId: input.visitorTokenId,
        displayName: input.displayName || undefined,
        phone: input.phone || undefined,
        consentGiven: true,
      }),
    });

    const session: StoredVisitorSession = {
      visitorJwt: data.visitorJwt,
      visitorTokenId: data.visitorTokenId,
      conversationId: data.conversationId,
    };
    saveConsentedSession(this.widgetKey, session);
    return session;
  }

  async fetchMessages(visitorJwt: string): Promise<WidgetMessageItem[]> {
    return this.requestJson<WidgetMessageItem[]>('/widget/messages?limit=50', {
      headers: { authorization: `Bearer ${visitorJwt}` },
    });
  }

  async sendMessage(
    visitorJwt: string,
    tempId: string,
    text: string,
  ): Promise<{
    message: WidgetMessageItem;
    conversationId: string;
    refreshedVisitorJwt: string | null;
  }> {
    return this.requestJson('/widget/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${visitorJwt}`,
      },
      body: JSON.stringify({ tempId, text }),
    });
  }

  connectRealtime(
    session: StoredVisitorSession,
    onMessage: (msg: WidgetMessageItem) => void,
  ): void {
    this.disconnectRealtime();
    try {
      this.socket = io(`${this.wsBaseUrl.replace(/\/+$/, '')}/widget`, {
        auth: { visitorJwt: session.visitorJwt },
        transports: ['websocket', 'polling'],
      });

      this.socket.on('connect', () => {
        if (session.conversationId) {
          this.socket?.emit('widget.join_thread', { conversationId: session.conversationId });
        }
      });

      this.socket.on(
        'widget.message.received',
        (payload: { conversationId?: string; message?: WidgetMessageItem }) => {
          if (payload?.message) {
            onMessage(payload.message);
          }
        },
      );
    } catch {
      // Fallback polling remains active cleanly
    }
  }

  disconnectRealtime(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }
}
