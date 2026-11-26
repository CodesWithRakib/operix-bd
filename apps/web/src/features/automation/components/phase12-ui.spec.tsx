import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import { extractMarkdownSnippet } from '@operix/contracts';
import { makeStore } from '../../../store';
import { SafeMarkdownPreview } from '../../knowledge/components/SafeMarkdownPreview';
import { AiSuggestBar, AiSuggestionPreviewCard } from './AiSuggestBar';

describe('Phase 12 AI Suggest Bar, KB Snippet & Safe Markdown UI (TEST-095, 098, 101)', () => {
  it('renders Suggest AI Reply control and ADR-009 review disclaimer preview card without auto-dispatch', () => {
    const barHtml = renderToStaticMarkup(
      createElement(
        Provider,
        {
          store: makeStore(),
          children: createElement(AiSuggestBar, {
            conversationId: '00000000-0000-4000-8000-000000001001',
            tenantId: '00000000-0000-4000-8000-000000000001',
            onInsertDraft: () => undefined,
          }),
        },
      ),
    );
    expect(barHtml).toContain('Suggest AI Reply');

    const previewHtml = renderToStaticMarkup(
      createElement(AiSuggestionPreviewCard, {
        suggestion: {
          suggestionId: '00000000-0000-4000-8000-000000009501',
          taskType: 'SUGGEST_REPLY',
          provider: 'GEMINI',
          model: 'gemini-4-hydrogen',
          text: 'ঢাকা মেট্রোতে ডেলিভারি চার্জ ৬০ টাকা।',
          disclaimer: 'AI_GENERATED_REVIEW_REQUIRED',
          piiRedacted: true,
          redactionCount: 2,
          fallbackUsed: false,
          sources: [
            {
              articleId: 'art-1',
              title: 'Dhaka Delivery Policy',
              snippet: 'Inside Dhaka 60 BDT.',
            },
          ],
          latencyMs: 42,
        },
        onInsertDraft: () => undefined,
        onDismiss: () => undefined,
      }),
    );

    expect(previewHtml).toContain('AI-Generated — Review Before Sending');
    expect(previewHtml).toContain('PII Redacted (2)');
    expect(previewHtml).toContain('Insert Into Editor (Review Before Sending)');
    expect(previewHtml).toContain('Dhaka Delivery Policy');
  });

  it('strips <script>, inline event handlers, and extracts clean KB reply snippets (TEST-098, TEST-101)', () => {
    const mdHtml = renderToStaticMarkup(
      createElement(SafeMarkdownPreview, {
        markdown:
          '# Delivery SOP\n<script>window.pwned=true</script>\n<img src="x" onerror="alert(1)">\nInside Dhaka **60 BDT**.',
      }),
    );
    expect(mdHtml).not.toContain('<script>');
    expect(mdHtml).not.toContain('onerror=');
    expect(mdHtml).toContain('Delivery SOP');
    expect(mdHtml).toContain('60 BDT');

    const snippet = extractMarkdownSnippet('## Policy\n**60 BDT** inside Dhaka.', 64);
    expect(snippet).toBe('Policy 60 BDT inside Dhaka.');
  });
});
