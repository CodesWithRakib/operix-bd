'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { Check, Edit3, Package, Plus, X } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  CreatePlanSchema,
  UpdatePlanSchema,
  type PermissionKey,
  type PlanDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PageHeader,
  PermissionGate,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  StatusBadge,
  Switch,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatMoney, tryParseBdtToMinor } from '../../../lib/money';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useCreatePlanMutation,
  useGetPlansQuery,
  useUpdatePlanMutation,
} from '../api/subscriptions.api';

const DEFAULT_FEATURE_KEYS = [
  'inbox.unified',
  'orders.cod_verification',
  'courier.booking',
  'analytics.standard',
  'api.webhooks',
  'portal.custom_sla',
] as const;

export function PlansCatalogView() {
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const permissions = new Set<PermissionKey>(
    (meQuery.data?.data.permissions ?? []).map((p) => p.key),
  );
  const canManage = permissions.has('subscriptions.plans.manage');

  const plansQuery = useGetPlansQuery({ limit: 50 });
  const [createPlan, { isLoading: isCreating }] = useCreatePlanMutation();
  const [updatePlan, { isLoading: isUpdating }] = useUpdatePlanMutation();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<PlanDto | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [monthlyPriceBdt, setMonthlyPriceBdt] = useState('5000');
  const [overagePerOrderBdt, setOveragePerOrderBdt] = useState('15');
  const [ordersQuota, setOrdersQuota] = useState('500');
  const [conversationsQuota, setConversationsQuota] = useState('2500');
  const [callsQuota, setCallsQuota] = useState('500');
  const [isActive, setIsActive] = useState(true);
  const [enabledFeatures, setEnabledFeatures] = useState<Record<string, boolean>>({
    'inbox.unified': true,
    'orders.cod_verification': true,
    'courier.booking': true,
    'analytics.standard': false,
    'api.webhooks': false,
    'portal.custom_sla': false,
  });

  const plans = plansQuery.data?.data ?? [];
  const parsedErr = parseRtkError(plansQuery.error);

  const openCreate = () => {
    setEditingPlan(null);
    setFormError(null);
    setCode('');
    setName('');
    setDescription('');
    setMonthlyPriceBdt('5000');
    setOveragePerOrderBdt('15');
    setOrdersQuota('500');
    setConversationsQuota('2500');
    setCallsQuota('500');
    setIsActive(true);
    setEnabledFeatures({
      'inbox.unified': true,
      'orders.cod_verification': true,
      'courier.booking': true,
      'analytics.standard': false,
      'api.webhooks': false,
      'portal.custom_sla': false,
    });
    setDialogOpen(true);
  };

  const openEdit = (plan: PlanDto) => {
    setEditingPlan(plan);
    setFormError(null);
    setCode(plan.code);
    setName(plan.name);
    setDescription(plan.description ?? '');
    setMonthlyPriceBdt((plan.monthlyPriceMinor / 100).toFixed(2).replace(/\.00$/, ''));
    setOveragePerOrderBdt((plan.overagePerOrderMinor / 100).toFixed(2).replace(/\.00$/, ''));
    setOrdersQuota(String(plan.includedOrdersQuota));
    setConversationsQuota(String(plan.includedConversationsQuota));
    setCallsQuota(String(plan.includedCallsQuota));
    setIsActive(plan.isActive);

    const nextMap: Record<string, boolean> = {};
    for (const k of DEFAULT_FEATURE_KEYS) {
      nextMap[k] = false;
    }
    for (const f of plan.features) {
      nextMap[f.featureKey] = f.isEnabled;
    }
    setEnabledFeatures(nextMap);
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const monthlyPriceMinor = tryParseBdtToMinor(monthlyPriceBdt);
    const overagePerOrderMinor = tryParseBdtToMinor(overagePerOrderBdt);
    if (monthlyPriceMinor === null || overagePerOrderMinor === null) {
      setFormError('Monthly price and overage fee must be valid BDT numbers.');
      return;
    }

    const featuresPayload = Object.entries(enabledFeatures).map(([featureKey, enabled]) => ({
      featureKey,
      isEnabled: enabled,
      limitValue: null,
    }));

    if (editingPlan) {
      const parsed = UpdatePlanSchema.safeParse({
        name,
        description: description.trim() || null,
        monthlyPriceMinor,
        includedOrdersQuota: Number(ordersQuota),
        includedConversationsQuota: Number(conversationsQuota),
        includedCallsQuota: Number(callsQuota),
        overagePerOrderMinor,
        isActive,
        features: featuresPayload,
      });
      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? 'Invalid plan fields.');
        return;
      }

      try {
        await updatePlan({ planId: editingPlan.id, body: parsed.data }).unwrap();
        setDialogOpen(false);
      } catch (err) {
        setFormError(parseRtkError(err)?.message ?? 'Failed to update subscription plan.');
      }
      return;
    }

    const parsed = CreatePlanSchema.safeParse({
      code,
      name,
      description: description.trim() || undefined,
      monthlyPriceMinor,
      includedOrdersQuota: Number(ordersQuota),
      includedConversationsQuota: Number(conversationsQuota),
      includedCallsQuota: Number(callsQuota),
      overagePerOrderMinor,
      isActive,
      features: featuresPayload,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid plan fields.');
      return;
    }

    try {
      await createPlan(parsed.data).unwrap();
      setDialogOpen(false);
    } catch (err) {
      setFormError(parseRtkError(err)?.message ?? 'Failed to create subscription plan.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Subscription Plan Catalog"
        description="Configure Operix BD monthly tiers in BDT, included quotas, overage rates, and entitlement flags."
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link href="/app/subscriptions">Client Subscriptions</Link>
            </Button>
            <PermissionGate allowed={canManage}>
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Plan</span>
              </Button>
            </PermissionGate>
          </div>
        }
      />

      <StateBoundary
        isLoading={plansQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void plansQuery.refetch()}
        isEmpty={!plansQuery.isLoading && plans.length === 0}
        emptyTitle="No plans configured"
        emptyDescription="Create your first BDT subscription tier before assigning clients."
      >
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => (
            <Card key={plan.id} className="flex flex-col justify-between">
              <div>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <CardTitle className="flex items-center gap-1.5 text-base">
                        <Package className="h-4 w-4 text-primary" aria-hidden="true" />
                        <span>{plan.name}</span>
                      </CardTitle>
                      <CardDescription className="font-mono text-[11px]">
                        {plan.code}
                      </CardDescription>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <StatusBadge status={plan.isActive ? 'ACTIVE' : 'ARCHIVED'} />
                      {plan.isIllustrativeSeed ? (
                        <Badge tone="info" className="text-[10px]">
                          Seed Reference
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 text-xs">
                  <div>
                    <p className="text-xl font-semibold tracking-tight tabular-nums text-foreground">
                      {formatMoney(plan.monthlyPriceMinor, locale)}
                      <span className="text-xs font-normal text-muted-foreground"> / month</span>
                    </p>
                    {plan.description ? (
                      <p className="mt-1 text-muted-foreground">{plan.description}</p>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl border-0 bg-muted/45 p-3">
                    <div>
                      <p className="text-[10px] text-muted-foreground">Included Orders</p>
                      <p className="font-mono font-medium tabular-nums text-foreground">
                        {plan.includedOrdersQuota.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">Conversations</p>
                      <p className="font-mono font-medium tabular-nums text-foreground">
                        {plan.includedConversationsQuota.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">COD Calls</p>
                      <p className="font-mono font-medium tabular-nums text-foreground">
                        {plan.includedCallsQuota.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">Order Overage</p>
                      <p className="font-mono font-medium tabular-nums text-foreground">
                        {formatMoney(plan.overagePerOrderMinor, locale)}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-muted-foreground">Entitlements</p>
                    <div className="space-y-1">
                      {plan.features.map((feat) => (
                        <div
                          key={feat.id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="flex items-center gap-1.5 font-mono text-foreground">
                            {feat.isEnabled ? (
                              <Check className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                            ) : (
                              <X className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                            )}
                            {feat.featureKey}
                          </span>
                          {feat.limitValue !== null ? (
                            <span className="text-muted-foreground">limit: {feat.limitValue}</span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </div>

              <PermissionGate allowed={canManage}>
                <CardFooter className="pt-3">
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => openEdit(plan)}
                  >
                    <Edit3 className="h-3 w-3" aria-hidden="true" />
                    <span>Edit Pricing & Quotas</span>
                  </Button>
                </CardFooter>
              </PermissionGate>
            </Card>
          ))}
        </div>
      </StateBoundary>

      <Sheet open={dialogOpen} onOpenChange={setDialogOpen}>
        <SheetContent side="right" className="max-w-lg">
          <SheetHeader>
            <SheetTitle>
              {editingPlan ? `Edit Plan: ${editingPlan.code}` : 'Create Subscription Plan'}
            </SheetTitle>
            <SheetDescription>
              All BDT pricing fields are parsed cleanly into paisa minor integers.
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="plan-code">Plan Code</Label>
                  <Input
                    id="plan-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="GROWTH_BD"
                    disabled={Boolean(editingPlan)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="plan-name">Plan Name</Label>
                  <Input
                    id="plan-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Growth Seller"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="plan-desc">Description</Label>
                <Textarea
                  id="plan-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Includes unified F-commerce inbox, COD call confirmation, and Steadfast/Pathao dispatch."
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="plan-price">Monthly Fee (BDT)</Label>
                  <Input
                    id="plan-price"
                    value={monthlyPriceBdt}
                    onChange={(e) => setMonthlyPriceBdt(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="plan-overage">Overage / Order (BDT)</Label>
                  <Input
                    id="plan-overage"
                    value={overagePerOrderBdt}
                    onChange={(e) => setOveragePerOrderBdt(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="plan-orders">Orders Quota</Label>
                  <Input
                    id="plan-orders"
                    type="number"
                    min={0}
                    value={ordersQuota}
                    onChange={(e) => setOrdersQuota(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="plan-conv">Conversations Quota</Label>
                  <Input
                    id="plan-conv"
                    type="number"
                    min={0}
                    value={conversationsQuota}
                    onChange={(e) => setConversationsQuota(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="plan-calls">COD Calls Quota</Label>
                  <Input
                    id="plan-calls"
                    type="number"
                    min={0}
                    value={callsQuota}
                    onChange={(e) => setCallsQuota(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-xl border-0 bg-muted/45 p-3">
                <p className="text-xs font-medium text-foreground">Module Feature Entitlements</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {Object.keys(enabledFeatures).map((featureKey) => (
                    <Label
                      key={featureKey}
                      className="flex cursor-pointer items-center justify-between gap-2 text-[11px] font-normal"
                    >
                      <span className="font-mono text-foreground">{featureKey}</span>
                      <Switch
                        checked={Boolean(enabledFeatures[featureKey])}
                        onCheckedChange={(checked) =>
                          setEnabledFeatures((prev) => ({
                            ...prev,
                            [featureKey]: Boolean(checked),
                          }))
                        }
                      />
                    </Label>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border/35 px-3 py-2">
                <Label htmlFor="plan-active" className="text-xs">
                  Plan Available for New Subscriptions
                </Label>
                <Switch
                  id="plan-active"
                  checked={isActive}
                  onCheckedChange={(checked) => setIsActive(Boolean(checked))}
                />
              </div>

              {formError ? <p className="text-xs text-rose-700">{formError}</p> : null}
            </SheetBody>

            <SheetFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isCreating || isUpdating}>
                {isCreating || isUpdating
                  ? 'Saving...'
                  : editingPlan
                    ? 'Save Plan Changes'
                    : 'Create Plan'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
