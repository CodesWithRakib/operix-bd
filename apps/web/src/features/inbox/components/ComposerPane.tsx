'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_UPLOAD_BYTES,
} from '@operix/config';
import {
  evaluateOutboundMessagingPolicy,
  MAX_ATTACHMENTS_PER_MESSAGE,
  type AttachmentInputDto,
  type ConversationDetailDto,
  type MessageType,
  type SavedReplyDto,
} from '@operix/contracts';
import { BookOpen, Lock, Paperclip, Send, Sparkles, X } from 'lucide-react';
import { Badge, Button, Checkbox, Input, Label, Textarea, cn } from '@operix/ui';
import { useAppSelector } from '../../../store/hooks';
import { AiSuggestBar } from '../../automation/components/AiSuggestBar';
import { KbQuickSearchDrawer } from '../../knowledge/components/KbQuickSearchDrawer';
import {
  useCreateInternalNoteMutation,
  useGetSavedRepliesQuery,
  usePresignAttachmentMutation,
  useSendMessageMutation,
} from '../api/inbox.api';
import { SavedRepliesModal } from './SavedRepliesModal';

interface ComposerPaneProps {
  conversation: ConversationDetailDto;
  canSendMessage: boolean;
  canCreateNote: boolean;
  canManageSavedReplies: boolean;
  isPlatformStaff: boolean;
}

