'use client';

import { useState } from 'react';
import type { SavedReplyDto } from '@operix/contracts';
import { Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  PaginationBar,
  Textarea,
} from '@operix/ui';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import {
  useCreateSavedReplyMutation,
  useDeleteSavedReplyMutation,
  useGetSavedRepliesQuery,
} from '../api/inbox.api';

interface SavedRepliesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canManage: boolean;
  onInsertReply: (text: string) => void;
}

export function SavedRepliesModal({
  open,
  onOpenChange,
  canManage,
  onInsertReply,
}: SavedRepliesModalProps) {
  const { page, setPage, search, debouncedSearch, setSearch } = useTableQueryState({
    initialSortBy: 'shortcut',
    initialSortOrder: 'asc',
  });
  const [shortcut, setShortcut] = useState('');
  const [title, setTitle] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [bodyBn, setBodyBn] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const repliesQuery = useGetSavedRepliesQuery(
    { page, limit: 20, search: debouncedSearch.trim() || undefined },
    { skip: !open },
  );
  const repliesPagination = repliesQuery.data?.meta?.pagination;
  const [createSavedReply, createState] = useCreateSavedReplyMutation();
  const [deleteSavedReply] = useDeleteSavedReplyMutation();

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      await createSavedReply({
        shortcut: shortcut.trim().replace(/^\/+/, '').toLowerCase(),
        title: title.trim(),
        bodyEn: bodyEn.trim(),
        bodyBn: bodyBn.trim() || null,
      }).unwrap();
      setShortcut('');
      setTitle('');
      setBodyEn('');
      setBodyBn('');
    } catch (err) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'data' in err &&
        typeof (err as { data?: { error?: { message?: string } } }).data?.error?.message === 'string'
          ? (err as { data: { error: { message: string } } }).data.error.message
          : 'Failed to create saved reply';
      setFormError(msg);
    }
  };

  const replies: SavedReplyDto[] = repliesQuery.data?.data ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-sm font-semibold">Saved Replies (/shortcut)</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by /shortcut or text..."
            className="h-8 text-xs"
          />

          <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {replies.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">No saved replies found.</p>
            ) : (
              replies.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl bg-muted/45 p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone="info" className="font-mono text-[11px]">
                        /{item.shortcut}
                      </Badge>
                      <span className="font-medium text-foreground">{item.title}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onInsertReply(item.bodyEn);
                          onOpenChange(false);
                        }}
                      >
                        Insert EN
                      </Button>
                      {item.bodyBn ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            onInsertReply(item.bodyBn ?? item.bodyEn);
                            onOpenChange(false);
                          }}
                        >
                          Insert বাংলা
                        </Button>
                      ) : null}
                      {canManage ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete /${item.shortcut}`}
                          onClick={() => void deleteSavedReply(item.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <p className="mt-1.5 text-muted-foreground">{item.bodyEn}</p>
                  {item.bodyBn ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">{item.bodyBn}</p>
                  ) : null}
                </div>
              ))
            )}
          </div>

          {repliesPagination && repliesPagination.type === 'offset' ? (
            <PaginationBar
              standalone
              page={repliesPagination.page}
              totalPages={repliesPagination.totalPages}
              total={repliesPagination.total}
              onPageChange={setPage}
            />
          ) : null}

          {canManage ? (
            <form onSubmit={handleCreate} className="space-y-2 rounded-xl border border-border/35 p-3">
              <p className="text-xs font-semibold text-foreground">Add Saved Reply</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="sr-shortcut">Shortcut</Label>
                  <Input
                    id="sr-shortcut"
                    value={shortcut}
                    onChange={(e) => setShortcut(e.target.value)}
                    placeholder="cod_confirm"
                    className="h-8 text-xs"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sr-title">Title</Label>
                  <Input
                    id="sr-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="COD Address Confirmation"
                    className="h-8 text-xs"
                    required
                  />
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="sr-en">English Text</Label>
                  <Textarea
                    id="sr-en"
                    value={bodyEn}
                    onChange={(e) => setBodyEn(e.target.value)}
                    rows={2}
                    className="min-h-14 text-xs"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sr-bn">Bangla Text (Optional)</Label>
                  <Textarea
                    id="sr-bn"
                    value={bodyBn}
                    onChange={(e) => setBodyBn(e.target.value)}
                    rows={2}
                    className="min-h-14 text-xs"
                  />
                </div>
              </div>
              {formError ? <p className="text-xs text-rose-600">{formError}</p> : null}
              <DialogFooter>
                <Button type="submit" size="sm" disabled={createState.isLoading}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{createState.isLoading ? 'Saving...' : 'Save Reply'}</span>
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
