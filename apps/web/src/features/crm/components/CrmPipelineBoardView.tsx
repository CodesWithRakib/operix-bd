'use client';

import { useState } from 'react';
import Link from 'next/link';
import { List } from 'lucide-react';
import {
  ALLOWED_LEAD_STAGE_TRANSITIONS,
  type LeadDto,
  type LeadStage,
} from '@operix/contracts';
import {
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  PageHeader,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetLeadsQuery, useUpdateLeadMutation } from '../api/crm.api';
import { CreateLeadSheet } from './CreateLeadSheet';

const PIPELINE_STAGES: readonly LeadStage[] = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'DEMO',
  'PROPOSAL',
  'NEGOTIATION',
  'WON',
  'LOST',
];

export function CrmPipelineBoardView() {
  const query = useGetLeadsQuery({ limit: 100 });
  const [updateLead, { isLoading: isMoving }] = useUpdateLeadMutation();
  const [lostTarget, setLostTarget] = useState<LeadDto | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  const leads = query.data?.data ?? [];
  const parsedErr = parseRtkError(query.error);

  const handleMove = async (lead: LeadDto, targetStage: LeadStage) => {
    setMoveError(null);
    if (lead.stage === targetStage) return;
    if (targetStage === 'LOST') {
      setLostTarget(lead);
      return;
    }
    try {
      await updateLead({ leadId: lead.id, body: { stage: targetStage } }).unwrap();
    } catch (err) {
      setMoveError(parseRtkError(err)?.message ?? 'Unable to move lead to stage.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales Pipeline Kanban"
        description="Track prospects across 8 sales stages; transition rules and lost reasons are enforced server-side."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/app/crm/leads">
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Table View</span>
              </Link>
            </Button>
            <CreateLeadSheet />
          </>
        }
      />

      {moveError ? (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {moveError}
        </div>
      ) : null}

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
      >
        <div className="grid gap-3 overflow-x-auto pb-2 md:grid-cols-4 xl:grid-cols-8">
          {PIPELINE_STAGES.map((stage) => {
            const stageLeads = leads.filter((l) => l.stage === stage);
            const totalOrders = stageLeads.reduce(
              (acc, l) => acc + (l.estimatedMonthlyOrders ?? 0),
              0,
            );

            return (
              <div
                key={stage}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const draggedId = e.dataTransfer.getData('text/plain');
                  const found = leads.find((l) => l.id === draggedId);
                  if (found) void handleMove(found, stage);
                }}
                className="flex min-w-[210px] flex-col gap-2 rounded-lg border border-border/60 bg-muted/30 p-2.5"
              >
                <div className="flex items-center justify-between border-b border-border/50 pb-2">
                  <StatusBadge status={stage} />
                  <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                    {stageLeads.length} ({totalOrders})
                  </span>
                </div>

                <div className="space-y-2">
                  {stageLeads.map((lead) => {
                    const nextOptions = ALLOWED_LEAD_STAGE_TRANSITIONS[lead.stage] ?? [];
                    return (
                      <Card
                        key={lead.id}
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData('text/plain', lead.id)}
                        className="cursor-grab border-border/70 active:cursor-grabbing"
                      >
                        <CardContent className="space-y-2 p-2.5 text-xs">
                          <Link
                            href={`/app/crm/leads/${lead.id}`}
                            className="block font-semibold text-foreground hover:text-primary hover:underline"
                          >
                            {lead.businessName}
                          </Link>
                          <p className="text-[11px] text-muted-foreground">
                            {lead.ownerName} • {lead.estimatedMonthlyOrders ?? 0} ord/mo
                          </p>
                          {nextOptions.length > 0 ? (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {nextOptions.slice(0, 2).map((next) => (
                                <Button
                                  key={next}
                                  size="sm"
                                  variant="outline"
                                  disabled={isMoving}
                                  className="h-6 px-1.5 text-[10px]"
                                  onClick={() => void handleMove(lead, next)}
                                >
                                  → {next}
                                </Button>
                              ))}
                            </div>
                          ) : null}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </StateBoundary>

      <ConfirmDialog
        open={Boolean(lostTarget)}
        onOpenChange={(o) => !o && setLostTarget(null)}
        title={`Mark "${lostTarget?.businessName ?? ''}" Lost`}
        description="Enter why this prospect moved to LOST."
        confirmLabel="Mark Lost"
        variant="destructive"
        requireReason
        reasonMinLength={3}
        isSubmitting={isMoving}
        onConfirm={async (reason) => {
          if (!lostTarget) return;
          await updateLead({ leadId: lostTarget.id, body: { stage: 'LOST', lostReason: reason } }).unwrap();
          setLostTarget(null);
        }}
      />
    </div>
  );
}
