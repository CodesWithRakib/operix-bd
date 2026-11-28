'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import {
  ArrowLeft,
  Edit3,
  Eye,
  EyeOff,
  GitMerge,
  Link2,
  Lock,
  MessageSquare,
  ShoppingBag,
  ShieldCheck,
} from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  LinkCustomerIdentitySchema,
  UpdateCustomerSchema,
  type ChannelType,
  type PermissionKey,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PageHeader,
  PermissionGate,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetCustomerDetailQuery,
  useLinkCustomerIdentityMutation,
  useUpdateCustomerMutation,
} from '../api/customers.api';
import { MergeCustomerDialog } from './MergeCustomerDialog';

export function CustomerDetailView({ customerId }: { customerId: string }) {
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const tenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  const permissions = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canUpdate = permissions.has('customers.update');

  const [revealPii, setRevealPii] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [district, setDistrict] = useState('');
  const [area, setArea] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [notes, setNotes] = useState('');

  const [idChannel, setIdChannel] = useState<ChannelType>('MESSENGER');
  const [idExternalUserId, setIdExternalUserId] = useState('');
  const [idDisplayName, setIdDisplayName] = useState('');

  const detailQuery = useGetCustomerDetailQuery(
    { tenantId, customerId, revealPii },
    { skip: !tenantId },
  );
  const [updateCustomer, { isLoading: isSaving }] = useUpdateCustomerMutation();
  const [linkIdentity, { isLoading: isLinking }] = useLinkCustomerIdentityMutation();

  const customer = detailQuery.data?.data;
  const parsedErr = parseRtkError(detailQuery.error);

  const openEditModal = () => {
    if (!customer) return;
    setFormError(null);
    setDisplayName(customer.displayName);
    setPhone(customer.phone ?? '');
    setEmail(customer.email ?? '');
    setDistrict(customer.defaultDistrict ?? '');
    setArea(customer.defaultArea ?? '');
    setAddressLine(customer.addressLine ?? '');
    setNotes(customer.notes ?? '');
    setEditOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || !customer) return;
    setFormError(null);

    const parsed = UpdateCustomerSchema.safeParse({
      displayName,
      phone: phone.trim() ? phone.trim() : undefined,
      email: email.trim() ? email.trim() : undefined,
      district: district.trim() || null,
      area: area.trim() || null,
      addressLine: addressLine.trim() || null,
      notes: notes.trim() || null,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid profile update fields.');
      return;
    }

    try {
      await updateCustomer({ tenantId, customerId: customer.id, body: parsed.data }).unwrap();
      setEditOpen(false);
    } catch (err) {
      setFormError(parseRtkError(err)?.message ?? 'Failed to update customer profile.');
    }
  };

  const handleLinkIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || !customer) return;
    setFormError(null);

    const parsed = LinkCustomerIdentitySchema.safeParse({
      channel: idChannel,
      externalUserId: idExternalUserId,
      displayName: idDisplayName.trim() || undefined,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid channel identity.');
      return;
    }

    try {
      await linkIdentity({ tenantId, customerId: customer.id, body: parsed.data }).unwrap();
      setLinkOpen(false);
      setIdExternalUserId('');
      setIdDisplayName('');
    } catch (err) {
      setFormError(parseRtkError(err)?.message ?? 'Failed to link external identity.');
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/app/operations/customers"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Customers</span>
        </Link>
      </div>

      <StateBoundary
        isLoading={detailQuery.isLoading || !tenantId}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr?.message ?? null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void detailQuery.refetch()}
      >
        {customer ? (
          <>
            <PageHeader
              title={customer.displayName}
              description={`Customer 360 profile • Created ${formatDhakaDateTime(customer.createdAt, locale)}`}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  {customer.canRevealPii ? (
                    <Button
                      size="sm"
                      variant={revealPii ? 'secondary' : 'outline'}
                      onClick={() => setRevealPii((v) => !v)}
                    >
                      {revealPii ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hide PII</span>
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reveal Unmasked PII</span>
                        </>
                      )}
                    </Button>
                  ) : null}

                  <PermissionGate allowed={canUpdate}>
                    <Button size="sm" variant="outline" onClick={openEditModal}>
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setFormError(null);
                        setMergeOpen(true);
                      }}
                    >
                      <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Merge Duplicate</span>
                    </Button>
                  </PermissionGate>
                </div>
              }
            />

            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader className="flex flex-row items-center justify-between space-y-0">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>Encrypted Contact & Address</span>
                  </CardTitle>
                  <Badge tone={customer.piiUnmasked ? 'warning' : 'neutral'}>
                    {customer.piiUnmasked ? 'Unmasked (Audited)' : 'Masked'}
                  </Badge>
                </CardHeader>
                <CardContent className="grid gap-3 text-xs sm:grid-cols-2">
                  <div className="rounded-xl bg-muted/45 p-3">
                    <p className="text-[11px] text-muted-foreground">Mobile Phone</p>
                    <p className="mt-0.5 font-mono text-sm font-medium text-foreground">
                      {customer.piiUnmasked
                        ? customer.phone ?? 'Not provided'
                        : customer.phoneMasked ?? 'Not provided'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-muted/45 p-3">
                    <p className="text-[11px] text-muted-foreground">Email Address</p>
                    <p className="mt-0.5 font-mono text-sm font-medium text-foreground">
                      {customer.piiUnmasked
                        ? customer.email ?? 'Not provided'
                        : customer.emailMasked ?? 'Not provided'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-muted/45 p-3 sm:col-span-2">
                    <p className="text-[11px] text-muted-foreground">Default Delivery Address</p>
                    <p className="mt-0.5 text-sm text-foreground">
                      {customer.piiUnmasked
                        ? customer.addressLine ?? customer.addressMasked ?? 'No address stored'
                        : customer.addressMasked ?? 'No address stored'}
                    </p>
                    {!customer.canRevealPii ? (
                      <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        <span>PERM-031 permission required to decrypt full PII</span>
                      </p>
                    ) : null}
                  </div>
                  {customer.notes ? (
                    <div className="rounded-xl bg-muted/45 p-3 sm:col-span-2">
                      <p className="text-[11px] text-muted-foreground">Agent Notes</p>
                      <p className="mt-1 whitespace-pre-line text-xs text-foreground">
                        {customer.notes}
                      </p>
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ShoppingBag className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>Order & COD Risk Counters</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex items-center justify-between rounded-xl bg-muted/45 px-3 py-2">
                    <span className="text-muted-foreground">Total Orders</span>
                    <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                      {customer.totalOrdersCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-muted/45 px-3 py-2">
                    <span className="text-muted-foreground">Returned / RTO Count</span>
                    <Badge tone={customer.rtoCount > 0 ? 'warning' : 'success'}>
                      {customer.rtoCount}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Order timeline and inbox thread attachments unlock cleanly when Phase 06 &
                    Phase 09 modules connect.
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Linked Channel Identities ({customer.identities.length})</span>
                </CardTitle>
                <PermissionGate allowed={canUpdate}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setFormError(null);
                      setLinkOpen(true);
                    }}
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Link Identity</span>
                  </Button>
                </PermissionGate>
              </CardHeader>
              <CardContent>
                {customer.identities.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No social or live chat identities linked yet.
                  </p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {customer.identities.map((idItem) => (
                      <div
                        key={idItem.id}
                        className="rounded-xl bg-muted/45 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone="info">{idItem.channel}</Badge>
                          <span className="text-[11px] text-muted-foreground">
                            {formatDhakaDateTime(idItem.createdAt, locale)}
                          </span>
                        </div>
                        <p className="mt-2 font-medium text-foreground">
                          {idItem.displayName ?? 'Unnamed handle'}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                          {idItem.externalUserId}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <MergeCustomerDialog
              open={mergeOpen}
              onOpenChange={setMergeOpen}
              tenantId={tenantId}
              targetCustomer={customer}
            />

            <Sheet open={editOpen} onOpenChange={setEditOpen}>
              <SheetContent side="right">
                <SheetHeader>
                  <SheetTitle>Update Customer Profile</SheetTitle>
                  <SheetDescription>
                    Leave phone/email/address fields blank unless updating encrypted values.
                  </SheetDescription>
                </SheetHeader>
                <form onSubmit={(e) => void handleSaveEdit(e)} className="flex flex-1 flex-col">
                  <SheetBody className="space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="edit-cust-name">Display Name</Label>
                      <Input
                        id="edit-cust-name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="edit-cust-phone">Replace BD Mobile (Optional)</Label>
                        <Input
                          id="edit-cust-phone"
                          placeholder={customer.phoneMasked ?? '017XXXXXXXX'}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit-cust-email">Replace Email (Optional)</Label>
                        <Input
                          id="edit-cust-email"
                          type="email"
                          placeholder={customer.emailMasked ?? 'buyer@example.com'}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="edit-cust-district">District</Label>
                        <Input
                          id="edit-cust-district"
                          value={district}
                          onChange={(e) => setDistrict(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit-cust-area">Area</Label>
                        <Input
                          id="edit-cust-area"
                          value={area}
                          onChange={(e) => setArea(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edit-cust-addr">Replace Full Address (Optional)</Label>
                      <Textarea
                        id="edit-cust-addr"
                        rows={2}
                        placeholder={customer.addressMasked ?? 'Full street address'}
                        value={addressLine}
                        onChange={(e) => setAddressLine(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edit-cust-notes">Notes</Label>
                      <Textarea
                        id="edit-cust-notes"
                        rows={2}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    </div>

                    {formError ? <p className="text-xs text-rose-700">{formError}</p> : null}
                  </SheetBody>

                  <SheetFooter>
                    <Button type="button" variant="outline" size="sm" onClick={() => setEditOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={isSaving}>
                      {isSaving ? 'Saving...' : 'Save Changes'}
                    </Button>
                  </SheetFooter>
                </form>
              </SheetContent>
            </Sheet>

            <Sheet open={linkOpen} onOpenChange={setLinkOpen}>
              <SheetContent side="right">
                <SheetHeader>
                  <SheetTitle>Link Channel Identity</SheetTitle>
                  <SheetDescription>
                    Bind an external Messenger, Instagram, WhatsApp, or Web Chat user ID to this
                    customer.
                  </SheetDescription>
                </SheetHeader>
                <form onSubmit={(e) => void handleLinkIdentity(e)} className="flex flex-1 flex-col">
                  <SheetBody className="space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="link-id-channel">Channel</Label>
                      <SelectField
                        id="link-id-channel"
                        value={idChannel}
                        onValueChange={(v) => setIdChannel(v as ChannelType)}
                        options={[
                          { value: 'MESSENGER', label: 'Facebook Messenger' },
                          { value: 'INSTAGRAM', label: 'Instagram DM' },
                          { value: 'WHATSAPP', label: 'WhatsApp Business' },
                          { value: 'WEBSITE_CHAT', label: 'Website Live Chat' },
                        ]}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="link-id-ext">External User ID</Label>
                      <Input
                        id="link-id-ext"
                        value={idExternalUserId}
                        onChange={(e) => setIdExternalUserId(e.target.value)}
                        placeholder="psid_... / igsid_..."
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="link-id-name">Display Name (Optional)</Label>
                      <Input
                        id="link-id-name"
                        value={idDisplayName}
                        onChange={(e) => setIdDisplayName(e.target.value)}
                        placeholder="@buyer.handle"
                      />
                    </div>

                    {formError ? <p className="text-xs text-rose-700">{formError}</p> : null}
                  </SheetBody>

                  <SheetFooter>
                    <Button type="button" variant="outline" size="sm" onClick={() => setLinkOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={isLinking}>
                      {isLinking ? 'Linking...' : 'Link Identity'}
                    </Button>
                  </SheetFooter>
                </form>
              </SheetContent>
            </Sheet>
          </>
        ) : null}
      </StateBoundary>
    </div>
  );
}
