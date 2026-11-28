'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { Rocket } from 'lucide-react';
import { useLocale } from 'next-intl';
import type { SupportedLocale } from '@operix/config';
import { ConvertLeadSchema, type ConvertLeadDto, type LeadDetailDto } from '@operix/contracts';
import {
  Button,
  Input,
  Label,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatMoney } from '../../../lib/money';
import { useGetPlansQuery } from '../../subscriptions/api/subscriptions.api';
import { useConvertLeadMutation } from '../api/crm.api';

function toSlugCandidate(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function ConvertToClientDialog({ lead }: { lead: LeadDetailDto }) {
  const router = useRouter();
  const locale = useLocale() as SupportedLocale;
  const [open, setOpen] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const plansQuery = useGetPlansQuery({ activeOnly: true });
  const [convertLead, { isLoading }] = useConvertLeadMutation();
  const plans = plansQuery.data?.data ?? [];

  const form = useForm<ConvertLeadDto>({
    resolver: zodResolver(ConvertLeadSchema) as never,
    defaultValues: {
      tenantName: lead.businessName,
      slug: toSlugCandidate(lead.businessName),
      planId: plans[0]?.id ?? '',
      ownerEmail: lead.email ?? '',
      ownerFullName: lead.ownerName,
      timezone: 'Asia/Dhaka',
      locale: 'bn',
    },
  });

  const canConvert = lead.stage === 'WON' && !lead.convertedTenantId;

  const onSubmit = async (values: ConvertLeadDto) => {
    setErrorMsg(null);
    try {
      const res = await convertLead({
        leadId: lead.id,
        body: values,
        idempotencyKey,
      }).unwrap();
      setOpen(false);
      router.push(`/app/clients/${res.data.tenantId}/onboarding`);
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Unable to convert lead.');
    }
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="sm" disabled={!canConvert}>
          <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{lead.convertedTenantId ? 'Already Converted' : 'Convert to Client'}</span>
        </Button>
      </SheetTrigger>

      <SheetContent side="right" className="max-w-lg">
        <SheetHeader>
          <SheetTitle>Convert WON Lead to Client Organization</SheetTitle>
          <SheetDescription>
            Atomically provisions tenant workspace, starter onboarding checklist, 14-day trial subscription, and Client Owner invitation.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-1 flex-col">
          <SheetBody className="space-y-3">
            {errorMsg ? (
              <div className="rounded-xl border-0 bg-rose-50/80 px-3 py-2 text-xs text-rose-700">
                {errorMsg}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="conv-tenant-name">Tenant Name</Label>
                <Input id="conv-tenant-name" {...form.register('tenantName')} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="conv-slug">URL Slug</Label>
                <Input id="conv-slug" {...form.register('slug')} className="font-mono text-xs" />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="conv-owner-name">Client Owner Name</Label>
                <Input id="conv-owner-name" {...form.register('ownerFullName')} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="conv-owner-email">Owner Invite Email</Label>
                <Input id="conv-owner-email" type="email" {...form.register('ownerEmail')} />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="conv-plan">Initial Plan</Label>
                <Controller
                  control={form.control}
                  name="planId"
                  render={({ field }) => (
                    <SelectField
                      id="conv-plan"
                      value={field.value ?? ''}
                      onValueChange={field.onChange}
                      placeholder="Select plan..."
                      options={plans.map((p) => ({
                        value: p.id,
                        label: `${p.name} (${formatMoney(p.monthlyPriceMinor, locale)}/mo)`,
                      }))}
                    />
                  )}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="conv-locale">Default Locale</Label>
                <Controller
                  control={form.control}
                  name="locale"
                  render={({ field }) => (
                    <SelectField
                      id="conv-locale"
                      value={field.value ?? 'bn'}
                      onValueChange={field.onChange}
                      options={[
                        { value: 'bn', label: 'Bangla (bn)' },
                        { value: 'en', label: 'English (en)' },
                      ]}
                    />
                  )}
                />
              </div>
            </div>
          </SheetBody>

          <SheetFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isLoading}>
              {isLoading ? 'Provisioning...' : 'Provision Client Tenant'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
