'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FolderTree,
  Plus,
  Search,
} from 'lucide-react';
import type { KnowledgeArticleStatus, KnowledgeVisibility, PermissionKey } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  PageHeader,
  StateBoundary,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useCreateKnowledgeArticleMutation,
  useGetKnowledgeAckSummaryQuery,
  useGetKnowledgeArticlesQuery,
  useGetKnowledgeCategoriesQuery,
} from '../api/knowledge.api';
import { SafeMarkdownPreview } from './SafeMarkdownPreview';

export function KnowledgeExplorerView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  if (!activeTenantId && me?.tenants[0]?.id) {
    dispatch(setActiveTenantId(me.tenants[0].id));
  }

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('knowledge.articles.manage');
  const isStaff = Boolean(me?.user.isPlatformStaff);

  const [search, setSearch] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<'ALL' | KnowledgeVisibility>('ALL');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [includeRetired, setIncludeRetired] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState<KnowledgeVisibility>('INTERNAL_ONLY');
  const [status, setStatus] = useState<KnowledgeArticleStatus>('PUBLISHED');
  const [tagsInput, setTagsInput] = useState('sop, delivery');
  const [reviewDueAt, setReviewDueAt] = useState('');
  const [requiresAck, setRequiresAck] = useState(true);
  const [bodyMarkdown, setBodyMarkdown] = useState('');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const categoriesQuery = useGetKnowledgeCategoriesQuery(
    { tenantId: resolvedTenantId },
    { skip: !resolvedTenantId },
  );
  const articlesQuery = useGetKnowledgeArticlesQuery(
    {
      tenantId: resolvedTenantId,
      page: 1,
      limit: 50,
      search: search.trim() || undefined,
      visibility: visibilityFilter === 'ALL' ? undefined : visibilityFilter,
      overdueOnly: overdueOnly || undefined,
      includeRetired: includeRetired && canManage ? true : undefined,
    },
    { skip: !resolvedTenantId },
  );
  const ackSummaryQuery = useGetKnowledgeAckSummaryQuery(
    { tenantId: resolvedTenantId },
    { skip: !resolvedTenantId || !canManage || !isStaff },
  );

  const [createArticle, createState] = useCreateKnowledgeArticleMutation();

  const categories = categoriesQuery.data?.data ?? [];
  const filteredCatsForVisibility = categories.filter((c) => c.visibility === visibility);
  const articles = articlesQuery.data?.data ?? [];
  const ackSummary = ackSummaryQuery.data?.data ?? [];
  const pendingAckCount = articles.filter(
    (a) => a.status === 'PUBLISHED' && a.requiresAcknowledgment && !a.userAcknowledgedCurrentVersion,
  ).length;
  const overdueCount = articles.filter((a) => a.isReviewOverdue).length;

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const chosenCat = categoryId || filteredCatsForVisibility[0]?.id;
    if (!chosenCat) {
      setBanner({ tone: 'err', text: 'Create a matching visibility category first.' });
      return;
    }
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await createArticle({
        tenantId: resolvedTenantId,
        body: {
          categoryId: chosenCat,
          title: title.trim(),
          visibility,
          bodyMarkdown: bodyMarkdown.trim(),
          tags,
          requiresAcknowledgment: visibility === 'INTERNAL_ONLY' ? requiresAck : false,
          reviewDueAt: reviewDueAt.trim() ? reviewDueAt.trim() : null,
          status,
        },
      }).unwrap();
      setBanner({ tone: 'ok', text: `Saved article "${res.data.title}" (v${res.data.currentVersion}).` });
      setCreateOpen(false);
      setTitle('');
      setBodyMarkdown('');
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Failed creating KB article.' });
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="SOP & Knowledge Base"
        description="Searchable operational SOPs, seller FAQs, version diffs, and staff acknowledgments."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/app/knowledge/categories">
              <Button variant="outline" size="sm">
                <FolderTree className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Categories ({categories.length})</span>
              </Button>
            </Link>
            {canManage ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Article</span>
              </Button>
            ) : null}
          </div>
        }
      />

      {banner ? (
        <div
          className={`rounded-xl border px-3 py-2 text-xs ${
            banner.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-rose-200 bg-rose-50/70 text-rose-900'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      {isStaff && pendingAckCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/60 px-3 py-2.5 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              <strong>{pendingAckCount} SOP(s)</strong> require your read acknowledgment on the
              latest published version.
            </span>
          </div>
        </div>
      ) : null}

      <div className="grid gap-3 md:grid-cols-3">
        <Card className="rounded-xl border-border/60">
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Visible Articles</p>
            <p className="text-lg font-semibold text-foreground">{articles.length}</p>
          </CardContent>
        </Card>
        <Card className="rounded-xl border-border/60">
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Pending Your Ack</p>
            <p className="text-lg font-semibold text-amber-700">{pendingAckCount}</p>
          </CardContent>
        </Card>
        <Card className="rounded-xl border-border/60">
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Overdue Reviews</p>
            <p className="text-lg font-semibold text-rose-700">{overdueCount}</p>
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-xl border-border/60">
        <CardContent className="flex flex-wrap items-center gap-2 p-3">
          <div className="relative min-w-56 flex-1">
            <Search
              className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Bangla/English titles, tags, courier SOPs..."
              className="h-8 pl-8 text-xs"
            />
          </div>
          <NativeSelect
            value={visibilityFilter}
            onChange={(e) => setVisibilityFilter(e.target.value as 'ALL' | KnowledgeVisibility)}
            className="h-8 w-44 text-xs"
            aria-label="Filter visibility"
          >
            <option value="ALL">All Permitted Scopes</option>
            {isStaff ? <option value="INTERNAL_ONLY">Internal SOPs Only</option> : null}
            <option value="TENANT_SHARED">Seller Shared FAQs</option>
          </NativeSelect>
          <label className="flex items-center gap-1.5 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs cursor-pointer">
            <Checkbox
              checked={overdueOnly}
              onCheckedChange={(checked) => setOverdueOnly(Boolean(checked))}
            />
            <span>Overdue Review</span>
          </label>
          {canManage && isStaff ? (
            <label className="flex items-center gap-1.5 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs cursor-pointer">
              <Checkbox
                checked={includeRetired}
                onCheckedChange={(checked) => setIncludeRetired(Boolean(checked))}
              />
              <span>Include Retired</span>
            </label>
          ) : null}
        </CardContent>
      </Card>

      <StateBoundary
        isLoading={articlesQuery.isLoading}
        isForbidden={parseRtkError(articlesQuery.error)?.code === 'PERMISSION_DENIED'}
        errorMessage={
          articlesQuery.isError
            ? (parseRtkError(articlesQuery.error)?.message ?? 'Failed to load knowledge articles.')
            : null
        }
      >
        <div className="space-y-2">
          {articles.length === 0 ? (
            <Card className="rounded-xl border-border/60">
              <CardContent className="p-8 text-center text-xs text-muted-foreground">
                No SOPs or FAQs match your current filter.
              </CardContent>
            </Card>
          ) : (
            articles.map((art) => (
              <Card key={art.id} className="rounded-xl border-border/60">
                <CardContent className="flex flex-wrap items-start justify-between gap-3 p-3.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <BookOpen className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      <Link
                        href={`/app/knowledge/articles/${art.id}`}
                        className="text-sm font-semibold text-foreground hover:text-primary"
                      >
                        {art.title}
                      </Link>
                      <StatusBadge status={art.status} />
                      <Badge tone={art.visibility === 'INTERNAL_ONLY' ? 'warning' : 'info'}>
                        {art.visibility === 'INTERNAL_ONLY' ? 'INTERNAL SOP' : 'TENANT SHARED'}
                      </Badge>
                      <Badge tone="neutral">v{art.currentVersion}</Badge>
                      {art.isReviewOverdue ? <Badge tone="danger">Review Overdue</Badge> : null}
                      {art.requiresAcknowledgment ? (
                        art.userAcknowledgedCurrentVersion ? (
                          <Badge tone="success">
                            <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden="true" />
                            Acknowledged
                          </Badge>
                        ) : (
                          <Badge tone="warning">Ack Required</Badge>
                        )
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">{art.snippet}</p>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-muted-foreground">
                      <span>{art.categoryName}</span>
                      {art.tags.map((t) => (
                        <span
                          key={t}
                          className="rounded border border-border/50 bg-muted/40 px-1.5 py-0.5 text-[10px]"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <Link href={`/app/knowledge/articles/${art.id}`}>
                    <Button size="sm" variant="outline">
                      Open SOP
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </StateBoundary>

      {canManage && isStaff && ackSummary.length > 0 ? (
        <Card className="rounded-xl border-border/60">
          <CardContent className="space-y-2 p-3.5">
            <h3 className="text-xs font-semibold text-foreground">
              Staff Acknowledgment Compliance
            </h3>
            <div className="space-y-1.5">
              {ackSummary.map((row) => (
                <div
                  key={row.articleId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 px-2.5 py-1.5 text-xs"
                >
                  <Link
                    href={`/app/knowledge/articles/${row.articleId}`}
                    className="font-medium text-foreground hover:text-primary"
                  >
                    {row.title} (v{row.currentVersion})
                  </Link>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {row.acknowledgedCount}/{row.totalActiveEmployees} staff ({row.completionPercent}
                    %)
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create Knowledge Article / SOP</DialogTitle>
            <DialogDescription>
              Markdown is sanitized safely against XSS and indexed automatically for Bangla/English
              search.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3 text-xs">
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="Visibility">
                <NativeSelect
                  value={visibility}
                  onChange={(e) => {
                    setVisibility(e.target.value as KnowledgeVisibility);
                    setCategoryId('');
                  }}
                >
                  {isStaff ? <option value="INTERNAL_ONLY">INTERNAL_ONLY (Staff SOP)</option> : null}
                  <option value="TENANT_SHARED">TENANT_SHARED (Seller FAQ)</option>
                </NativeSelect>
              </FormField>
              <FormField label="Category">
                <NativeSelect
                  value={categoryId || filteredCatsForVisibility[0]?.id || ''}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  {filteredCatsForVisibility.length === 0 ? (
                    <option value="">No category for this scope</option>
                  ) : (
                    filteredCatsForVisibility.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))
                  )}
                </NativeSelect>
              </FormField>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <FormField label="Article Title" className="md:col-span-2">
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Steadfast Parcel Handover & Return SOP"
                  required
                />
              </FormField>
              <FormField label="Status">
                <NativeSelect
                  value={status}
                  onChange={(e) => setStatus(e.target.value as KnowledgeArticleStatus)}
                >
                  <option value="PUBLISHED">PUBLISHED</option>
                  <option value="DRAFT">DRAFT</option>
                </NativeSelect>
              </FormField>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="Tags (comma-separated)">
                <Input
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="courier, cod, dhaka"
                />
              </FormField>
              <FormField label="Review Due Date (optional)">
                <Input
                  type="date"
                  value={reviewDueAt}
                  onChange={(e) => setReviewDueAt(e.target.value)}
                />
              </FormField>
            </div>
            {visibility === 'INTERNAL_ONLY' ? (
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox
                  checked={requiresAck}
                  onCheckedChange={(checked) => setRequiresAck(Boolean(checked))}
                />
                <span>Require mandatory staff read acknowledgment</span>
              </label>
            ) : null}
            <FormField label="Markdown Body">
              <Textarea
                rows={5}
                value={bodyMarkdown}
                onChange={(e) => setBodyMarkdown(e.target.value)}
                placeholder="## Standard Procedure&#10;- Verify parcel seal..."
                required
              />
            </FormField>
            {bodyMarkdown.trim() ? (
              <div className="rounded-lg border border-border/60 bg-muted/20 p-2.5">
                <p className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">
                  Sanitized Preview
                </p>
                <SafeMarkdownPreview markdown={bodyMarkdown} />
              </div>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Saving...' : 'Save Article'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
