'use client';

import { useMemo, useState } from 'react';
import { Copy, KeyRound, ShieldAlert, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  PERMISSION_KEYS,
  type ApiKeyCreatedDto,
  type PermissionKey,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  ConfirmDialog,
  Input,
  Label,
  PaginationBar,
  SelectField,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useCreateApiKeyMutation,
  useGetApiKeysQuery,
  useRevokeApiKeyMutation,
} from '../api/security.api';

type ExpiryPreset = 'NEVER' | '30D' | '90D' | '365D';

function resolveExpiresAt(preset: ExpiryPreset): string | null {
  if (preset === 'NEVER') return null;
  const days = preset === '30D' ? 30 : preset === '90D' ? 90 : 365;
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

export function ApiKeysPanel({ tenantId }: { tenantId?: string }) {
  const tWs = useTranslations('workspace');
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('security.api_keys.manage');

  const [name, setName] = useState('');
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>('90D');
  const [permFilter, setPermFilter] = useState('');
  const [selectedPermissions, setSelectedPermissions] = useState<PermissionKey[]>([
    'orders.read',
    'customers.read',
  ]);
  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [createdKey, setCreatedKey] = useState<ApiKeyCreatedDto | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; name: string } | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const keysQuery = useGetApiKeysQuery(
    {
      tenantId,
      page,
      limit: 25,
      includeRevoked,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !canManage },
  );
  const pagination = keysQuery.data?.meta?.pagination;
  const [createKey, { isLoading: isCreating }] = useCreateApiKeyMutation();
  const [revokeKey, { isLoading: isRevoking }] = useRevokeApiKeyMutation();

  const filteredPermissions = useMemo(() => {
    const q = permFilter.trim().toLowerCase();
    return PERMISSION_KEYS.filter((k) => (!q ? true : k.toLowerCase().includes(q)));
  }, [permFilter]);

  const togglePermission = (key: PermissionKey, checked: boolean) => {
    setSelectedPermissions((prev) => {
      if (checked) {
        return prev.includes(key) ? prev : [...prev, key];
      }
      return prev.filter((item) => item !== key);
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setFeedback({ type: 'err', text: 'API key name must be at least 2 characters.' });
      return;
    }
    if (selectedPermissions.length === 0) {
      setFeedback({ type: 'err', text: 'Select at least one permission scope.' });
      return;
    }
    try {
      const res = await createKey({
        tenantId,
        body: {
          tenantId: tenantId ?? null,
          name: trimmedName,
          permissions: selectedPermissions,
          expiresAt: resolveExpiresAt(expiryPreset),
        },
      }).unwrap();
      setCreatedKey(res.data);
      setName('');
      setFeedback({
        type: 'ok',
        text: 'Scoped API key generated. Copy the plaintext secret now—it will not be shown again.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to issue scoped API key.',
      });
    }
  };

  const handleRevoke = async (keyId: string) => {
    setFeedback(null);
    try {
      await revokeKey({ id: keyId, tenantId }).unwrap();
      setFeedback({ type: 'ok', text: 'API key revoked immediately.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to revoke API key.',
      });
    }
  };

  const handleCopyPlaintext = async () => {
    if (!createdKey?.plaintextKey || typeof navigator === 'undefined') return;
    await navigator.clipboard.writeText(createdKey.plaintextKey);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2500);
  };

  if (!canManage) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-5 text-xs text-muted-foreground">
          <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
          <span>Requires `security.api_keys.manage` permission to issue or revoke API keys.</span>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {createdKey ? (
        <div
          role="status"
          className="space-y-2 rounded-xl bg-amber-50/80 p-3.5 text-xs text-amber-950"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              One-Time Plaintext Secret ({createdKey.name})
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void handleCopyPlaintext()}>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copiedSecret ? 'Copied' : 'Copy Secret'}</span>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setCreatedKey(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          <p className="break-all rounded-xl border border-amber-200/70 bg-white px-3 py-2 font-mono text-xs text-slate-900">
            {createdKey.plaintextKey}
          </p>
          <p className="text-[11px] text-amber-800">
            Store this token securely now. Operix hashes API keys with SHA-256 and cannot display
            this secret again after dismissal.
          </p>
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Issue Scoped {tWs('apiKeysTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {feedback ? (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50/80 text-emerald-800'
                  : 'bg-rose-50/80 text-rose-700'
              }`}
            >
              {feedback.text}
            </div>
          ) : null}

          <form onSubmit={handleCreate} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="api-key-name">Key Label</Label>
                <Input
                  id="api-key-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="ERP Order Sync"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="api-key-expiry">Expiration</Label>
                <SelectField
                  id="api-key-expiry"
                  value={expiryPreset}
                  onValueChange={(v) => setExpiryPreset(v as ExpiryPreset)}
                  options={[
                    { value: '30D', label: '30 days' },
                    { value: '90D', label: '90 days' },
                    { value: '365D', label: '1 year' },
                    { value: 'NEVER', label: 'No expiry' },
                  ]}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="api-key-perm-filter">Filter Permission Keys</Label>
                <Input
                  id="api-key-perm-filter"
                  value={permFilter}
                  onChange={(e) => setPermFilter(e.target.value)}
                  placeholder="e.g. orders. or customers."
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  Granted Scopes ({selectedPermissions.length}/30)
                </span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => setSelectedPermissions(['orders.read', 'customers.read'])}
                  className="h-auto p-0 text-[11px]"
                >
                  Reset to read-only defaults
                </Button>
              </div>
              <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl bg-muted/45 p-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredPermissions.map((perm) => {
                  const checked = selectedPermissions.includes(perm);
                  return (
                    <Label
                      key={perm}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[11px] font-normal hover:bg-muted/70"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(val) => togglePermission(perm, val === true)}
                      />
                      <span className="truncate font-mono text-foreground">{perm}</span>
                    </Label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={isCreating}>
                {isCreating ? 'Issuing Key...' : 'Generate API Key'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3 sm:flex-row">
          <CardTitle className="text-sm">Issued API Keys</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Search API keys"
              placeholder="Search key name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-44 text-xs"
            />
            <SelectField
              size="sm"
              aria-label="Sort API keys"
              className="w-36"
              value={`${sortBy ?? 'createdAt'}:${sortOrder}`}
              onValueChange={(val) => {
                const [nextField, nextOrder] = val.split(':') as [string, 'asc' | 'desc'];
                sorting.onSortChange(nextField, nextOrder);
              }}
              options={[
                { value: 'createdAt:desc', label: 'Newest First' },
                { value: 'name:asc', label: 'Name (A-Z)' },
                { value: 'lastUsedAt:desc', label: 'Last Used' },
              ]}
            />
            <Label className="flex cursor-pointer items-center gap-2 text-xs font-normal text-muted-foreground">
              <Checkbox
                checked={includeRevoked}
                onCheckedChange={(val) => {
                  setIncludeRevoked(val === true);
                  setPage(1);
                }}
              />
              <span>Show revoked keys</span>
            </Label>
          </div>
        </CardHeader>
        <CardContent>
          <StateBoundary
            isLoading={keysQuery.isLoading}
            errorMessage={parseRtkError(keysQuery.error)?.message}
            onRetry={() => void keysQuery.refetch()}
            isEmpty={(keysQuery.data?.data.length ?? 0) === 0}
            emptyTitle="No API keys issued yet"
            emptyDescription="Issue a scoped Bearer API key above for external integrations and webhooks."
          >
            <div className="divide-y divide-border/35 rounded-xl border border-border/35">
              {keysQuery.data?.data.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{row.name}</span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                        {row.keyPrefix}••••••••
                      </code>
                      <Badge tone={row.revokedAt ? 'danger' : 'success'}>
                        {row.revokedAt ? 'REVOKED' : 'ACTIVE'}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {row.permissions.slice(0, 3).map((perm) => (
                        <Badge key={perm} tone="neutral">
                          {perm}
                        </Badge>
                      ))}
                      {row.permissions.length > 3 ? (
                        <Badge tone="neutral">+{row.permissions.length - 3} more</Badge>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Created {formatDhakaDateTime(row.createdAt)} • Last used:{' '}
                      {row.lastUsedAt ? formatDhakaDateTime(row.lastUsedAt) : 'Never'} • Expires:{' '}
                      {row.expiresAt ? formatDhakaDateTime(row.expiresAt) : 'Never'}
                    </p>
                  </div>

                  {!row.revokedAt ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isRevoking}
                      onClick={() => setRevokeTarget({ id: row.id, name: row.name })}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                      <span>Revoke</span>
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
            {pagination && pagination.type === 'offset' ? (
              <div className="mt-3">
                <PaginationBar
                  standalone
                  page={pagination.page}
                  totalPages={pagination.totalPages}
                  total={pagination.total}
                  onPageChange={setPage}
                />
              </div>
            ) : null}
          </StateBoundary>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title={`Revoke API key "${revokeTarget?.name ?? ''}"?`}
        description="External integrations using this Bearer token will fail authentication immediately."
        confirmLabel="Revoke API Key"
        variant="destructive"
        isSubmitting={isRevoking}
        onConfirm={async () => {
          if (!revokeTarget) return;
          await handleRevoke(revokeTarget.id);
          setRevokeTarget(null);
        }}
      />
    </div>
  );
}
