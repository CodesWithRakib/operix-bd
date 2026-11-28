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
  FormField,
  Input,
  Label,
  PageHeader,
  PaginationBar,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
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

  const [visibilityFilter, setVisibilityFilter] = useState<'ALL' | KnowledgeVisibility>('ALL');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [includeRetired, setIncludeRetired] = useState(false);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'updatedAt',
      initialSortOrder: 'desc',
    });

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
      page,
      limit: 20,
      search: debouncedSearch.trim() || undefined,
      visibility: visibilityFilter === 'ALL' ? undefined : visibilityFilter,
      overdueOnly: overdueOnly || undefined,
      includeRetired: includeRetired && canManage ? true : undefined,
      sortBy,
      sortOrder,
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
  const articlesPagination = articlesQuery.data?.meta?.pagination;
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
          className={`rounded-xl px-3 py-2 text-xs ${
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-rose-900'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      {isStaff && pendingAckCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50/80 px-3 py-2.5 text-xs text-amber-950">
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
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-muted-foreground">Visible Articles</p>
            <p className="text-lg font-semibold text-foreground">
              {articlesPagination && articlesPagination.type === 'offset'
                ? articlesPagination.total
                : articles.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-muted-foreground">Pending Your Ack</p>
            <p className="text-lg font-semibold text-amber-700">{pendingAckCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-muted-foreground">Overdue Reviews</p>
            <p className="text-lg font-semibold text-rose-700">{overdueCount}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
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
          <SelectField
            size="sm"
            value={visibilityFilter}
            onValueChange={(v) => {
              setVisibilityFilter(v as 'ALL' | KnowledgeVisibility);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All Permitted Scopes' },
              ...(isStaff
                ? [{ value: 'INTERNAL_ONLY', label: 'Internal SOPs Only' }]
                : []),
              { value: 'TENANT_SHARED', label: 'Seller Shared FAQs' },
            ]}
            className="w-44 text-xs"
            aria-label="Filter visibility"
          />
          <SelectField
            size="sm"
            value={`${sortBy ?? 'updatedAt'}:${sortOrder}`}
            onValueChange={(val) => {
              const [nextField, nextOrder] = val.split(':') as [string, 'asc' | 'desc'];
              sorting.onSortChange(nextField, nextOrder);
            }}
            options={[
              { value: 'updatedAt:desc', label: 'Recently Updated' },
              { value: 'createdAt:desc', label: 'Newest First' },
              { value: 'title:asc', label: 'Title (A-Z)' },
              { value: 'reviewDueAt:asc', label: 'Review Due (Soonest)' },
            ]}
            className="w-44 text-xs"
            aria-label="Sort knowledge articles"
          />
          <Label
            htmlFor="kb-filter-overdue"
            className="cursor-pointer gap-1.5 rounded-xl bg-muted/45 px-2.5 py-1.5 text-xs"
          >
            <Checkbox
              id="kb-filter-overdue"
              checked={overdueOnly}
              onCheckedChange={(checked) => {
                setOverdueOnly(Boolean(checked));
                setPage(1);
              }}
            />
            <span>Overdue Review</span>
          </Label>
          {canManage && isStaff ? (
            <Label
              htmlFor="kb-filter-retired"
              className="cursor-pointer gap-1.5 rounded-xl bg-muted/45 px-2.5 py-1.5 text-xs"
            >
              <Checkbox
                id="kb-filter-retired"
                checked={includeRetired}
                onCheckedChange={(checked) => {
                  setIncludeRetired(Boolean(checked));
                  setPage(1);
                }}
              />
              <span>Include Retired</span>
            </Label>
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
            <Card>
              <CardContent className="p-8 text-center text-xs text-muted-foreground">
                No SOPs or FAQs match your current filter.
              </CardContent>
            </Card>
          ) : (
            articles.map((art) => (
              <Card key={art.id}>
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
                        <Badge key={t} tone="neutral" className="px-1.5 py-0.5 text-[10px]">
                          #{t}
                        </Badge>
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
          {articlesPagination && articlesPagination.type === 'offset' ? (
            <PaginationBar
              standalone
              page={articlesPagination.page}
              totalPages={articlesPagination.totalPages}
              total={articlesPagination.total}
              onPageChange={setPage}
            />
          ) : null}
        </div>
      </StateBoundary>

      {canManage && isStaff && ackSummary.length > 0 ? (
        <Card>
          <CardContent className="space-y-2 p-3.5">
            <h3 className="text-xs font-semibold text-foreground">
              Staff Acknowledgment Compliance
            </h3>
            <div className="space-y-1.5">
              {ackSummary.map((row) => (
                <div
                  key={row.articleId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/45 px-2.5 py-1.5 text-xs"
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

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="max-w-2xl">
          <SheetHeader>
            <SheetTitle>Create Knowledge Article / SOP</SheetTitle>
            <SheetDescription>
              Markdown is sanitized safely against XSS and indexed automatically for Bangla/English
              search.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCreate} className="flex flex-1 flex-col text-xs">
            <SheetBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Visibility" htmlFor="kb-create-visibility">
                  <SelectField
                    id="kb-create-visibility"
                    value={visibility}
                    onValueChange={(v) => {
                      setVisibility(v as KnowledgeVisibility);
                      setCategoryId('');
                    }}
                    options={[
                      ...(isStaff
                        ? [{ value: 'INTERNAL_ONLY', label: 'INTERNAL_ONLY (Staff SOP)' }]
                        : []),
                      { value: 'TENANT_SHARED', label: 'TENANT_SHARED (Seller FAQ)' },
                    ]}
                  />
                </FormField>
                <FormField label="Category" htmlFor="kb-create-category">
                  <SelectField
                    id="kb-create-category"
                    value={categoryId || filteredCatsForVisibility[0]?.id || ''}
                    onValueChange={setCategoryId}
                    options={
                      filteredCatsForVisibility.length === 0
                        ? [{ value: '', label: 'No category for this scope' }]
                        : filteredCatsForVisibility.map((c) => ({
                            value: c.id,
                            label: c.name,
                          }))
                    }
                  />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <FormField label="Article Title" htmlFor="kb-create-title" className="sm:col-span-2">
                  <Input
                    id="kb-create-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Steadfast Parcel Handover & Return SOP"
                    required
                  />
                </FormField>
                <FormField label="Status" htmlFor="kb-create-status">
                  <SelectField
                    id="kb-create-status"
                    value={status}
                    onValueChange={(v) => setStatus(v as KnowledgeArticleStatus)}
                    options={[
                      { value: 'PUBLISHED', label: 'PUBLISHED' },
                      { value: 'DRAFT', label: 'DRAFT' },
                    ]}
                  />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Tags (comma-separated)" htmlFor="kb-create-tags">
                  <Input
                    id="kb-create-tags"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="courier, cod, dhaka"
                  />
                </FormField>
                <FormField label="Review Due Date (optional)" htmlFor="kb-create-review-due">
                  <Input
                    id="kb-create-review-due"
                    type="date"
                    value={reviewDueAt}
                    onChange={(e) => setReviewDueAt(e.target.value)}
                  />
                </FormField>
              </div>
              {visibility === 'INTERNAL_ONLY' ? (
                <Label htmlFor="kb-create-requires-ack" className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    id="kb-create-requires-ack"
                    checked={requiresAck}
                    onCheckedChange={(checked) => setRequiresAck(Boolean(checked))}
                  />
                  <span>Require mandatory staff read acknowledgment</span>
                </Label>
              ) : null}
              <FormField label="Markdown Body" htmlFor="kb-create-body">
                <Textarea
                  id="kb-create-body"
                  rows={5}
                  value={bodyMarkdown}
                  onChange={(e) => setBodyMarkdown(e.target.value)}
                  placeholder="## Standard Procedure&#10;- Verify parcel seal..."
                  required
                />
              </FormField>
              {bodyMarkdown.trim() ? (
                <div className="rounded-xl bg-muted/45 p-2.5">
                  <p className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">
                    Sanitized Preview
                  </p>
                  <SafeMarkdownPreview markdown={bodyMarkdown} />
                </div>
              ) : null}
            </SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Saving...' : 'Save Article'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
