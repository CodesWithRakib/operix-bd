'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BookOpen, Copy, Search } from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@operix/ui';
import { useGetKnowledgeArticlesQuery } from '../api/knowledge.api';

interface KbQuickSearchDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId?: string;
  onInsertSnippet?: (snippet: string) => void;
}

/**
 * Embedded Knowledge Quick-Search drawer for Inbox & COD Verification workspaces (UI-023 / UI-028 / TEST-101).
 */
export function KbQuickSearchDrawer({
  open,
  onOpenChange,
  tenantId,
  onInsertSnippet,
}: KbQuickSearchDrawerProps) {
  const [search, setSearch] = useState('');

  const query = useGetKnowledgeArticlesQuery(
    {
      tenantId,
      status: 'PUBLISHED',
      search: search.trim() || undefined,
      limit: 12,
    },
    { skip: !open || !tenantId },
  );

  const articles = query.data?.data ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="max-w-xl">
        <SheetHeader>
          <SheetTitle>Knowledge Base Quick Search</SheetTitle>
          <SheetDescription>
            Search active seller FAQs and permitted SOPs (retired SOPs excluded).
          </SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-3 text-xs">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search delivery charge, return policy, Steadfast..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="space-y-2">
            {query.isLoading ? (
              <p className="py-6 text-center text-muted-foreground">Searching knowledge base...</p>
            ) : articles.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">
                No published knowledge articles matched.
              </p>
            ) : (
              articles.map((art) => (
                <div
                  key={art.id}
                  className="space-y-1.5 rounded-xl border border-border/35 bg-card p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <BookOpen className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      <Link
                        href={`/app/knowledge/articles/${art.id}`}
                        className="font-semibold text-foreground hover:text-primary"
                      >
                        {art.title}
                      </Link>
                    </div>
                    <Badge tone={art.visibility === 'INTERNAL_ONLY' ? 'warning' : 'info'}>
                      {art.visibility === 'INTERNAL_ONLY' ? 'SOP' : 'FAQ'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{art.snippet}</p>
                  {onInsertSnippet ? (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onInsertSnippet(art.snippet);
                          onOpenChange(false);
                        }}
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>Insert Snippet</span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
