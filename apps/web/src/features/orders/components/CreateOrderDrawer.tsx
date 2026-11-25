'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import {
  calculateOrderPricing,
  formatBdtMinor,
  parseBdtStringToMinor,
  type PaymentMethod,
} from '@operix/contracts';
import {
  Badge,
  Button,
  FormField,
  Input,
  NativeSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetProductsQuery } from '../../catalog/api/catalog.api';
import { useGetCustomersQuery } from '../../customers/api/customers.api';
import { useCreateOrderMutation } from '../api/orders.api';

interface LineDraft {
  productVariantId: string;
  quantity: string;
}

interface CreateOrderDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  presetCustomer?: {
    id: string;
    displayName: string;
    defaultDistrict?: string | null;
    defaultArea?: string | null;
  } | null;
  sourceConversationId?: string | null;
  onCreated?: (orderId: string) => void;
}

export function CreateOrderDrawer({
  open,
  onOpenChange,
  tenantId,
  presetCustomer,
  sourceConversationId,
  onCreated,
}: CreateOrderDrawerProps) {
  const [customerId, setCustomerId] = useState(presetCustomer?.id ?? '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('COD');
  const [recipientName, setRecipientName] = useState(presetCustomer?.displayName ?? '');
  const [phone, setPhone] = useState('');
  const [district, setDistrict] = useState(presetCustomer?.defaultDistrict ?? 'Dhaka');
  const [area, setArea] = useState(presetCustomer?.defaultArea ?? 'Dhanmondi');
  const [addressLine, setAddressLine] = useState('');
  const [discountBdt, setDiscountBdt] = useState('0');
  const [deliveryFeeBdt, setDeliveryFeeBdt] = useState('70');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([{ productVariantId: '', quantity: '1' }]);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const customersQuery = useGetCustomersQuery(
    { tenantId, page: 1, limit: 50 },
    { skip: !open || !tenantId || Boolean(presetCustomer) },
  );
  const productsQuery = useGetProductsQuery(
    { tenantId, page: 1, limit: 50, isActive: true },
    { skip: !open || !tenantId },
  );

  const [createOrder, createState] = useCreateOrderMutation();

  const variantOptions = useMemo(() => {
    const out: Array<{
      id: string;
      label: string;
      sku: string;
      sellingPriceMinor: number;
      stockQuantity: number;
    }> = [];
    for (const p of productsQuery.data?.data ?? []) {
      for (const v of p.variants) {
        if (!v.isActive) continue;
        out.push({
          id: v.id,
          label: `${p.name} — ${v.variantName} (${v.sku}) · ${formatBdtMinor(v.sellingPriceMinor, 'en')} · Stock: ${v.stockQuantity}`,
          sku: v.sku,
          sellingPriceMinor: v.sellingPriceMinor,
          stockQuantity: v.stockQuantity,
        });
      }
    }
    return out;
  }, [productsQuery.data?.data]);

  const variantById = useMemo(
    () => new Map(variantOptions.map((v) => [v.id, v])),
    [variantOptions],
  );

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setDuplicateNotice(null);
    setConfirmDuplicate(false);
    if (presetCustomer) {
      setCustomerId(presetCustomer.id);
      setRecipientName(presetCustomer.displayName);
      if (presetCustomer.defaultDistrict) setDistrict(presetCustomer.defaultDistrict);
      if (presetCustomer.defaultArea) setArea(presetCustomer.defaultArea);
    } else if (!customerId && customersQuery.data?.data?.[0]) {
      setCustomerId(customersQuery.data.data[0].id);
      setRecipientName(customersQuery.data.data[0].displayName);
    }
  }, [open, presetCustomer, customersQuery.data?.data, customerId]);

  useEffect(() => {
    if (open && lines[0] && !lines[0].productVariantId && variantOptions[0]) {
      setLines([{ productVariantId: variantOptions[0].id, quantity: '1' }]);
    }
  }, [open, lines, variantOptions]);

  const previewPricing = useMemo(() => {
    try {
      const validLines = lines
        .map((l) => {
          const variant = variantById.get(l.productVariantId);
          const qty = Number.parseInt(l.quantity, 10);
          if (!variant || !Number.isInteger(qty) || qty <= 0) return null;
          return {
            productVariantId: variant.id,
            unitPriceMinor: variant.sellingPriceMinor,
            quantity: qty,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (validLines.length === 0) return null;
      const discountMinor = discountBdt.trim() ? parseBdtStringToMinor(discountBdt) : 0;
      const deliveryFeeMinor = deliveryFeeBdt.trim() ? parseBdtStringToMinor(deliveryFeeBdt) : 0;
      return calculateOrderPricing({
        items: validLines,
        discountMinor,
        deliveryFeeMinor,
        paymentMethod,
      });
    } catch {
      return null;
    }
  }, [lines, variantById, discountBdt, deliveryFeeBdt, paymentMethod]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    try {
      const parsedItems = lines
        .filter((l) => l.productVariantId)
        .map((l) => ({
          productVariantId: l.productVariantId,
          quantity: Math.max(1, Number.parseInt(l.quantity || '1', 10)),
        }));

      if (parsedItems.length === 0) {
        setFormError('Select at least one SKU variant.');
        return;
      }

      const discountMinor = discountBdt.trim() ? parseBdtStringToMinor(discountBdt) : 0;
      const deliveryFeeMinor = deliveryFeeBdt.trim() ? parseBdtStringToMinor(deliveryFeeBdt) : 0;

      const res = await createOrder({
        tenantId,
        body: {
          customerId,
          sourceConversationId: sourceConversationId ?? undefined,
          paymentMethod,
          items: parsedItems,
          shippingAddress: {
            recipientName: recipientName.trim(),
            phone: phone.trim(),
            district: district.trim(),
            area: area.trim(),
            addressLine: addressLine.trim(),
          },
          discountMinor,
          deliveryFeeMinor,
          notes: notes.trim() || undefined,
          confirmDuplicate,
        },
      }).unwrap();

      onOpenChange(false);
      onCreated?.(res.data.id);
    } catch (err) {
      const parsed = parseRtkError(err);
      if (parsed?.message.includes('DUPLICATE_ORDER_WARNING')) {
        setDuplicateNotice(parsed.message);
        setConfirmDuplicate(true);
      } else {
        setFormError(parsed?.message ?? 'Unable to create order.');
      }
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="max-w-xl overflow-y-auto p-0">
        <SheetHeader>
          <SheetTitle>Create Order</SheetTitle>
          <SheetDescription>
            {sourceConversationId
              ? 'Linked directly to the active Inbox thread; server computes authoritative BDT poysha totals and reserves stock.'
              : 'Server calculates authoritative BDT totals and locks variant stock atomically.'}
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          {formError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {formError}
            </div>
          ) : null}

          {duplicateNotice ? (
            <div className="space-y-1.5 rounded-lg border border-amber-400/70 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>24h Duplicate Order Detected</span>
              </p>
              <p>{duplicateNotice}</p>
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={confirmDuplicate}
                  onChange={(e) => setConfirmDuplicate(e.target.checked)}
                />
                <span>Confirm creating duplicate order anyway</span>
              </label>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Customer" htmlFor="ord-customer">
              {presetCustomer ? (
                <Input id="ord-customer" value={presetCustomer.displayName} disabled />
              ) : (
                <NativeSelect
                  id="ord-customer"
                  required
                  value={customerId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setCustomerId(nextId);
                    const c = customersQuery.data?.data.find((x) => x.id === nextId);
                    if (c) {
                      setRecipientName(c.displayName);
                      if (c.defaultDistrict) setDistrict(c.defaultDistrict);
                      if (c.defaultArea) setArea(c.defaultArea);
                    }
                  }}
                >
                  {(customersQuery.data?.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName} ({c.phoneMasked ?? 'no phone'})
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>

            <FormField label="Payment Method" htmlFor="ord-payment">
              <NativeSelect
                id="ord-payment"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              >
                <option value="COD">Cash on Delivery (COD)</option>
                <option value="PREPAID_MFS">Prepaid bKash / Nagad</option>
                <option value="PREPAID_BANK">Prepaid Bank Transfer</option>
                <option value="PREPAID_CARD">Prepaid Card</option>
              </NativeSelect>
            </FormField>
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Order Items</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { productVariantId: variantOptions[0]?.id ?? '', quantity: '1' },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Item</span>
              </Button>
            </div>

            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-8">
                  <FormField label={idx === 0 ? 'SKU Variant' : undefined} htmlFor={`var-${idx}`}>
                    <NativeSelect
                      id={`var-${idx}`}
                      required
                      value={line.productVariantId}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, productVariantId: e.target.value } : row,
                          ),
                        )
                      }
                    >
                      {variantOptions.map((vo) => (
                        <option key={vo.id} value={vo.id}>
                          {vo.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                </div>
                <div className="col-span-3">
                  <FormField label={idx === 0 ? 'Qty' : undefined} htmlFor={`qty-${idx}`}>
                    <Input
                      id={`qty-${idx}`}
                      type="number"
                      min={1}
                      max={1000}
                      required
                      value={line.quantity}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, quantity: e.target.value } : row,
                          ),
                        )
                      }
                    />
                  </FormField>
                </div>
                <div className="col-span-1 pb-2 text-right">
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      aria-label={`Remove item ${idx + 1}`}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Recipient Name" htmlFor="ship-name">
              <Input
                id="ship-name"
                required
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
              />
            </FormField>
            <FormField label="BD Delivery Phone" htmlFor="ship-phone">
              <Input
                id="ship-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="017XXXXXXXX"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="District" htmlFor="ship-district">
              <Input
                id="ship-district"
                required
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
              />
            </FormField>
            <FormField label="Thana / Area" htmlFor="ship-area">
              <Input
                id="ship-area"
                required
                value={area}
                onChange={(e) => setArea(e.target.value)}
              />
            </FormField>
          </div>

          <FormField label="Street Address" htmlFor="ship-addr">
            <Input
              id="ship-addr"
              required
              minLength={3}
              value={addressLine}
              onChange={(e) => setAddressLine(e.target.value)}
              placeholder="House 14, Road 6, Dhanmondi"
            />
          </FormField>

          <div className="grid grid-cols-2 gap-3">
            <FormField label="Delivery Fee (BDT)" htmlFor="ord-fee">
              <Input
                id="ord-fee"
                required
                value={deliveryFeeBdt}
                onChange={(e) => setDeliveryFeeBdt(e.target.value)}
              />
            </FormField>
            <FormField label="Discount (BDT)" htmlFor="ord-disc">
              <Input
                id="ord-disc"
                value={discountBdt}
                onChange={(e) => setDiscountBdt(e.target.value)}
              />
            </FormField>
          </div>

          <FormField label="Order Notes" htmlFor="ord-notes">
            <Textarea
              id="ord-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Call before courier dispatch"
            />
          </FormField>

          {previewPricing ? (
            <div className="space-y-1 rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span>{formatBdtMinor(previewPricing.subtotalMinor, 'en')}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Discount</span>
                <span>- {formatBdtMinor(previewPricing.discountMinor, 'en')}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Delivery Fee</span>
                <span>+ {formatBdtMinor(previewPricing.deliveryFeeMinor, 'en')}</span>
              </div>
              <div className="flex justify-between border-t border-border/50 pt-1.5 font-semibold text-foreground">
                <span>Calculated Total</span>
                <div className="flex items-center gap-2">
                  <Badge tone={paymentMethod === 'COD' ? 'warning' : 'success'}>
                    {paymentMethod === 'COD'
                      ? `COD Collect ${formatBdtMinor(previewPricing.codCollectibleMinor, 'en')}`
                      : 'Prepaid'}
                  </Badge>
                  <span>{formatBdtMinor(previewPricing.totalMinor, 'en')}</span>
                </div>
              </div>
            </div>
          ) : null}

          <SheetFooter className="px-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={createState.isLoading || variantOptions.length === 0}>
              {createState.isLoading ? 'Creating Order...' : 'Submit Order'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
