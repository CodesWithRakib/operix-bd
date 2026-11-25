import widgetStyles from './styles.css';

export interface ShadowWidgetHost {
  hostElement: HTMLDivElement;
  shadowRoot: ShadowRoot;
  container: HTMLDivElement;
  destroy: () => void;
}

export function mountShadowWidgetHost(brandColor: string): ShadowWidgetHost {
  const existing = document.getElementById('operix-chat-widget-root');
  if (existing) {
    existing.remove();
  }

  const hostElement = document.createElement('div');
  hostElement.id = 'operix-chat-widget-root';
  hostElement.style.setProperty('--opx-brand', brandColor || '#0F172A');

  const shadowRoot = hostElement.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `${widgetStyles}\n:host { --opx-brand: ${brandColor || '#0F172A'}; }`;

  const container = document.createElement('div');
  shadowRoot.appendChild(styleEl);
  shadowRoot.appendChild(container);
  document.body.appendChild(hostElement);

  return {
    hostElement,
    shadowRoot,
    container,
    destroy: () => {
      hostElement.remove();
    },
  };
}
