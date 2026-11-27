'use client';

import { useState } from 'react';
import { ClipboardCheck, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ConsentSubjectType, ConsentType } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useCreateConsentMutation, useGetConsentsQuery } from '../api/security.api';

export function ConsentLedgerPanel({ tenantId }: { tenantId?: string }) {
  const tWs = useTranslations('workspace');
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canReadAudit = permSet.has('security.audit.read');

  const [subjectFilter, setSubjectFilter] = useState<'ALL' | ConsentSubjectType>('ALL');
  const [consentFilter, setConsentFilter] = useState<'ALL' | ConsentType>('ALL');

  const [subjectType, setSubjectType] = useState<ConsentSubjectType>('CUSTOMER');
  const [subjectId, setSubjectId] = useState('');
  const [consentType, setConsentType] = useState<ConsentType>('WHATSAPP_OPT_IN');
  const [decision, setDecision] = useState<'GRANT' | 'REVOKE'>('GRANT');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const consentsQuery = useGetConsentsQuery(
    {
      tenantId,
      page: 1,
      limit: 30,
      subjectType: subjectFilter === 'ALL' ? undefined : subjectFilter,
      consentType: consentFilter === 'ALL' ? undefined : consentFilter,
    },
    { skip: !canReadAudit },
  );

  const [createConsent, { isLoading: isSubmitting }] = useCreateConsentMutation();

  const handleRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmedSubject = subjectId.trim();
    if (!trimmedSubject) {
      setFeedback({ type: 'err', text: 'Subject UUID is required.' });
      return;
    }
    try {
      await createConsent({
        tenantId,
        body: {
          subjectType,
          subjectId: trimmedSubject,
          consentType,
          granted: decision === 'GRANT',
          evidenceRef: evidenceRef.trim() ? evidenceRef.trim() : null,
        },
      }).unwrap();
      setSubjectId('');
      setEvidenceRef('');
      setFeedback({
        type: 'ok',
        text: 'Consent ledger event appended cleanly.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to record consent entry.',
      });
    }
  };

  if (!canReadAudit) {
    return (
      <Card className="border-border/60 shadow-none">
        <CardContent className="flex items-center gap-2 py-5 text-xs text-muted-foreground">
          <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
          <span>Requires `security.audit.read` permission to view the consent ledger.</span>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="border-border/60 shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ClipboardCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Append {tWs('consentLedgerTitle')}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {feedback ? (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                  : 'border-rose-200 bg-rose-50/70 text-rose-700'
              }`}
            >
              {feedback.text}
            </div>
          ) : null}

          <form onSubmit={handleRecord} className="grid gap-3 md:grid-cols-12 md:items-end">
            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="consent-subject-type">Subject</Label>
              <Select
                value={subjectType}
                onValueChange={(v) => setSubjectType(v as ConsentSubjectType)}
              >
                <SelectTrigger id="consent-subject-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CUSTOMER">CUSTOMER</SelectItem>
                  <SelectItem value="CLIENT">CLIENT</SelectItem>
                  <SelectItem value="VISITOR">VISITOR</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 md:col-span-3">
              <Label htmlFor="consent-subject-id">Subject UUID</Label>
              <Input
                id="consent-subject-id"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                placeholder="00000000-0000-0000-0000-..."
              />
            </div>

            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="consent-type">Consent Type</Label>
              <Select
                value={consentType}
                onValueChange={(v) => setConsentType(v as ConsentType)}
              >
                <SelectTrigger id="consent-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="WHATSAPP_OPT_IN">WHATSAPP_OPT_IN</SelectItem>
                  <SelectItem value="SMS_OPT_IN">SMS_OPT_IN</SelectItem>
                  <SelectItem value="WIDGET_COOKIES">WIDGET_COOKIES</SelectItem>
                  <SelectItem value="TESTIMONIAL">TESTIMONIAL</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="consent-decision">Decision</Label>
              <Select
                value={decision}
                onValueChange={(v) => setDecision(v as 'GRANT' | 'REVOKE')}
              >
                <SelectTrigger id="consent-decision">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="GRANT">Granted</SelectItem>
                  <SelectItem value="REVOKE">Revoked</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="consent-evidence">Evidence Ref</Label>
              <Input
                id="consent-evidence"
                value={evidenceRef}
                onChange={(e) => setEvidenceRef(e.target.value)}
                placeholder="msg_id / url"
              />
            </div>

            <div className="md:col-span-1">
              <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting ? '...' : 'Log'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-border/60 shadow-none">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3 sm:flex-row">
          <CardTitle className="text-sm">Append-Only Consent Events</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={subjectFilter}
              onValueChange={(v) => setSubjectFilter(v as 'ALL' | ConsentSubjectType)}
            >
              <SelectTrigger aria-label="Filter by subject type" className="h-8 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Subjects</SelectItem>
                <SelectItem value="CUSTOMER">Customer</SelectItem>
                <SelectItem value="CLIENT">Client</SelectItem>
                <SelectItem value="VISITOR">Visitor</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={consentFilter}
              onValueChange={(v) => setConsentFilter(v as 'ALL' | ConsentType)}
            >
              <SelectTrigger aria-label="Filter by consent type" className="h-8 w-44 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Consent Types</SelectItem>
                <SelectItem value="WHATSAPP_OPT_IN">WHATSAPP_OPT_IN</SelectItem>
                <SelectItem value="SMS_OPT_IN">SMS_OPT_IN</SelectItem>
                <SelectItem value="WIDGET_COOKIES">WIDGET_COOKIES</SelectItem>
                <SelectItem value="TESTIMONIAL">TESTIMONIAL</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          <StateBoundary
            isLoading={consentsQuery.isLoading}
            errorMessage={parseRtkError(consentsQuery.error)?.message}
            onRetry={() => void consentsQuery.refetch()}
            isEmpty={(consentsQuery.data?.data.length ?? 0) === 0}
            emptyTitle="No consent records logged"
            emptyDescription="Opt-ins and revocations for WhatsApp, SMS, cookies, and testimonials are retained immutably."
          >
            <div className="divide-y divide-border/60 rounded-lg border border-border/60">
              {consentsQuery.data?.data.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={row.granted ? 'success' : 'danger'}>
                        {row.granted ? 'GRANTED' : 'REVOKED'}
                      </Badge>
                      <Badge tone="info">{row.consentType}</Badge>
                      <span className="font-medium text-foreground">{row.subjectType}</span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                        {row.subjectId}
                      </code>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Evidence: {row.evidenceRef ?? 'System recorded'} • Recorded:{' '}
                      {formatDhakaDateTime(row.recordedAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </StateBoundary>
        </CardContent>
      </Card>
    </div>
  );
}