export function ComposerPane({
  conversation,
  canSendMessage,
  canCreateNote,
  canManageSavedReplies,
  isPlatformStaff,
}: ComposerPaneProps) {
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  const [text, setText] = useState('');
  const [messageType, setMessageType] = useState<MessageType>('TEXT');
  const [templateName, setTemplateName] = useState('');
  const [useHumanAgentTag, setUseHumanAgentTag] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentInputDto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [savedRepliesOpen, setSavedRepliesOpen] = useState(false);
  const [kbOpen, setKbOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const channelsReconnectHref =
    isPlatformStaff && activeTenantId
      ? `/app/clients/${activeTenantId}/channels`
      : '/portal/settings/channels';

  const [sendMessage, sendState] = useSendMessageMutation();
  const [createNote, noteState] = useCreateInternalNoteMutation();
  const [presignAttachment] = usePresignAttachmentMutation();

  const slashQuery = mode === 'reply' && text.startsWith('/') ? text.slice(1).split(/\s/)[0] ?? '' : '';
  const showSlashAutocomplete = mode === 'reply' && text.startsWith('/') && !text.includes(' ');
  const savedRepliesQuery = useGetSavedRepliesQuery(
    { limit: 15, search: slashQuery },
    { skip: !showSlashAutocomplete },
  );
  const slashMatches: SavedReplyDto[] = showSlashAutocomplete
    ? savedRepliesQuery.data?.data ?? []
    : [];

  const allowNoteMode = canCreateNote && isPlatformStaff;

  const policyCheck = evaluateOutboundMessagingPolicy({
    channel: conversation.channel,
    connectionStatus: conversation.connectionStatus,
    messageType,
    lastCustomerMessageAt: conversation.lastCustomerMessageAt,
    useHumanAgentTag,
    hasTemplateName: Boolean(templateName.trim()),
  });

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (!file) return;

    setErrorMsg(null);
    if (attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      setErrorMsg(`Maximum ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`);
      return;
    }
    if (!(ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(file.type)) {
      setErrorMsg(`Unsupported type "${file.type}". Allowed: JPG, PNG, WebP, PDF, MP3, MP4.`);
      return;
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg('File size must be between 1 byte and 15 MB.');
      return;
    }

    setUploading(true);
    try {
      const presign = await presignAttachment({
        conversationId: conversation.id,
        body: {
          fileName: file.name,
          mimeType: file.type as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number],
          sizeBytes: file.size,
        },
      }).unwrap();

      const putRes = await fetch(presign.data.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });

      if (!putRes.ok) {
        throw new Error(`Upload failed (${putRes.status})`);
      }

      setAttachments((prev) => [
        ...prev,
        {
          objectKey: presign.data.objectKey,
          fileName: file.name,
          mimeType: file.type as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number],
          sizeBytes: file.size,
        },
      ]);
      if (messageType === 'TEXT' && file.type.startsWith('image/')) {
        setMessageType('IMAGE');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Attachment upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (mode === 'note') {
      if (!text.trim()) {
        setErrorMsg('Internal note text is required.');
        return;
      }
      try {
        await createNote({
          conversationId: conversation.id,
          body: { body: text.trim() },
        }).unwrap();
        setText('');
      } catch (err) {
        setErrorMsg(extractApiError(err, 'Failed to save internal note.'));
      }
      return;
    }

    if (!text.trim() && attachments.length === 0 && !templateName.trim()) {
      setErrorMsg('Enter a reply, attach media, or specify a WhatsApp template.');
      return;
    }

    try {
      await sendMessage({
        conversationId: conversation.id,
        idempotencyKey: crypto.randomUUID(),
        body: {
          type: messageType,
          text: text.trim() || undefined,
          attachments: attachments.length > 0 ? attachments : undefined,
          templateName: templateName.trim() || undefined,
          useHumanAgentTag,
        },
      }).unwrap();

      setText('');
      setAttachments([]);
      setTemplateName('');
      setMessageType('TEXT');
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Failed to queue outbound message.'));
    }
  };

  const busy = sendState.isLoading || noteState.isLoading || uploading;

  return (
    <div
      className={cn(
        'border-t border-border/60 p-3 transition-colors',
        mode === 'note' ? 'bg-amber-50/70' : 'bg-card',
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-border/60 bg-muted/50 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('reply');
              setErrorMsg(null);
            }}
            className={cn(
              'rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer',
              mode === 'reply'
                ? 'border border-border/60 bg-card text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            Customer Reply
          </button>
          {allowNoteMode ? (
            <button
              type="button"
              onClick={() => {
                setMode('note');
                setErrorMsg(null);
              }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer',
                mode === 'note'
                  ? 'border border-amber-300 bg-amber-100 text-amber-950'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Internal Note</span>
            </button>
          ) : null}
        </div>

        {mode === 'reply' ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {policyCheck.allowed ? (
              <Badge tone="success" className="text-[10px]">
                {policyCheck.mode === 'STANDARD_24H'
                  ? '24h Window Open'
                  : policyCheck.mode === 'HUMAN_AGENT_7D'
                    ? 'HUMAN_AGENT 7d Active'
                    : policyCheck.mode === 'WHATSAPP_TEMPLATE'
                      ? 'WA Template Ready'
                      : 'Web Chat Open'}
              </Badge>
            ) : (
              <Badge tone="warning" className="text-[10px]">
                {policyCheck.reasonCode}
              </Badge>
            )}
          </div>
        ) : null}
      </div>

      {mode === 'note' ? (
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-100/80 px-2.5 py-1.5 text-xs font-medium text-amber-950">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Internal Note Mode — Not visible to customer and never dispatched to channels.</span>
        </div>
      ) : !policyCheck.allowed ? (
        <div className="mb-2 space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p>{policyCheck.messageEn}</p>
            {policyCheck.reasonCode === 'CHANNEL_INACTIVE' ? (
              <Link
                href={channelsReconnectHref}
                className="font-semibold text-amber-950 underline underline-offset-2 hover:text-primary"
              >
                Reconnect channel
              </Link>
            ) : null}
          </div>
          {(conversation.channel === 'MESSENGER' || conversation.channel === 'INSTAGRAM') &&
          conversation.humanAgentEligibleUntil ? (
            <label className="flex items-center gap-2 text-[11px] font-medium cursor-pointer">
              <Checkbox
                checked={useHumanAgentTag}
                onCheckedChange={(checked) => setUseHumanAgentTag(Boolean(checked))}
              />
              <span>Enable Meta HUMAN_AGENT 7-day extended reply tag</span>
            </label>
          ) : null}
          {conversation.channel === 'WHATSAPP' ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Label htmlFor="wa-template" className="text-[11px]">
                WA Template:
              </Label>
              <Input
                id="wa-template"
                value={templateName}
                onChange={(e) => {
                  const val = e.target.value;
                  setTemplateName(val);
                  setMessageType(val.trim() ? 'TEMPLATE' : 'TEXT');
                }}
                placeholder="order_followup_bn"
                className="h-7 max-w-xs bg-white text-xs"
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {showSlashAutocomplete && slashMatches.length > 0 ? (
        <div className="mb-2 max-h-40 overflow-y-auto rounded-lg border border-border/60 bg-popover p-1 text-xs">
          {slashMatches.map((sr) => (
            <button
              key={sr.id}
              type="button"
              onClick={() => setText(sr.bodyEn)}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted cursor-pointer"
            >
              <span className="font-mono text-[11px] font-semibold text-primary">/{sr.shortcut}</span>
              <span className="truncate text-muted-foreground">{sr.title}</span>
            </button>
          ))}
        </div>
      ) : null}

      {attachments.length > 0 && mode === 'reply' ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {attachments.map((att) => (
            <span
              key={att.objectKey}
              className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px]"
            >
              <span className="max-w-44 truncate">{att.fileName}</span>
              <button
                type="button"
                aria-label={`Remove ${att.fileName}`}
                onClick={() =>
                  setAttachments((prev) => prev.filter((item) => item.objectKey !== att.objectKey))
                }
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-2">
        {mode === 'reply' && isPlatformStaff ? (
          <AiSuggestBar
            conversationId={conversation.id}
            tenantId={activeTenantId ?? conversation.tenantId}
            disabled={!canSendMessage}
            onInsertDraft={(draftText) => setText(draftText)}
          />
        ) : null}

        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            mode === 'note'
              ? 'Write internal team context (never sent to buyer)...'
              : 'Write reply (type / for saved replies)...'
          }
          rows={3}
          disabled={mode === 'reply' ? !canSendMessage : !allowNoteMode}
          className={cn(
            'min-h-20 resize-none text-xs',
            mode === 'note' ? 'border-amber-300 bg-white' : '',
          )}
        />

        {errorMsg ? <p className="text-xs text-rose-600">{errorMsg}</p> : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {mode === 'reply' ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ALLOWED_UPLOAD_MIME_TYPES.join(',')}
                  onChange={handleFileSelected}
                  className="hidden"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canSendMessage || uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{uploading ? 'Uploading...' : 'Attach'}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canSendMessage}
                  onClick={() => setSavedRepliesOpen(true)}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Saved Replies</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setKbOpen(true)}
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Knowledge Base</span>
                </Button>
              </>
            ) : null}
          </div>

          <Button
            type="submit"
            size="sm"
            disabled={
              busy ||
              (mode === 'reply' ? !canSendMessage || !policyCheck.allowed : !allowNoteMode)
            }
            variant={mode === 'note' ? 'secondary' : 'default'}
          >
            {mode === 'note' ? (
              <>
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{noteState.isLoading ? 'Saving...' : 'Save Note'}</span>
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{sendState.isLoading ? 'Queueing...' : 'Send Reply'}</span>
              </>
            )}
          </Button>
        </div>
      </form>

      <SavedRepliesModal
        open={savedRepliesOpen}
        onOpenChange={setSavedRepliesOpen}
        canManage={canManageSavedReplies}
        onInsertReply={(replyText) =>
          setText((prev) => (prev && !prev.startsWith('/') ? `${prev}\n${replyText}` : replyText))
        }
      />

      <KbQuickSearchDrawer
        open={kbOpen}
        onOpenChange={setKbOpen}
        tenantId={activeTenantId ?? conversation.tenantId}
        onInsertSnippet={(snippet) =>
          setText((prev) => (prev && !prev.startsWith('/') ? `${prev}\n${snippet}` : snippet))
        }
      />
    </div>
  );
}

function extractApiError(err: unknown, fallback: string): string {
  if (
    typeof err === 'object' &&
    err !== null &&
    'data' in err &&
    typeof (err as { data?: { error?: { message?: string } } }).data?.error?.message === 'string'
  ) {
    return (err as { data: { error: { message: string } } }).data.error.message;
  }
  return fallback;
}
