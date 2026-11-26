import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import {
  formatBdtMinor,
  validateFutureCallbackTimestamp,
  type VerificationTaskDto,
} from '@operix/contracts';
import { makeStore } from '../../../store';
import { AdvisoryRiskBanner } from './AdvisoryRiskBanner';
import { CallWorkspacePanel } from './CallWorkspacePanel';
import { CallbackModalFormContent } from './CallbackDatetimeModal';
import { ClientScriptCard } from './ClientScriptCard';
import { sortVerificationQueueDueFirst } from './VerificationQueueView';

function makeTask(overrides: Partial<VerificationTaskDto> = {}): VerificationTaskDto {
  return {
    id: 'vt-1',
    tenantId: 't-1',
    orderId: 'ord-1',
    orderNumber: 'OPX-2026-000001',
    orderStatus: 'PENDING_VERIFICATION',
    customerId: 'cust-1',
    customerDisplayName: 'Tanvir Ahmed',
    phoneMasked: '+88018****2211',
    phone: '+8801819002211',
    district: 'Dhaka',
    area: 'Mirpur 10',
    addressLine: 'Mirpur 10',
    codCollectibleMinor: 172000,
    totalMinor: 172000,
    currency: 'BDT',
    brandName: 'Dhaka Style Hub',
    deliveryPolicyText: 'Inside Dhaka 24-48h',
    refundPolicyText: null,
    assignedUserId: 'usr-1',
    assignedUserName: 'Nusrat Jahan',
    status: 'PENDING',
    attemptCount: 1,
    maxAttempts: 3,
    advisoryRiskFlags: [
      {
        code: 'PRIOR_RTO_HISTORY',
        severity: 'ATTENTION',
        label: 'Previous RTO parcel history',
        evidence: '1 previous RTO parcel(s) recorded on customer profile',
      },
    ],
    nextCallbackAt: null,
    isCallbackDue: false,
    completedAt: null,
    items: [
      {
        id: 'oi-1',
        productNameSnapshot: 'Premium Cotton Eid Punjabi',
        variantNameSnapshot: 'Ivory / Size L',
        skuSnapshot: 'PNJ-IVR-L',
        unitPriceMinor: 165000,
        quantity: 1,
        lineTotalMinor: 165000,
      },
    ],
    attempts: [
      {
        id: 'att-1',
        verificationTaskId: 'vt-1',
        orderId: 'ord-1',
        actorUserId: 'usr-1',
        actorUserName: 'Nusrat Jahan',
        outcome: 'NO_ANSWER',
        notes: 'Phone rang twice',
        durationSeconds: 18,
        createdAt: '2026-11-26T08:00:00.000Z',
      },
    ],
    callbacks: [],
    createdAt: '2026-11-26T07:50:00.000Z',
    updatedAt: '2026-11-26T08:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 10 COD Verification UI (TEST-029)', () => {
  it('sorts due callbacks ahead of newer regular tasks and blocks past callback timestamps', () => {
    const regularOld = makeTask({
      id: 'vt-old',
      orderNumber: 'OPX-2026-000001',
      isCallbackDue: false,
      nextCallbackAt: null,
      createdAt: '2026-11-26T07:00:00.000Z',
    });
    const dueCallback = makeTask({
      id: 'vt-due',
      orderNumber: 'OPX-2026-000002',
      status: 'CALLBACK_SCHEDULED',
      isCallbackDue: true,
      nextCallbackAt: '2026-11-26T07:30:00.000Z',
      createdAt: '2026-11-26T07:15:00.000Z',
    });

    const sorted = sortVerificationQueueDueFirst([regularOld, dueCallback]);
    expect(sorted.map((t) => t.id)).toEqual(['vt-due', 'vt-old']);

    expect(() =>
      validateFutureCallbackTimestamp(new Date(Date.now() - 60_000).toISOString()),
    ).toThrow(/future/i);

    const modalHtml = renderToStaticMarkup(
      <CallbackModalFormContent
        isSubmitting={false}
        onCancel={() => undefined}
        onConfirm={async () => undefined}
      />,
    );
    expect(modalHtml).toContain('Schedule Callback');
    expect(modalHtml).toContain('datetime-local');
  });

  it('renders factual advisory notes without fraud labels, call script, and CallWorkspacePanel outcomes', () => {
    const task = makeTask({ isCallbackDue: true });
    const bannerHtml = renderToStaticMarkup(
      <AdvisoryRiskBanner flags={task.advisoryRiskFlags} />,
    );
    expect(bannerHtml).toContain('Previous RTO parcel history');
    expect(bannerHtml.toLowerCase()).not.toContain('fraud');
    expect(bannerHtml.toLowerCase()).not.toContain('scammer');

    const scriptHtml = renderToStaticMarkup(<ClientScriptCard task={task} />);
    expect(scriptHtml).toContain('Dhaka Style Hub');
    expect(scriptHtml).toContain('OPX-2026-000001');
    expect(scriptHtml).toContain(formatBdtMinor(172000, 'bn'));

    const store = makeStore();
    const workspaceHtml = renderToStaticMarkup(
      <Provider store={store}>
        <CallWorkspacePanel
          task={task}
          tenantId="t-1"
          agents={[]}
          canAssign
          canLogAttempt
        />
      </Provider>,
    );
    expect(workspaceHtml).toContain('Confirm (Ready to Ship)');
    expect(workspaceHtml).toContain('Callback Requested');
    expect(workspaceHtml).toContain('No Answer');
    expect(workspaceHtml).toContain('Wrong Number (Hold)');
    expect(workspaceHtml).toContain('NO ANSWER');
    expect(workspaceHtml).toContain('+8801819002211');
  });
});
