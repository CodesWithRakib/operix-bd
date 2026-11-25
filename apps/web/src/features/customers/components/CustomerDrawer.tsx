'use client';

import { useState } from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertTriangle, Plus } from 'lucide-react';
import {
  CreateCustomerSchema,
  type ChannelType,
  type CreateCustomerDto,
} from '@operix/contracts';
import {
  Button,
  Checkbox,
  Input,
  Label,
  NativeSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useCreateCustomerMutation } from '../api/customers.api';

interface CustomerDrawerProps {
  tenantId: string;
  onCreated?: (customerId: string) => void;
}

export function CustomerDrawer({ tenantId, onCreated }: CustomerDrawerProps) {
  const [open, setOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [includeIdentity, setIncludeIdentity] = useState(false);
  const [identityChannel, setIdentityChannel] = useState<ChannelType>('MESSENGER');
  const [identityExternalId, setIdentityExternalId] = useState('');
  const [identityDisplayName, setIdentityDisplayName] = useState('');
  const [duplicateCustomerId, setDuplicateCustomerId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [createCustomer, { isLoading }] = useCreateCustomerMutation();

  const form = useForm<CreateCustomerDto>({
    resolver: zodResolver(CreateCustomerSchema) as never,
    defaultValues: {
      displayName: '',
      phone: '',
      email: '',
      district: 'Dhaka',
      area: '',
      addressLine: '',
      notes: '',
    },
  });

  const handleSubmit = async (values: CreateCustomerDto) => {
    setSubmitError(null);
    setDuplicateCustomerId(null);

    const payload: CreateCustomerDto = {
      ...values,
      phone: values.phone?.trim() || undefined,
      email: values.email?.trim() || undefined,
      district: values.district?.trim() || undefined,
      area: values.area?.trim() || undefined,
      addressLine: values.addressLine?.trim() || undefined,
      notes: values.notes?.trim() || undefined,
      ...(includeIdentity && identityExternalId.trim()
        ? {
            identity: {
              channel: identityChannel,
              externalUserId: identityExternalId.trim(),
              displayName: identityDisplayName.trim() || undefined,
            },
          }
        : {}),
    };

    try {
      const res = await createCustomer({ tenantId, body: payload, idempotencyKey }).unwrap();
      setOpen(false);
      form.reset();
      setIncludeIdentity(false);
      setIdentityExternalId('');
      setIdentityDisplayName('');
      setIdempotencyKey(crypto.randomUUID());
      onCreated?.(res.data.id);
    } catch (err: unknown) {
      const parsed = parseRtkError(err);
      const rawErr = err as {
        data?: { error?: { details?: { existingCustomerId?: string } } };
      };
      const conflictId = rawErr?.data?.error?.details?.existingCustomerId;
      if (parsed?.status === 409 && conflictId) {
        setDuplicateCustomerId(conflictId);
      }
      setSubmitError(parsed?.message ?? 'Failed to create customer profile.');
      setIdempotencyKey(crypto.randomUUID());
    }
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="sm">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Customer</span>
        </Button>
      </SheetTrigger>

      <SheetContent side="right" className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Create Customer Profile</SheetTitle>
          <SheetDescription>
            Phone, email, and street address are encrypted at rest with AES-256-GCM and indexed
            by tenant-scoped HMAC.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-1 flex-col gap-3 p-4">
          <div className="space-y-1">
            <Label htmlFor="cust-display-name">Full Name</Label>
            <Input
              id="cust-display-name"
              placeholder="e.g. Farhana Akter"
              {...form.register('displayName')}
            />
            {form.formState.errors.displayName ? (
              <p className="text-[11px] text-rose-700">{form.formState.errors.displayName.message}</p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="cust-phone">BD Mobile (Optional)</Label>
              <Input
                id="cust-phone"
                placeholder="01715-223344"
                {...form.register('phone')}
              />
              {form.formState.errors.phone ? (
                <p className="text-[11px] text-rose-700">{form.formState.errors.phone.message}</p>
              ) : null}
            </div>
            <div className="space-y-1">
              <Label htmlFor="cust-email">Email (Optional)</Label>
              <Input
                id="cust-email"
                type="email"
                placeholder="buyer@example.com"
                {...form.register('email')}
              />
              {form.formState.errors.email ? (
                <p className="text-[11px] text-rose-700">{form.formState.errors.email.message}</p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="cust-district">District</Label>
              <Input id="cust-district" placeholder="Dhaka" {...form.register('district')} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cust-area">Area / Thana</Label>
              <Input id="cust-area" placeholder="Banani" {...form.register('area')} />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="cust-address">Street Address (Encrypted)</Label>
            <Textarea
              id="cust-address"
              rows={2}
              placeholder="House 24, Road 11, Block F..."
              {...form.register('addressLine')}
            />
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-muted/25 p-3">
            <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-foreground">
              <span>Link Channel Identity (Optional)</span>
              <Checkbox
                checked={includeIdentity}
                onCheckedChange={(checked) => setIncludeIdentity(Boolean(checked))}
              />
            </label>
            {includeIdentity ? (
              <div className="grid gap-2 pt-1">
                <NativeSelect
                  value={identityChannel}
                  onChange={(e) => setIdentityChannel(e.target.value as ChannelType)}
                >
                  <option value="MESSENGER">Facebook Messenger</option>
                  <option value="INSTAGRAM">Instagram DM</option>
                  <option value="WHATSAPP">WhatsApp Business</option>
                  <option value="WEBSITE_CHAT">Website Live Chat</option>
                </NativeSelect>
                <Input
                  placeholder="External User ID (PSID / IGSID / WA ID)"
                  value={identityExternalId}
                  onChange={(e) => setIdentityExternalId(e.target.value)}
                />
                <Input
                  placeholder="Channel Handle / Display Name"
                  value={identityDisplayName}
                  onChange={(e) => setIdentityDisplayName(e.target.value)}
                />
              </div>
            ) : null}
          </div>

          <div className="space-y-1">
            <Label htmlFor="cust-notes">CRM Notes</Label>
            <Textarea
              id="cust-notes"
              rows={2}
              placeholder="Delivery preferences or COD history notes..."
              {...form.register('notes')}
            />
          </div>

          {submitError ? (
            <div className="space-y-1.5 rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 text-xs text-rose-800">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
              {duplicateCustomerId ? (
                <Link
                  href={`/app/operations/customers/${duplicateCustomerId}`}
                  onClick={() => setOpen(false)}
                  className="inline-block font-medium text-primary hover:underline"
                >
                  Open Existing Customer Profile →
                </Link>
              ) : null}
            </div>
          ) : null}

          <SheetFooter className="mt-auto px-0 pt-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isLoading}>
              {isLoading ? 'Saving...' : 'Create Customer'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
