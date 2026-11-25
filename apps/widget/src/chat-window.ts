import {
  loadConsentedSession,
  mergeIncomingWidgetMessage,
  saveConsentedSession,
  type WidgetTransport,
} from './transport';
import type {
  PublicWidgetConfig,
  StoredVisitorSession,
  WidgetLocale,
  WidgetMessageItem,
} from './types';

const COPY = {
  en: {
    launcherOpen: 'Live Chat',
    launcherClose: 'Close Chat',
    headerTitle: 'Customer Support',
    headerSub: 'Operix Live Desk',
    langSwitch: 'বাংলা',
    consentPrompt: 'I consent to share this chat session and optional contact info for order support.',
    nameLabel: 'Your Name (optional)',
    namePlaceholder: 'Nadia Karim',
    phoneLabel: 'Phone (+880, optional)',
    phonePlaceholder: '017XXXXXXXX',
    startBtn: 'Start Chat',
    startingBtn: 'Starting...',
    inputPlaceholder: 'Write a message...',
    sendBtn: 'Send',
    sendingStatus: 'Sending...',
    sentStatus: 'Sent',
    agentTag: 'Support Team',
  },
  bn: {
    launcherOpen: 'লাইভ চ্যাট',
    launcherClose: 'বন্ধ করুন',
    headerTitle: 'কাস্টমার সাপোর্ট',
    headerSub: 'অপেরিক্স লাইভ ডেস্ক',
    langSwitch: 'EN',
    consentPrompt: 'অর্ডার সহায়তার জন্য এই চ্যাট সেশন এবং প্রদত্ত তথ্য ব্যবহারে আমি সম্মতি দিচ্ছি।',
    nameLabel: 'আপনার নাম (ঐচ্ছিক)',
    namePlaceholder: 'নাদিয়া করিম',
    phoneLabel: 'মোবাইল নম্বর (ঐচ্ছিক)',
    phonePlaceholder: '017XXXXXXXX',
    startBtn: 'চ্যাট শুরু করুন',
    startingBtn: 'শুরু হচ্ছে...',
    inputPlaceholder: 'আপনার বার্তা লিখুন...',
    sendBtn: 'পাঠান',
    sendingStatus: 'পাঠানো হচ্ছে...',
    sentStatus: 'পাঠানো হয়েছে',
    agentTag: 'সাপোর্ট টিম',
  },
} as const;

