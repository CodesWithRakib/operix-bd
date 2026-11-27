'use client';

import { useState } from 'react';
import { GitMerge } from 'lucide-react';
import { type CustomerDetailDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetCustomersQuery, useMergeCustomerMutation } from '../api/customers.api';

interface MergeCustomerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  targetCustomer: CustomerDetailDto;
  onMerged?: (updated: CustomerDetailDto) => void;
}

export function MergeCustomerDialog({
  open,
  onOpenChange,
  tenantId,
  targetCustomer,
  onMerged,
}: MergeCustomerDialogProps) {
  const [search, setSearch] = useState('');
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const candidatesQuery = useGetCustomersQuery(
    {
      tenantId,
      search: search.trim() || undefined,
      limit: 25,
    },
    { skip: !open || !tenantId },
  );
  const [mergeCustomer, { isLoading }] = useMergeCustomerMutation();

  const candidates = (candidatesQuery.data?.data ?? []).filter(
    (c) => c.id !== targetCustomer.id,
  );
  const selectedCandidate = candidates.find((c) => c.id === selectedSourceId) ?? null;

  const handleMerge = async () => {
    if (!selectedSourceId) {
      setErrorMsg('Select the duplicate customer profile to merge into this record.');
      return;
    }
    setErrorMsg(null);
    try {
      const res = await mergeCustomer({
        tenantId,
        targetCustomerId: targetCustomer.id,
        body: { sourceCustomerId: selectedSourceId },
      }).unwrap();
      setSelectedSourceId('');
      onOpenChange(false);
      onMerged?.(res.data);
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Failed to merge duplicate customer.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitMerge className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Merge Duplicate Customer</span>
          </DialogTitle>
          <DialogDescription>
            All linked social identities, orders, and notes from the selected duplicate profile
            move atomically into <strong>{targetCustomer.displayName}</strong>.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="merge-search-customer">Search duplicate profile (name or phone)</Label>
            <Input
              id="merge-search-customer"
              placeholder="Search duplicate name or 01XXXXXXXXX..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="max-h-56 divide-y divide-border/35 overflow-y-auto rounded-xl border border-border/35 bg-muted/25">
            {candidatesQuery.isLoading ? (
              <p className="p-3 text-xs text-muted-foreground">Loading candidate profiles...</p>
            ) : candidates.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">
                No sibling customer profiles found matching this filter.
              </p>
            ) : (
              candidates.map((candidate) => {
                const isSelected = selectedSourceId === candidate.id;
                return (
                  <Button
                    key={candidate.id}
                    type="button"
                    variant="ghost"
                    onClick={() => setSelectedSourceId(candidate.id)}
                    className={`h-auto w-full justify-between gap-3 rounded-none px-3 py-2 text-left text-xs font-normal whitespace-normal ${
                      isSelected ? 'bg-primary/10 hover:bg-primary/15' : 'hover:bg-muted/50'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate font-medium text-foreground">{candidate.displayName}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {candidate.phoneMasked ?? 'No phone'} • {candidate.totalOrdersCount} orders
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1">
                      {candidate.channels.map((ch) => (
                        <Badge key={ch} tone="info" className="text-[10px]">
                          {ch}
                        </Badge>
                      ))}
                    </div>
                  </Button>
                );
              })
            )}
          </div>

          {selectedCandidate ? (
            <div className="rounded-xl bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
              Merging <strong>{selectedCandidate.displayName}</strong> into{' '}
              <strong>{targetCustomer.displayName}</strong> will deactivate the duplicate record
              permanently and record an audit trail entry.
            </div>
          ) : null}

          {errorMsg ? <p className="text-xs text-rose-700">{errorMsg}</p> : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isLoading || !selectedSourceId}
            onClick={() => void handleMerge()}
          >
            {isLoading ? 'Merging...' : 'Merge Into This Profile'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
