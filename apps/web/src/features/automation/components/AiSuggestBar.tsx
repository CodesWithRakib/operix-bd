'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bot, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { AiSuggestionDto, AiTaskType } from '@operix/contracts';
import { Badge, Button, NativeSelect } from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useSuggestAiReplyMutation } from '../api/automation.api';

interface AiSuggestionPreviewCardProps {
  suggestion: AiSuggestionDto;
  onInsertDraft: (draftText: string) => void;
  onDismiss: () => void;
}

export function AiSuggestionPreviewCard({
  suggestion,
  onInsertDraft,
  onDismiss,
}: AiSuggestionPreviewCardProps) {
  return (
    <div className="space-y-2 rounded-xl border border-violet-200/80 bg-violet-50/50 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="info" className="bg-violet-100 text-violet-900">
            <Sparkles className="mr-1 h-3 w-3" aria-hidden="true" />
            AI-Generated — Review Before Sending
          </Badge>
          {suggestion.piiRedacted ? (
            <Badge tone="success">
              <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />
              PII Redacted ({suggestion.redactionCount})
            </Badge>
          ) : null}
          {suggestion.fallbackUsed ? <Badge tone="warning">Safe Fallback</Badge> : null}
        </div>
        <button
          type="button"
          aria-label="Dismiss AI draft"
          onClick={onDismiss}
          className="text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <p className="rounded-lg border border-violet-200/60 bg-white/90 px-2.5 py-2 text-xs text-foreground">
        {suggestion.text}
      </p>

      {suggestion.sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span>Sources:</span>
          {suggestion.sources.map((src) => (
            <Link
              key={src.articleId}
              href={`/app/knowledge/articles/${src.articleId}`}
              className="rounded border border-violet-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-violet-800 hover:underline"
            >
              {src.title}
            </Link>
          ))}
        </div>
      ) : null}

      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={() => onInsertDraft(suggestion.text)}>
          <span>Insert Into Editor (Review Before Sending)</span>
        </Button>
      </div>
    </div>
  );
}

interface AiSuggestBarProps {
  conversationId: string;
  tenantId?: string;
  disabled?: boolean;
  onInsertDraft: (draftText: string) => void;
}

/**
 * Human-reviewed Inbox AI suggestion bar (API-068 / ADR-009 / TEST-095).
 * Generates editable drafts only — never auto-sends outbound customer messages.
 */
export function AiSuggestBar({
  conversationId,
  tenantId,
  disabled,
  onInsertDraft,
}: AiSuggestBarProps) {
  const [taskType, setTaskType] = useState<AiTaskType>('SUGGEST_REPLY');
  const [locale, setLocale] = useState<'bn' | 'en'>('bn');
  const [suggestion, setSuggestion] = useState<AiSuggestionDto | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [suggestAiReply, suggestState] = useSuggestAiReplyMutation();

  const handleGenerate = async () => {
    setErrorText(null);
    try {
      const res = await suggestAiReply({
        conversationId,
        tenantId,
        body: { taskType, locale },
      }).unwrap();
      setSuggestion(res.data);
    } catch (err) {
      setSuggestion(null);
      setErrorText(
        parseRtkError(err)?.message ?? 'AI suggestions require seller opt-in (ai_enabled).',
      );
    }
  };

  return (
    <div className="mb-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <NativeSelect
            value={taskType}
            onChange={(e) => setTaskType(e.target.value as AiTaskType)}
            className="h-7 w-36 text-[11px]"
            aria-label="AI task type"
            disabled={disabled}
          >
            <option value="SUGGEST_REPLY">Suggest Reply</option>
            <option value="SUMMARY">Thread Summary</option>
            <option value="EXTRACT_ORDER">Extract Order Info</option>
          </NativeSelect>
          <NativeSelect
            value={locale}
            onChange={(e) => setLocale(e.target.value as 'bn' | 'en')}
            className="h-7 w-24 text-[11px]"
            aria-label="AI output language"
            disabled={disabled}
          >
            <option value="bn">বাংলা</option>
            <option value="en">English</option>
          </NativeSelect>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || suggestState.isLoading}
            onClick={() => void handleGenerate()}
            className="h-7 border-violet-200 bg-violet-50/60 px-2.5 text-[11px] text-violet-900 hover:bg-violet-100/80"
          >
            <Bot className="h-3.5 w-3.5 text-violet-700" aria-hidden="true" />
            <span>{suggestState.isLoading ? 'Drafting...' : 'Suggest AI Reply'}</span>
          </Button>
        </div>
      </div>

      {errorText ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900">
          {errorText}
        </div>
      ) : null}

      {suggestion ? (
        <AiSuggestionPreviewCard
          suggestion={suggestion}
          onInsertDraft={(draftText) => {
            onInsertDraft(draftText);
            setSuggestion(null);
          }}
          onDismiss={() => setSuggestion(null)}
        />
      ) : null}
    </div>
  );
}
