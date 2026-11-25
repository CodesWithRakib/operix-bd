export type WidgetLocale = 'bn' | 'en';

export interface PublicWidgetConfig {
  widgetKey: string;
  isEnabled: boolean;
  brandColor: string;
  welcomeMessageBn: string;
  welcomeMessageEn: string;
}

export interface StoredVisitorSession {
  visitorJwt: string;
  visitorTokenId: string;
  conversationId: string | null;
}

export interface WidgetMessageItem {
  id: string;
  conversationId: string;
  direction: 'INBOUND' | 'OUTBOUND';
  senderType: 'CUSTOMER' | 'AGENT' | 'BOT' | 'SYSTEM';
  body: string | null;
  deliveryStatus: string;
  tempId?: string | null;
  createdAt: string;
  pendingLocal?: boolean;
}
