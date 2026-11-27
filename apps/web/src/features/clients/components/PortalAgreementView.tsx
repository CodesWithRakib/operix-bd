'use client';

import { useState } from 'react';
import { CheckCircle2, FileCheck2 } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
  PageHeader,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useAcceptServiceAgreementMutation,
  useGetClientDetailQuery,
  usePutBusinessHoursMutation,
} from '../api/clients.api';

const AGREEMENT_VERSION = '1.0';
const AGREEMENT_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function PortalAgreementView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';

  const detailQuery = useGetClientDetailQuery(tenantId, { skip: !tenantId });
  const [acceptAgreement, { isLoading: isAccepting }] = useAcceptServiceAgreementMutation();
  const [putHours, { isLoading: isSavingHours }] = usePutBusinessHoursMutation();
  const [confirmedRead, setConfirmedRead] = useState(false);

  const detail = detailQuery.data?.data;
  const parsedErr = parseRtkError(detailQuery.error);

  const handleAccept = async () => {
    if (!tenantId) return;
    await acceptAgreement({
      tenantId,
      body: { version: AGREEMENT_VERSION, termsHash: AGREEMENT_SHA256 },
    }).unwrap();
  };

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parsedErr?.status === 403}
      errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      requestId={parsedErr?.requestId}
      onRetry={() => void detailQuery.refetch()}
      isEmpty={!detail}
    >
      {detail ? (
        <div className="space-y-4">
          <PageHeader
            title="Service Agreement & Operating Hours"
            description="Review and accept Operix BD's service agreement and manage operating hours (Asia/Dhaka)."
            actions={
              <StatusBadge
                status={detail.latestAgreement ? 'ACTIVE' : 'PENDING'}
                label={detail.latestAgreement ? `Accepted v${detail.latestAgreement.version}` : 'Pending Acceptance'}
              />
            }
          />

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Operix BD Managed Operations Service Agreement (v{AGREEMENT_VERSION})</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="rounded-xl border-0 bg-muted/45 p-3 leading-relaxed text-muted-foreground">
                Operix BD operates customer messaging inbox workflows, COD confirmation outreach, and courier shipment coordination strictly under seller-configured thresholds, Bangladesh PDPA privacy safeguards, and tenant data isolation controls.
              </div>

              {detail.latestAgreement ? (
                <div className="flex items-center gap-2 rounded-xl border-0 bg-emerald-50/80 px-3 py-2 text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Accepted v{detail.latestAgreement.version} on{' '}
                    {formatDhakaDateTime(detail.latestAgreement.acceptedAt)}
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="agree-terms-check"
                      checked={confirmedRead}
                      onCheckedChange={(c) => setConfirmedRead(Boolean(c))}
                    />
                    <Label htmlFor="agree-terms-check" className="cursor-pointer font-medium">
                      I accept the Operix BD Service Agreement v{AGREEMENT_VERSION} on behalf of {detail.tenant.name}.
                    </Label>
                  </div>
                  <Button
                    size="sm"
                    disabled={!confirmedRead || isAccepting}
                    onClick={() => void handleAccept()}
                  >
                    {isAccepting ? 'Recording...' : `Accept Agreement v${AGREEMENT_VERSION}`}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Operating Hours (Asia/Dhaka)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {detail.businessHours.map((h) => (
                <div
                  key={h.dayOfWeek}
                  className="flex items-center justify-between rounded-xl border border-border/35 px-3 py-2"
                >
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`agree-day-${h.dayOfWeek}`}
                      checked={h.isOpen}
                      disabled={isSavingHours}
                      onCheckedChange={(checked) => {
                        const next = detail.businessHours.map((d) =>
                          d.dayOfWeek === h.dayOfWeek ? { ...d, isOpen: Boolean(checked) } : d,
                        );
                        void putHours({
                          tenantId,
                          body: {
                            hours: next,
                            holidays: detail.holidays.map((hol) => ({
                              holidayDate: hol.holidayDate,
                              name: hol.name,
                            })),
                          },
                        });
                      }}
                    />
                    <Label htmlFor={`agree-day-${h.dayOfWeek}`} className="cursor-pointer font-medium">
                      {DAY_NAMES[h.dayOfWeek]}
                    </Label>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {h.isOpen ? `${h.openTime} – ${h.closeTime}` : 'Closed'}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </StateBoundary>
  );
}
