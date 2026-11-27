'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, CheckCircle2, Lock, RotateCcw, Save } from 'lucide-react';
import {
  ScopeTypeSchema,
  type PermissionKey,
  type RoleMatrixDto,
  type RolePermissionEntryInputDto,
  type ScopeType,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  SelectField,
  StateBoundary,
  StatusBadge,
  cn,
} from '@operix/ui';
import { parseRtkError } from '../../../../../lib/auth-routing';
import {
  useGetMeQuery,
  useGetPermissionsCatalogQuery,
  useGetRoleMatrixQuery,
  useUpdateRolePermissionsMutation,
} from '../../../../../store/api-slice';

const LOCKED_OWNER_PERMS = new Set<PermissionKey>([
  'platform.dashboard.read',
  'platform.users.read',
  'platform.users.manage',
  'security.audit.read',
]);

export default function RolesMatrixPage() {
  const tWs = useTranslations('workspace');
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = useMemo(
    () => new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key)),
    [me?.permissions],
  );
  const canManage = permSet.has('platform.users.manage');
  const callerIsOwner = Boolean(me?.roles.some((r) => r.roleCode === 'PLATFORM_OWNER'));

  const query = useGetRoleMatrixQuery();
  const catalogQuery = useGetPermissionsCatalogQuery(
    { page: 1, limit: 200, sortBy: 'permId', sortOrder: 'asc' },
    { skip: !canManage },
  );
  const [updateRolePermissions, { isLoading: isSaving }] = useUpdateRolePermissionsMutation();

  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [onlyGranted, setOnlyGranted] = useState(false);
  const [draftGrants, setDraftGrants] = useState<Map<string, ScopeType> | null>(null);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const roles = query.data?.data ?? [];
  const activeRole: RoleMatrixDto | undefined =
    roles.find((r) => r.code === selectedCode) ?? roles[0];
  const catalogItems = catalogQuery.data?.data ?? [];
  const parsedErr = parseRtkError(query.error);

  const canEditActiveRole = Boolean(
    activeRole && canManage && (activeRole.code !== 'PLATFORM_OWNER' || callerIsOwner),
  );

  useEffect(() => {
    setDraftGrants(null);
    setBanner(null);
  }, [activeRole?.id]);

  const savedGrantMap = useMemo(() => {
    const map = new Map<string, ScopeType>();
    for (const p of activeRole?.permissions ?? []) {
      map.set(p.permId, p.scope);
    }
    return map;
  }, [activeRole]);

  const workingGrantMap = draftGrants ?? savedGrantMap;

  const isDirty = useMemo(() => {
    if (!draftGrants) return false;
    if (draftGrants.size !== savedGrantMap.size) return true;
    for (const [permId, scope] of draftGrants.entries()) {
      if (savedGrantMap.get(permId) !== scope) {
        return true;
      }
    }
    return false;
  }, [draftGrants, savedGrantMap]);

  const ensureDraft = () => new Map<string, ScopeType>(workingGrantMap);

  const handleTogglePerm = (permId: string, permKey: PermissionKey, checked: boolean) => {
    if (!canEditActiveRole) return;
    if (activeRole?.code === 'PLATFORM_OWNER' && LOCKED_OWNER_PERMS.has(permKey) && !checked) {
      return;
    }
    setBanner(null);
    const next = ensureDraft();
    if (checked) {
      next.set(
        permId,
        activeRole?.roleCategory === 'CLIENT' ? 'TENANT' : (savedGrantMap.get(permId) ?? 'TENANT'),
      );
    } else {
      next.delete(permId);
    }
    setDraftGrants(next);
  };

  const handleScopeChange = (permId: string, scope: ScopeType) => {
    if (!canEditActiveRole) return;
    setBanner(null);
    const next = ensureDraft();
    next.set(permId, scope);
    setDraftGrants(next);
  };

  const handleSave = async () => {
    if (!activeRole || !canEditActiveRole || !draftGrants) return;
    setBanner(null);
    const payload: RolePermissionEntryInputDto[] = Array.from(draftGrants.entries())
      .map(([permId, scope]) => ({ permId, scope }))
      .sort((a, b) => a.permId.localeCompare(b.permId));
    try {
      await updateRolePermissions({ roleId: activeRole.id, body: { permissions: payload } }).unwrap();
      setDraftGrants(null);
      setBanner({
        tone: 'ok',
        text: `${activeRole.name} permissions updated (${payload.length} grants) and synced in real time.`,
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to save role permissions.',
      });
    }
  };

  const displayPermissions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const source = canManage && catalogItems.length > 0
      ? catalogItems.map((item) => ({
          permId: item.permId,
          key: item.key,
          moduleCode: item.moduleCode,
          description: item.description,
        }))
      : (activeRole?.permissions ?? []).map((p) => ({
          permId: p.permId,
          key: p.key,
          moduleCode: '',
          description: '',
        }));

    return source.filter((item) => {
      const granted = workingGrantMap.has(item.permId);
      if (onlyGranted && !granted) return false;
      if (!q) return true;
      return (
        item.permId.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.moduleCode.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [canManage, catalogItems, activeRole, workingGrantMap, search, onlyGranted]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{tWs('rolesTitle')}</h1>
          <p className="text-xs text-muted-foreground">
            Manage canonical platform and client role permissions; changes invalidate caches and sync live across active sessions.
          </p>
        </div>

        {canEditActiveRole ? (
          <div className="flex items-center gap-2">
            {isDirty ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSaving}
                onClick={() => setDraftGrants(null)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Discard</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={!isDirty || isSaving}
              onClick={() => void handleSave()}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSaving ? 'Syncing...' : 'Save & Sync Live'}</span>
            </Button>
          </div>
        ) : null}
      </div>

      {banner ? (
        <div
          className={cn(
            'flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs',
            banner.tone === 'ok'
              ? 'bg-emerald-50/90 text-emerald-800'
              : 'bg-rose-50/90 text-rose-700',
          )}
        >
          {banner.tone === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{banner.text}</span>
        </div>
      ) : null}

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
                const count = isSelected ? workingGrantMap.size : role.permissions.length;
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
                    <span className="ml-2 shrink-0 text-[10px] text-muted-foreground">{count}</span>
                  </Button>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    {activeRole?.name} ({activeRole?.code})
                  </span>
                  <StatusBadge
                    status={activeRole?.roleCategory === 'PLATFORM' ? 'ACTIVE' : 'CONFIRMED'}
                    label={activeRole?.roleCategory}
                  />
                  {!canEditActiveRole && activeRole ? (
                    <Badge tone="neutral" className="gap-1 text-[10px]">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      Read Only
                    </Badge>
                  ) : null}
                </CardTitle>

                <span className="text-[11px] text-muted-foreground">
                  {workingGrantMap.size} granted
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="roles-perm-search"
                  placeholder="Filter by key, PERM ID, or module..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-8 flex-1 text-xs"
                />
                {canManage ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={onlyGranted ? 'default' : 'outline'}
                    onClick={() => setOnlyGranted((v) => !v)}
                  >
                    {onlyGranted ? 'Showing Granted' : 'Show Granted Only'}
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              {displayPermissions.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No permissions match your current filter.
                </p>
              ) : (
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {displayPermissions.map((perm) => {
                    const grantedScope = workingGrantMap.get(perm.permId);
                    const isGranted = Boolean(grantedScope);
                    const isLocked =
                      activeRole?.code === 'PLATFORM_OWNER' && LOCKED_OWNER_PERMS.has(perm.key);

                    return (
                      <div
                        key={`${activeRole?.code}-${perm.permId}`}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs transition-colors',
                          isGranted ? 'bg-muted/55' : 'bg-muted/25 opacity-75',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {canEditActiveRole ? (
                            <Checkbox
                              aria-label={`Toggle ${perm.key}`}
                              checked={isGranted}
                              disabled={isLocked}
                              onCheckedChange={(v) =>
                                handleTogglePerm(perm.permId, perm.key, Boolean(v))
                              }
                            />
                          ) : null}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {perm.permId}
                              </span>
                              <span className="truncate font-mono text-[11px] text-foreground">
                                {perm.key}
                              </span>
                            </div>
                            {perm.description ? (
                              <p className="truncate text-[10px] text-muted-foreground">
                                {perm.description}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        {isGranted ? (
                          canEditActiveRole && !isLocked ? (
                            <SelectField
                              size="sm"
                              aria-label={`Scope for ${perm.key}`}
                              value={grantedScope ?? 'TENANT'}
                              onValueChange={(next) =>
                                handleScopeChange(perm.permId, next as ScopeType)
                              }
                              options={ScopeTypeSchema.options.map((s) => ({ value: s, label: s }))}
                              className="w-28 shrink-0"
                            />
                          ) : (
                            <Badge tone="info" className="ml-2 shrink-0 px-2 py-0.5 text-[10px]">
                              {grantedScope}
                            </Badge>
                          )
                        ) : (
                          <span className="shrink-0 text-[10px] text-muted-foreground">Denied</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </StateBoundary>
    </div>
  );
}
