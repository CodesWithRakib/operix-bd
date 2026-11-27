'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, StateBoundary, StatusBadge, cn } from '@operix/ui';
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
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Roles ({roles.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 p-3 pt-0">
              {roles.map((role) => {
                const isSelected = activeRole?.code === role.code;
                return (
                  <Button
                    key={role.id}
                    type="button"
                    variant="ghost"
                    onClick={() => setSelectedCode(role.code)}
                    className={cn(
                      'h-auto w-full justify-between rounded-xl px-3 py-2 text-left text-xs font-normal',
                      isSelected
                        ? 'bg-primary/10 font-semibold text-primary hover:bg-primary/15 hover:text-primary'
                        : 'hover:bg-muted/60',
                    )}
                  >
                    <span className="truncate">{role.name}</span>
                    <span className="ml-2 shrink-0 text-[10px] text-muted-foreground">
                      {role.permissions.length}
                    </span>
                  </Button>
                );
              })}
            </CardContent>
          </Card>

          <Card>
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
                    className="flex items-center justify-between rounded-xl bg-muted/45 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="mr-1.5 font-mono text-[10px] text-muted-foreground">
                        {perm.permId}
                      </span>
                      <span className="font-mono text-[11px] text-foreground">{perm.key}</span>
                    </div>
                    <Badge tone="info" className="ml-2 shrink-0 px-2 py-0.5 text-[10px]">
                      {perm.scope}
                    </Badge>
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
