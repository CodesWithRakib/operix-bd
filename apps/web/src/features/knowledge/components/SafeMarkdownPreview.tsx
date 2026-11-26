'use client';

import type { ReactNode } from 'react';
import { sanitizeKnowledgeMarkdown } from '@operix/contracts';

interface SafeMarkdownPreviewProps {
  markdown: string;
  className?: string;
}

function renderInlineTokens(line: string, keyPrefix: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = null;
  let idx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="rounded border border-border/60 bg-muted/50 px-1 py-0.5 font-mono text-[11px]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1] ?? '';
        const href = linkMatch[2] ?? '';
        const safeHref =
          href.startsWith('https://') || href.startsWith('http://') || href.startsWith('/')
            ? href
            : '#';
        tokens.push(
          <a
            key={`${keyPrefix}-l-${idx}`}
            href={safeHref}
            target={safeHref.startsWith('http') ? '_blank' : undefined}
            rel={safeHref.startsWith('http') ? 'noopener noreferrer' : undefined}
            className="font-medium text-primary underline underline-offset-2"
          >
            {label}
          </a>,
        );
      } else {
        tokens.push(token);
      }
    }
    lastIndex = match.index + token.length;
    idx += 1;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

/**
 * XSS-safe Markdown renderer avoiding dangerouslySetInnerHTML cleanly (TEST-098).
 */
export function SafeMarkdownPreview({ markdown, className }: SafeMarkdownPreviewProps) {
  const sanitized = sanitizeKnowledgeMarkdown(markdown);
  const lines = sanitized.split(/\r?\n/);

  return (
    <div className={className ?? 'space-y-2 text-xs leading-relaxed text-foreground'}>
      {lines.map((rawLine, index) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={`sp-${index}`} className="h-1" />;
        }
        if (line.startsWith('### ')) {
          return (
            <h4 key={`h3-${index}`} className="text-xs font-semibold text-foreground pt-1">
              {renderInlineTokens(line.slice(4), `h3-${index}`)}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={`h2-${index}`} className="text-sm font-semibold text-foreground pt-1">
              {renderInlineTokens(line.slice(3), `h2-${index}`)}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h2 key={`h1-${index}`} className="text-base font-semibold text-foreground pt-1">
              {renderInlineTokens(line.slice(2), `h1-${index}`)}
            </h2>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={`li-${index}`} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70" />
              <span>{renderInlineTokens(line.slice(2), `li-${index}`)}</span>
            </div>
          );
        }
        return (
          <p key={`p-${index}`} className="text-xs text-foreground">
            {renderInlineTokens(line, `p-${index}`)}
          </p>
        );
      })}
    </div>
  );
}
