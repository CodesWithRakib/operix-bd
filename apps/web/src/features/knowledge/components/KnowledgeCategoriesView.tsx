'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, FolderTree, Plus } from 'lucide-react';
import type { KnowledgeVisibility, PermissionKey } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  FormField,
  Input,
  PageHeader,
  SelectField,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useCreateKnowledgeCategoryMutation,
  useGetKnowledgeCategoriesQuery,
} from '../api/knowledge.api';

export function KnowledgeCategoriesView() {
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

  const catsQuery = useGetKnowledgeCategoriesQuery(
    { tenantId: resolvedTenantId },
    { skip: !resolvedTenantId },
  );
  const [createCategory, createState] = useCreateKnowledgeCategoryMutation();

  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<KnowledgeVisibility>('INTERNAL_ONLY');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await createCategory({
        tenantId: resolvedTenantId,
        body: { name: name.trim(), visibility, sortOrder: 10 },
      }).unwrap();
      setBanner({ tone: 'ok', text: `Created category "${res.data.name}".` });
      setName('');
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Failed creating category.' });
    }
  };

  const categories = catsQuery.data?.data ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Knowledge Categories"
        description="Separate platform-internal Operations SOPs from tenant-shared seller FAQs."
        actions={
          <Link href="/app/knowledge/articles">
            <Button size="sm" variant="outline">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Articles Explorer</span>
            </Button>
          </Link>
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

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <StateBoundary
          isLoading={catsQuery.isLoading}
          isForbidden={parseRtkError(catsQuery.error)?.code === 'PERMISSION_DENIED'}
          errorMessage={
            catsQuery.isError
              ? (parseRtkError(catsQuery.error)?.message ?? 'Failed loading categories.')
              : null
          }
        >
          <div className="space-y-2">
            {categories.map((cat) => (
              <Card key={cat.id}>
                <CardContent className="flex items-center justify-between gap-2 p-3 text-xs">
                  <div className="flex items-center gap-2">
                    <FolderTree className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    <span className="font-semibold text-foreground">{cat.name}</span>
                  </div>
                  <Badge tone={cat.visibility === 'INTERNAL_ONLY' ? 'warning' : 'info'}>
                    {cat.visibility}
                  </Badge>
                </CardContent>
              </Card>
            ))}
          </div>
        </StateBoundary>

        {canManage ? (
          <Card>
            <CardContent className="space-y-3 p-3.5 text-xs">
              <h3 className="font-semibold text-foreground">Create Category</h3>
              <form onSubmit={handleSubmit} className="space-y-2.5">
                <FormField label="Category Name" htmlFor="kb-cat-name">
                  <Input
                    id="kb-cat-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="COD Scripts & Escalation"
                    required
                  />
                </FormField>
                <FormField label="Visibility" htmlFor="kb-cat-visibility">
                  <SelectField
                    id="kb-cat-visibility"
                    value={visibility}
                    onValueChange={(v) => setVisibility(v as KnowledgeVisibility)}
                    options={[
                      ...(isStaff
                        ? [{ value: 'INTERNAL_ONLY', label: 'INTERNAL_ONLY' }]
                        : []),
                      { value: 'TENANT_SHARED', label: 'TENANT_SHARED' },
                    ]}
                  />
                </FormField>
                <Button type="submit" size="sm" className="w-full" disabled={createState.isLoading}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{createState.isLoading ? 'Saving...' : 'Create Category'}</span>
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
