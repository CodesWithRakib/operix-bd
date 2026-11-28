'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  GitCompare,
  Pencil,
} from 'lucide-react';
import type { PermissionKey } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  ConfirmDialog,
  FormField,
  Input,
  Label,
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
  useAcknowledgeArticleMutation,
  useGetKnowledgeArticleDetailQuery,
  useRetireKnowledgeArticleMutation,
  useUpdateKnowledgeArticleMutation,
} from '../api/knowledge.api';
import { SafeMarkdownPreview } from './SafeMarkdownPreview';

interface KnowledgeArticleDetailViewProps {
  articleId: string;
}

export function KnowledgeArticleDetailView({ articleId }: KnowledgeArticleDetailViewProps) {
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

  const detailQuery = useGetKnowledgeArticleDetailQuery(
    { articleId, tenantId: resolvedTenantId },
    { skip: !resolvedTenantId },
  );
  const [acknowledgeArticle, ackState] = useAcknowledgeArticleMutation();
  const [updateArticle, updateState] = useUpdateKnowledgeArticleMutation();
  const [retireArticle, retireState] = useRetireKnowledgeArticleMutation();

  const detail = detailQuery.data?.data;
  const [showDiff, setShowDiff] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editMarkdown, setEditMarkdown] = useState('');
  const [editRequiresAck, setEditRequiresAck] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [retireConfirmOpen, setRetireConfirmOpen] = useState(false);

  const beginEdit = () => {
    if (!detail) return;
    setEditTitle(detail.title);
    setEditMarkdown(detail.bodyMarkdown);
    setEditRequiresAck(detail.requiresAcknowledgment);
    setEditing(true);
  };

  const handleAck = async () => {
    if (!detail?.currentVersionId) return;
    setBanner(null);
    try {
      await acknowledgeArticle({
        articleId: detail.id,
        tenantId: resolvedTenantId,
        body: { versionId: detail.currentVersionId },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Acknowledged v${detail.currentVersion} cleanly.`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Acknowledgment failed.' });
    }
  };

  const handleUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBanner(null);
    try {
      const res = await updateArticle({
        articleId: detail.id,
        tenantId: resolvedTenantId,
        body: {
          title: editTitle.trim(),
          bodyMarkdown: editMarkdown.trim(),
          requiresAcknowledgment:
            detail.visibility === 'INTERNAL_ONLY' ? editRequiresAck : false,
          status: detail.status === 'RETIRED' ? 'PUBLISHED' : detail.status,
        },
      }).unwrap();
      setEditing(false);
      setBanner({ tone: 'ok', text: `Published v${res.data.currentVersion}.` });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Failed updating article.' });
    }
  };

  const handleRetire = async () => {
    if (!detail) return;
    setBanner(null);
    try {
      await retireArticle({ articleId: detail.id, tenantId: resolvedTenantId }).unwrap();
      setBanner({
        tone: 'ok',
        text: 'Article retired and excluded from active Inbox search and AI suggestions.',
      });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Failed retiring article.' });
    }
  };

  const prevVersion = detail?.versions[1] ?? null;

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parseRtkError(detailQuery.error)?.code === 'PERMISSION_DENIED'}
      errorMessage={
        detailQuery.isError
          ? (parseRtkError(detailQuery.error)?.message ?? 'Failed loading article detail.')
          : null
      }
    >
      {detail ? (
        <div className="space-y-4">
          <PageHeader
            title={detail.title}
            description={`${detail.categoryName} · Version v${detail.currentVersion} · ${detail.visibility}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Link href="/app/knowledge/articles">
                  <Button size="sm" variant="outline">
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>All Articles</span>
                  </Button>
                </Link>
                {prevVersion ? (
                  <Button size="sm" variant="outline" onClick={() => setShowDiff((v) => !v)}>
                    <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{showDiff ? 'Hide Diff' : `Diff v${prevVersion.version} → v${detail.currentVersion}`}</span>
                  </Button>
                ) : null}
                {canManage && !(detail.visibility === 'INTERNAL_ONLY' && !isStaff) ? (
                  <>
                    <Button size="sm" variant="outline" onClick={beginEdit}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Publish New Version</span>
                    </Button>
                    {detail.status !== 'RETIRED' ? (
                      <>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={retireState.isLoading}
                          onClick={() => setRetireConfirmOpen(true)}
                        >
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Retire</span>
                        </Button>
                        <ConfirmDialog
                          open={retireConfirmOpen}
                          onOpenChange={setRetireConfirmOpen}
                          title={`Retire "${detail.title}"?`}
                          description="Retiring this article hides it from active Inbox quick-search and AI suggestions. Historical versions remain archived."
                          confirmLabel="Retire Article"
                          variant="destructive"
                          isSubmitting={retireState.isLoading}
                          onConfirm={async () => {
                            await handleRetire();
                            setRetireConfirmOpen(false);
                          }}
                        />
                      </>
                    ) : null}
                  </>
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

          {isStaff &&
          detail.status === 'PUBLISHED' &&
          detail.requiresAcknowledgment &&
          !detail.userAcknowledgedCurrentVersion ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>
                  Mandatory read acknowledgment required for <strong>v{detail.currentVersion}</strong>.
                </span>
              </div>
              <Button size="sm" disabled={ackState.isLoading} onClick={() => void handleAck()}>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {ackState.isLoading
                    ? 'Confirming...'
                    : `I have read and understood v${detail.currentVersion}`}
                </span>
              </Button>
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            <Card>
              <CardContent className="space-y-4 p-4">
                <div className="flex flex-wrap items-center gap-2 border-b border-border/35 pb-2.5">
                  <StatusBadge status={detail.status} />
                  <Badge tone="neutral">v{detail.currentVersion}</Badge>
                  {detail.isReviewOverdue ? <Badge tone="danger">Review Overdue</Badge> : null}
                  {detail.userAcknowledgedCurrentVersion ? (
                    <Badge tone="success">Acknowledged by You</Badge>
                  ) : null}
                </div>

                {editing ? (
                  <form onSubmit={handleUpdate} className="space-y-3 text-xs">
                    <FormField label="Article Title" htmlFor="kb-edit-title">
                      <Input
                        id="kb-edit-title"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        required
                      />
                    </FormField>
                    {detail.visibility === 'INTERNAL_ONLY' ? (
                      <Label htmlFor="kb-edit-requires-ack" className="cursor-pointer gap-2">
                        <Checkbox
                          id="kb-edit-requires-ack"
                          checked={editRequiresAck}
                          onCheckedChange={(checked) => setEditRequiresAck(Boolean(checked))}
                        />
                        <span>Require staff re-acknowledgment on this new version</span>
                      </Label>
                    ) : null}
                    <FormField label="Updated Markdown Content" htmlFor="kb-edit-markdown">
                      <Textarea
                        id="kb-edit-markdown"
                        rows={8}
                        value={editMarkdown}
                        onChange={(e) => setEditMarkdown(e.target.value)}
                        required
                      />
                    </FormField>
                    <div className="flex items-center gap-2">
                      <Button type="submit" size="sm" disabled={updateState.isLoading}>
                        {updateState.isLoading ? 'Publishing...' : 'Publish New Version'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : showDiff && prevVersion ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-xl bg-muted/45 p-3">
                      <p className="mb-2 text-[11px] font-semibold text-muted-foreground">
                        Previous v{prevVersion.version}
                      </p>
                      <SafeMarkdownPreview markdown={prevVersion.bodyMarkdown} />
                    </div>
                    <div className="rounded-xl bg-emerald-50/60 p-3">
                      <p className="mb-2 text-[11px] font-semibold text-emerald-800">
                        Current v{detail.currentVersion}
                      </p>
                      <SafeMarkdownPreview markdown={detail.bodyMarkdown} />
                    </div>
                  </div>
                ) : (
                  <SafeMarkdownPreview markdown={detail.bodyMarkdown} />
                )}
              </CardContent>
            </Card>

            <div className="space-y-3">
              {isStaff ? (
                <Card>
                  <CardContent className="space-y-1.5 p-3.5 text-xs">
                    <h3 className="font-semibold text-foreground">Team Acknowledgment</h3>
                    <p className="font-mono text-sm font-semibold text-foreground">
                      {detail.acknowledgmentStats.acknowledgedCount} /{' '}
                      {detail.acknowledgmentStats.totalActiveEmployees} Active Staff
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Append-only tracking tied to version ID.
                    </p>
                  </CardContent>
                </Card>
              ) : null}

              <Card>
                <CardContent className="space-y-2 p-3.5 text-xs">
                  <h3 className="font-semibold text-foreground">
                    Version History ({detail.versions.length})
                  </h3>
                  <div className="space-y-1.5">
                    {detail.versions.map((ver) => (
                      <div
                        key={ver.id}
                        className="flex items-center justify-between rounded-xl bg-muted/45 px-2.5 py-1.5"
                      >
                        <span className="font-medium text-foreground">v{ver.version}</span>
                        <span className="text-[10px] text-muted-foreground">
                          {new Date(ver.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </StateBoundary>
  );
}
