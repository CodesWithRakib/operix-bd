'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle, StateBoundary, StatusBadge } from '@operix/ui';
import { parseRtkError } from '../../../../../lib/auth-routing';
import { useGetRoleMatrixQuery } from '../../../../../store/api-slice';

export default function RolesMatrixPage() {
  const tWs = useTranslations('workspace');
  const query = useGetRoleMatrixQuery();
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

  const roles = query.data?.data ?? [];
  const activeRole = roles.find((r) => r.code === selectedCode) ?? roles[0];
  const parsedErr = parseRtkError(query.error);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">{tWs('rolesTitle')}</h1>
        <p className="text-xs text-muted-foreground">
          Inspect all 13 canonical platform and client roles along with their default permission scopes.
        </p>
      </div>

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        isEmpty={roles.length === 0}
      >
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          <Card className="border-border/70">
            <CardHeader>
              <CardTitle className="text-sm">Roles ({roles.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 p-3 pt-0">
              {roles.map((role) => {
                const isSelected = activeRole?.code === role.code;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedCode(role.code)}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                      isSelected ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted/60'
                    }`}
                  >
                    <span className="truncate">{role.name}</span>
                    <span className="ml-2 shrink-0 text-[10px] text-muted-foreground">
                      {role.permissions.length}
                    </span>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          <Card className="border-border/70">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {activeRole?.name} ({activeRole?.code})
                </span>
                <StatusBadge
                  status={activeRole?.roleCategory === 'PLATFORM' ? 'ACTIVE' : 'CONFIRMED'}
                  label={activeRole?.roleCategory}
                />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {activeRole?.permissions.map((perm) => (
                  <div
                    key={`${activeRole.code}-${perm.permId}`}
                    className="flex items-center justify-between rounded border border-border/50 bg-muted/30 px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="mr-1.5 font-mono text-[10px] text-muted-foreground">
                        {perm.permId}
                      </span>
                      <span className="font-mono text-[11px] text-foreground">{perm.key}</span>
                    </div>
                    <span className="ml-2 shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                      {perm.scope}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </StateBoundary>
    </div>
  );
}
