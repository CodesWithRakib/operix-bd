'use client';

import { useState, type FormEvent } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useAdjustVariantStockMutation } from '../api/catalog.api';

interface StockAdjustModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  target: {
    productId: string;
    variantId: string;
    sku: string;
    productName: string;
    currentStock: number;
  } | null;
}

export function StockAdjustModal({
  open,
  onOpenChange,
  tenantId,
  target,
}: StockAdjustModalProps) {
  const [delta, setDelta] = useState('5');
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [adjustStock, state] = useAdjustVariantStockMutation();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!target) return;
    setErrorMsg(null);

    const parsedDelta = Number.parseInt(delta, 10);
    if (!Number.isInteger(parsedDelta) || parsedDelta === 0) {
      setErrorMsg('Quantity delta must be a non-zero integer.');
      return;
    }

    try {
      await adjustStock({
        tenantId,
        productId: target.productId,
        variantId: target.variantId,
        body: {
          quantityDelta: parsedDelta,
          reason: reason.trim(),
        },
      }).unwrap();
      setReason('');
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Failed to adjust stock.');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust Variant Stock</DialogTitle>
          <DialogDescription>
            {target
              ? `${target.productName} · SKU ${target.sku} (Current stock: ${target.currentStock})`
              : 'Record reasoned stock adjustment in immutable ledger.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          {errorMsg ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {errorMsg}
            </div>
          ) : null}

          <FormField label="Quantity Delta (use negative to deduct)" htmlFor="stock-delta">
            <Input
              id="stock-delta"
              type="number"
              required
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
            />
          </FormField>

          <FormField label="Audit Reason (min 5 characters)" htmlFor="stock-reason">
            <Textarea
              id="stock-reason"
              rows={2}
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Damaged piece removed from Mirpur warehouse shelf"
            />
          </FormField>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={state.isLoading || !target}>
              {state.isLoading ? 'Saving...' : 'Apply Adjustment'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
