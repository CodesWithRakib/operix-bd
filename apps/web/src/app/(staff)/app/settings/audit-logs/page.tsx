'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, StateBoundary } from '@operix/ui';
import { formatDhakaDateTime } from '../../../../../lib/datetime';
import { parseRtkError } from '../../../../../lib/auth-routing';
import { useGetAuditLogsQuery } from '../../../../../store/api-slice';

export default function AuditLogsExplorerPage() {
  const tWs = useTranslations('workspace');
  const [actionFilter, setActionFilter] = useState('');
  const [entityTypeFilter, setEntityTypeFilter] = useState('');
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const currentCursor = cursorHistory[cursorHistory.length - 1];
  const query = useGetAuditLogsQuery({
    limit: 25,
    cursor: currentCursor,
    action: actionFilter.trim() || undefined,
    entityType: entityTypeFilter.trim() || undefined,
  });

  const logs = query.data?.data ?? [];
  const pagination = query.data?.meta.pagination;
  const cursorMeta = pagination && pagination.type === 'cursor' ? pagination : null;
  const parsedErr = parseRtkError(query.error);

  const handleFilterChange = (nextAction: string, nextEntityType: string) => {
    setActionFilter(nextAction);
    setEntityTypeFilter(nextEntityType);
    setCursorHistory([]);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{tWs('auditTitle')}</h1>
          <p className="text-xs text-muted-foreground">
            Append-only forensic log stream (UPDATE and DELETE revoked from application database role).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="audit-action-filter"
            name="actionFilter"
            aria-label="Filter by action"
            placeholder="Action (e.g. auth.login)"
            value={actionFilter}
            onChange={(e) => handleFilterChange(e.target.value, entityTypeFilter)}
            className="w-48"
          />
          <Input
            id="audit-entity-filter"
            name="entityTypeFilter"
            aria-label="Filter by entity type"
            placeholder="Entity (e.g. user)"
            value={entityTypeFilter}
            onChange={(e) => handleFilterChange(actionFilter, e.target.value)}
            className="w-40"
          />
        </div>
      </div>

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        isEmpty={logs.length === 0}
        emptyTitle="No audit events match current filters"
      >
        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm">
              <span>Audit Events ({logs.length})</span>
              <div className="flex items-center gap-2">
                {cursorHistory.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCursorHistory((prev) => prev.slice(0, -1))}
                  >
                    Previous page
                  </Button>
                ) : null}
                {cursorMeta?.hasMore && cursorMeta.nextCursor ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setCursorHistory((prev) => [...prev, cursorMeta.nextCursor!])
                    }
                  >
                    Next page
                  </Button>
                ) : null}
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border/60 p-0">
            {logs.map((entry) => {
              const isExpanded = expandedId === entry.id;
              return (
                <div key={entry.id} className="px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-primary">{entry.action}</span>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {entry.entityType}
                        </span>
                        <span className="text-[11px] text-muted-foreground">{entry.actorType}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {formatDhakaDateTime(entry.createdAt)} • Req: {entry.requestId ?? 'n/a'} • IP:{' '}
                        {entry.ipAddress ?? 'local'}
                      </p>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                    >
                      {isExpanded ? 'Hide diff' : 'Inspect payload'}
                    </Button>
                  </div>

                  {isExpanded ? (
                    <pre className="mt-2 overflow-x-auto rounded border border-border/60 bg-muted/40 p-2.5 font-mono text-[11px] text-foreground">
                      {JSON.stringify(
                        {
                          entityId: entry.entityId,
                          tenantId: entry.tenantId,
                          actorUserId: entry.actorUserId,
                          beforeData: entry.beforeData,
                          afterData: entry.afterData,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </StateBoundary>
    </div>
  );
}