export function mountChatWindow(
  container: HTMLElement,
  config: PublicWidgetConfig,
  transport: WidgetTransport,
  initialLocale: WidgetLocale,
): { destroy: () => void } {
  let isOpen = false;
  let locale: WidgetLocale = initialLocale;
  let session: StoredVisitorSession | null = loadConsentedSession(config.widgetKey);
  let messages: WidgetMessageItem[] = [];
  let errorText: string | null = null;
  let submittingSession = false;
  let sendingMsg = false;
  let pollTimer: number | null = null;
  let escapeBound = false;

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const syncHistory = async () => {
    if (!session || !session.conversationId) return;
    try {
      const serverMsgs = await transport.fetchMessages(session.visitorJwt);
      let next = [...messages];
      for (const item of serverMsgs) {
        next = mergeIncomingWidgetMessage(next, item);
      }
      if (next.length !== messages.length || JSON.stringify(next) !== JSON.stringify(messages)) {
        messages = next;
        renderMessages();
      }
    } catch {
      // Transient fetch failure ignored during background sync
    }
  };

  const bindSessionRealtime = () => {
    if (!session) return;
    transport.connectRealtime(session, (incoming) => {
      messages = mergeIncomingWidgetMessage(messages, incoming);
      renderMessages();
    });
    stopPolling();
    pollTimer = window.setInterval(() => {
      if (isOpen && session?.conversationId) {
        void syncHistory();
      }
    }, 3500);
  };

  if (session) {
    bindSessionRealtime();
    void syncHistory();
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && isOpen) {
      isOpen = false;
      render();
    }
  };

  if (!escapeBound) {
    document.addEventListener('keydown', onKeyDown);
    escapeBound = true;
  }

  function renderMessages(): void {
    const listEl = container.querySelector('[data-opx-messages]');
    if (!listEl) return;
    const t = COPY[locale];
    listEl.innerHTML = '';

    for (const msg of messages) {
      const isVisitor = msg.direction === 'INBOUND';
      const row = document.createElement('div');
      row.className = `opx-msg-row ${isVisitor ? 'visitor' : 'agent'}`;

      const bubble = document.createElement('div');
      bubble.className = 'opx-bubble';
      bubble.textContent = msg.body ?? '';

      const meta = document.createElement('span');
      meta.className = 'opx-meta';
      if (isVisitor) {
        meta.textContent = msg.pendingLocal ? t.sendingStatus : t.sentStatus;
      } else {
        meta.textContent = t.agentTag;
      }

      row.appendChild(bubble);
      row.appendChild(meta);
      listEl.appendChild(row);
    }

    const bodyEl = container.querySelector('.opx-body');
    if (bodyEl) {
      bodyEl.scrollTop = bodyEl.scrollHeight;
    }
  }

  function render(): void {
    const t = COPY[locale];
    container.innerHTML = '';

    if (isOpen) {
      const panel = document.createElement('section');
      panel.className = 'opx-panel';
      panel.setAttribute('aria-label', t.headerTitle);

      // Header
      const header = document.createElement('header');
      header.className = 'opx-header';
      const headerLeft = document.createElement('div');
      const titleEl = document.createElement('p');
      titleEl.className = 'opx-title';
      titleEl.textContent = t.headerTitle;
      const subEl = document.createElement('p');
      subEl.className = 'opx-subtitle';
      subEl.textContent = t.headerSub;
      headerLeft.appendChild(titleEl);
      headerLeft.appendChild(subEl);

      const headerActions = document.createElement('div');
      headerActions.className = 'opx-header-actions';

      const langBtn = document.createElement('button');
      langBtn.type = 'button';
      langBtn.className = 'opx-icon-btn';
      langBtn.textContent = t.langSwitch;
      langBtn.addEventListener('click', () => {
        locale = locale === 'bn' ? 'en' : 'bn';
        render();
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'opx-icon-btn';
      closeBtn.setAttribute('aria-label', t.launcherClose);
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', () => {
        isOpen = false;
        render();
      });

      headerActions.appendChild(langBtn);
      headerActions.appendChild(closeBtn);
      header.appendChild(headerLeft);
      header.appendChild(headerActions);
      panel.appendChild(header);

      // Body
      const body = document.createElement('div');
      body.className = 'opx-body';

      const welcome = document.createElement('div');
      welcome.className = 'opx-welcome';
      welcome.textContent = locale === 'bn' ? config.welcomeMessageBn : config.welcomeMessageEn;
      body.appendChild(welcome);

      if (errorText) {
        const errBox = document.createElement('div');
        errBox.className = 'opx-error';
        errBox.setAttribute('role', 'alert');
        errBox.textContent = errorText;
        body.appendChild(errBox);
      }

      if (!session) {
        const form = document.createElement('form');
        form.className = 'opx-consent-card';

        const nameWrap = document.createElement('div');
        const nameLbl = document.createElement('label');
        nameLbl.className = 'opx-label';
        nameLbl.textContent = t.nameLabel;
        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'opx-input';
        nameInput.placeholder = t.namePlaceholder;
        nameWrap.appendChild(nameLbl);
        nameWrap.appendChild(nameInput);

        const phoneWrap = document.createElement('div');
        const phoneLbl = document.createElement('label');
        phoneLbl.className = 'opx-label';
        phoneLbl.textContent = t.phoneLabel;
        const phoneInput = document.createElement('input');
        phoneInput.type = 'tel';
        phoneInput.className = 'opx-input';
        phoneInput.placeholder = t.phonePlaceholder;
        phoneWrap.appendChild(phoneLbl);
        phoneWrap.appendChild(phoneInput);

        const consentLbl = document.createElement('label');
        consentLbl.className = 'opx-checkbox-row';
        const consentChk = document.createElement('input');
        consentChk.type = 'checkbox';
        consentChk.checked = true;
        consentChk.required = true;
        const consentSpan = document.createElement('span');
        consentSpan.textContent = t.consentPrompt;
        consentLbl.appendChild(consentChk);
        consentLbl.appendChild(consentSpan);

        const startBtn = document.createElement('button');
        startBtn.type = 'submit';
        startBtn.className = 'opx-primary-btn';
        startBtn.disabled = submittingSession;
        startBtn.textContent = submittingSession ? t.startingBtn : t.startBtn;

        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (!consentChk.checked || submittingSession) return;
          errorText = null;
          submittingSession = true;
          startBtn.disabled = true;
          startBtn.textContent = t.startingBtn;
          try {
            session = await transport.startSession({
              displayName: nameInput.value.trim() || undefined,
              phone: phoneInput.value.trim() || undefined,
            });
            bindSessionRealtime();
            await syncHistory();
            render();
          } catch (err) {
            errorText = err instanceof Error ? err.message : 'Unable to start session.';
            render();
          } finally {
            submittingSession = false;
          }
        });

        form.appendChild(nameWrap);
        form.appendChild(phoneWrap);
        form.appendChild(consentLbl);
        form.appendChild(startBtn);
        body.appendChild(form);
        panel.appendChild(body);
      } else {
        const msgContainer = document.createElement('div');
        msgContainer.setAttribute('data-opx-messages', '1');
        msgContainer.style.display = 'flex';
        msgContainer.style.flexDirection = 'column';
        msgContainer.style.gap = '8px';
        body.appendChild(msgContainer);
        panel.appendChild(body);

        const footer = document.createElement('form');
        footer.className = 'opx-footer';

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'opx-composer-input';
        input.placeholder = t.inputPlaceholder;
        input.setAttribute('aria-label', t.inputPlaceholder);

        const sendBtn = document.createElement('button');
        sendBtn.type = 'submit';
        sendBtn.className = 'opx-send-btn';
        sendBtn.textContent = t.sendBtn;

        footer.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (!session || sendingMsg) return;
          const text = input.value.trim();
          if (!text) return;

          errorText = null;
          const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const optimistic: WidgetMessageItem = {
            id: tempId,
            tempId,
            conversationId: session.conversationId ?? 'pending',
            direction: 'INBOUND',
            senderType: 'CUSTOMER',
            body: text,
            deliveryStatus: 'QUEUED',
            createdAt: new Date().toISOString(),
            pendingLocal: true,
          };
          messages = mergeIncomingWidgetMessage(messages, optimistic);
          input.value = '';
          sendingMsg = true;
          sendBtn.disabled = true;
          renderMessages();

          try {
            const res = await transport.sendMessage(session.visitorJwt, tempId, text);
            if (res.refreshedVisitorJwt) {
              session = {
                ...session,
                visitorJwt: res.refreshedVisitorJwt,
                conversationId: res.conversationId,
              };
              saveConsentedSession(config.widgetKey, session);
              bindSessionRealtime();
            }
            messages = mergeIncomingWidgetMessage(messages, res.message);
            renderMessages();
          } catch (err) {
            errorText = err instanceof Error ? err.message : 'Message failed to send.';
            render();
          } finally {
            sendingMsg = false;
            sendBtn.disabled = false;
          }
        });

        footer.appendChild(input);
        footer.appendChild(sendBtn);
        panel.appendChild(footer);
      }

      container.appendChild(panel);
      renderMessages();
    }

    const launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.className = 'opx-launcher';
    launcher.setAttribute('aria-label', isOpen ? t.launcherClose : t.launcherOpen);
    launcher.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    launcher.textContent = isOpen ? `✕ ${t.launcherClose}` : `💬 ${t.launcherOpen}`;
    launcher.addEventListener('click', () => {
      isOpen = !isOpen;
      errorText = null;
      render();
      if (isOpen && session?.conversationId) {
        void syncHistory();
      }
    });
    container.appendChild(launcher);
  }

  render();

  return {
    destroy: () => {
      stopPolling();
      transport.disconnectRealtime();
      if (escapeBound) {
        document.removeEventListener('keydown', onKeyDown);
      }
    },
  };
}
