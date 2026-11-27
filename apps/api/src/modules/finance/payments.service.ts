import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_CURRENCY,
  NOTIFICATIONS_QUEUE,
  SUBSCRIPTION_BILLING_QUEUE,
} from '@operix/config';
import {
  computeInvoiceAdjustmentBalance,
  InvoiceStatusSchema,
  type AdjustmentDto,
  type InitiatePaymentDto,
  type PaymentDto,
  type PaymentProvider,
  type PaymentsQueryDto,
  type ReconcileManualPaymentDto,
  type VerifyPaymentRedirectDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { resolveStaffAccessibleTenantIds } from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  financialAdjustments,
  invoices,
  payments,
  securityEvents,
  subscriptions,
  tenants,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import { BkashAdapter } from '../../integrations/payments/bkash.adapter.js';
import { ManualPaymentAdapter } from '../../integrations/payments/manual.adapter.js';
import { NagadAdapter } from '../../integrations/payments/nagad.adapter.js';
import type {
  OnlinePaymentProvider,
  PaymentGatewayAdapter,
} from '../../integrations/payments/payment-gateway.interface.js';
import { SslcommerzAdapter } from '../../integrations/payments/sslcommerz.adapter.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(SslcommerzAdapter) private readonly sslcommerzAdapter: SslcommerzAdapter,
    @Inject(BkashAdapter) private readonly bkashAdapter: BkashAdapter,
    @Inject(NagadAdapter) private readonly nagadAdapter: NagadAdapter,
    @Inject(ManualPaymentAdapter) private readonly manualAdapter: ManualPaymentAdapter,
  ) {}

  private resolveOnlineAdapter(provider: OnlinePaymentProvider): PaymentGatewayAdapter {
    if (provider === 'SSLCOMMERZ') return this.sslcommerzAdapter;
    if (provider === 'BKASH') return this.bkashAdapter;
    return this.nagadAdapter;
  }

  private async toPaymentDto(
    row: typeof payments.$inferSelect,
    extra?: { tenantName?: string | null; invoiceNumber?: string | null },
  ): Promise<PaymentDto> {
    return {
      id: row.id,
      tenantId: row.tenantId,
      tenantName: extra?.tenantName ?? null,
      invoiceId: row.invoiceId,
      invoiceNumber: extra?.invoiceNumber ?? null,
      provider: row.provider as PaymentProvider,
      providerReference: row.providerReference,
      amountMinor: Number(row.amountMinor),
      currency: row.currency,
      status: row.status,
      proofObjectKey: row.proofObjectKey,
      proofDownloadUrl: row.proofObjectKey
        ? await this.storageService.createSignedDownloadUrl(row.proofObjectKey)
        : null,
      reconciledBy: row.reconciledBy,
      reconciledAt: row.reconciledAt ? row.reconciledAt.toISOString() : null,
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      rawMetadata: row.rawMetadata ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listPayments(
    principal: AuthenticatedPrincipal,
    tenantContextId: string | null,
    query: PaymentsQueryDto,
  ): Promise<PaginatedResult<PaymentDto>> {
    const offset = (query.page - 1) * query.limit;

    if (!principal.isPlatformStaff) {
      const effectiveTenantId = tenantContextId ?? principal.activeTenantId;
      if (!effectiveTenantId) {
        throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
      }
      return this.tenantDb.withTenant(effectiveTenantId, async (tx) => {
        const filters: SQL[] = [eq(payments.tenantId, effectiveTenantId)];
        if (query.invoiceId) filters.push(eq(payments.invoiceId, query.invoiceId));
        if (query.status) filters.push(eq(payments.status, query.status));
        const pattern = buildSearchPattern(query.search);
        if (pattern) {
          filters.push(
            or(
              ilike(payments.providerReference, pattern),
              ilike(invoices.invoiceNumber, pattern),
              ilike(tenants.name, pattern),
            )!,
          );
        }
        const whereClause = and(...filters);

        const [countRow] = await tx
          .select({ total: sql<number>`COUNT(*)::int` })
          .from(payments)
          .innerJoin(tenants, eq(tenants.id, payments.tenantId))
          .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
          .where(whereClause);
        const total = countRow?.total ?? 0;

        const orderExprs = resolveSortOrder(
          {
            amountMinor: payments.amountMinor,
            status: payments.status,
            provider: payments.provider,
            paidAt: payments.paidAt,
            createdAt: payments.createdAt,
            invoiceNumber: invoices.invoiceNumber,
            tenantName: tenants.name,
          },
          query.sortBy,
          query.sortOrder,
          desc(payments.createdAt),
        );

        const rows = await tx
          .select({
            pay: payments,
            tenantName: tenants.name,
            invoiceNumber: invoices.invoiceNumber,
          })
          .from(payments)
          .innerJoin(tenants, eq(tenants.id, payments.tenantId))
          .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
          .where(whereClause)
          .orderBy(...orderExprs)
          .limit(query.limit)
          .offset(offset);

        const data = await Promise.all(
          rows.map((r) =>
            this.toPaymentDto(r.pay, {
              tenantName: r.tenantName,
              invoiceNumber: r.invoiceNumber,
            }),
          ),
        );
        return new PaginatedResult(data, {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
        });
      });
    }

    const isGlobal = principal.globalPermissions.get('billing.payments.read') === 'GLOBAL';
    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters = [];
      const targetTenantId = query.tenantId ?? (!isGlobal ? tenantContextId : null);
      if (targetTenantId) {
        filters.push(eq(payments.tenantId, targetTenantId));
      } else if (!isGlobal) {
        const ids = Array.from(await resolveStaffAccessibleTenantIds(tx, principal.userId));
        if (ids.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          });
        }
        filters.push(inArray(payments.tenantId, ids));
      }
      if (query.invoiceId) filters.push(eq(payments.invoiceId, query.invoiceId));
      if (query.status) filters.push(eq(payments.status, query.status));
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(payments.providerReference, pattern),
            ilike(invoices.invoiceNumber, pattern),
            ilike(tenants.name, pattern),
          )!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(payments)
        .innerJoin(tenants, eq(tenants.id, payments.tenantId))
        .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          amountMinor: payments.amountMinor,
          status: payments.status,
          provider: payments.provider,
          paidAt: payments.paidAt,
          createdAt: payments.createdAt,
          invoiceNumber: invoices.invoiceNumber,
          tenantName: tenants.name,
        },
        query.sortBy,
        query.sortOrder,
        desc(payments.createdAt),
      );

      const rows = await tx
        .select({
          pay: payments,
          tenantName: tenants.name,
          invoiceNumber: invoices.invoiceNumber,
        })
        .from(payments)
        .innerJoin(tenants, eq(tenants.id, payments.tenantId))
        .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const data = await Promise.all(
        rows.map((r) =>
          this.toPaymentDto(r.pay, {
            tenantName: r.tenantName,
            invoiceNumber: r.invoiceNumber,
          }),
        ),
      );
      return new PaginatedResult(data, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      });
    });
  }

  async initiatePayment(params: {
    principal: AuthenticatedPrincipal;
    tenantContextId: string | null;
    invoiceId: string;
    dto: InitiatePaymentDto;
    ipAddress: string | null;
  }): Promise<{
    paymentId: string;
    provider: OnlinePaymentProvider;
    providerReference: string;
    gatewayUrl: string;
    simulated: boolean;
  }> {
    const { principal, tenantContextId, invoiceId, dto, ipAddress } = params;

    const resolveTx = async (tx: OperixTx) => {
      const [row] = await tx
        .select({ inv: invoices, tenantName: tenants.name })
        .from(invoices)
        .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
        .where(eq(invoices.id, invoiceId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Invoice not found.');
      }
      if (!['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'].includes(row.inv.status)) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Invoice ${row.inv.invoiceNumber} in status ${row.inv.status} is not payable.`,
        );
      }

      const adjRows = await tx
        .select()
        .from(financialAdjustments)
        .where(eq(financialAdjustments.invoiceId, invoiceId));
      const bal = computeInvoiceAdjustmentBalance({
        totalMinor: Number(row.inv.totalMinor),
        amountPaidMinor: Number(row.inv.amountPaidMinor),
        adjustments: adjRows.map((a) => ({
          adjustmentType: a.adjustmentType as AdjustmentDto['adjustmentType'],
          amountMinor: Number(a.amountMinor),
        })),
        currentStatus: row.inv.status,
      });

      if (bal.balanceDueMinor <= 0) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Invoice already has zero balance due.',
        );
      }

      return { inv: row.inv, tenantName: row.tenantName, balanceDueMinor: bal.balanceDueMinor };
    };

    const target = !principal.isPlatformStaff
      ? await this.tenantDb.withTenant(tenantContextId ?? principal.activeTenantId ?? '', resolveTx)
      : await this.tenantDb.withSystemBypass(resolveTx);

    const tranId = `OPX-PAY-${target.inv.invoiceNumber}-${randomBytes(4).toString('hex').toUpperCase()}`;
    const portalBase = this.envService.env.PORTAL_URL.replace(/\/+$/, '');
    const apiBase = this.envService.env.API_PUBLIC_URL.replace(/\/+$/, '');
    const successUrl = dto.returnUrl ?? `${portalBase}/portal/invoices?invoiceId=${target.inv.id}`;

    const adapter = this.resolveOnlineAdapter(dto.provider);
    const session = await adapter.initSession({
      invoiceId: target.inv.id,
      invoiceNumber: target.inv.invoiceNumber,
      tenantId: target.inv.tenantId,
      tenantName: target.tenantName,
      amountMinor: target.balanceDueMinor,
      currency: target.inv.currency || DEFAULT_CURRENCY,
      tranId,
      successUrl,
      failUrl: `${portalBase}/portal/invoices?paymentStatus=failed&invoiceId=${target.inv.id}`,
      cancelUrl: `${portalBase}/portal/invoices?paymentStatus=cancelled&invoiceId=${target.inv.id}`,
      ipnUrl: `${apiBase}/api/v1/payments/webhooks/${dto.provider.toLowerCase()}`,
      customerName: principal.fullName || target.tenantName,
      customerEmail: principal.email,
      customerPhone: '+8801700000000',
    });

    const paymentId = await this.tenantDb.withTenant(target.inv.tenantId, async (tx) => {
      const [created] = await tx
        .insert(payments)
        .values({
          tenantId: target.inv.tenantId,
          invoiceId: target.inv.id,
          provider: dto.provider,
          providerReference: session.providerReference,
          amountMinor: target.balanceDueMinor,
          currency: target.inv.currency || DEFAULT_CURRENCY,
          status: 'PENDING',
          rawMetadata: {
            ...session.rawResponse,
            gatewayUrl: session.gatewayUrl,
            simulated: session.simulated,
          },
        })
        .returning({ id: payments.id });
      if (!created) throw new Error('Failed inserting pending payment');

      await this.auditService.record(tx, {
        tenantId: target.inv.tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.payment_initiated',
        entityType: 'payment',
        entityId: created.id,
        afterData: {
          invoiceId: target.inv.id,
          provider: dto.provider,
          providerReference: session.providerReference,
          amountMinor: target.balanceDueMinor,
        },
        ipAddress,
      });

      return created.id;
    });

    return {
      paymentId,
      provider: dto.provider,
      providerReference: session.providerReference,
      gatewayUrl: session.gatewayUrl,
      simulated: session.simulated,
    };
  }

  async handleGatewayWebhook(params: {
    providerParam: string;
    payload: Record<string, unknown>;
    ipAddress: string | null;
  }): Promise<{
    received: boolean;
    idempotent: boolean;
    paymentId: string;
    status: string;
    invoiceStatus: string;
  }> {
    const providerUpper = params.providerParam.trim().toUpperCase();
    if (providerUpper !== 'SSLCOMMERZ' && providerUpper !== 'BKASH' && providerUpper !== 'NAGAD') {
      throw new DomainException(
        'VALIDATION_ERROR',
        `Unsupported payment gateway webhook provider: ${params.providerParam}`,
      );
    }

    const tranIdRaw = params.payload.tran_id ?? params.payload.providerReference;
    const valIdRaw = params.payload.val_id ?? params.payload.valId ?? params.payload.trxID;
    const tranId = typeof tranIdRaw === 'string' ? tranIdRaw.trim() : '';
    const valId = typeof valIdRaw === 'string' ? valIdRaw.trim() : '';

    if (!tranId) {
      throw new DomainException('VALIDATION_ERROR', 'Missing tran_id in payment webhook payload.');
    }

    return this.validateAndApplyPayment({
      provider: providerUpper,
      providerReference: tranId,
      valId,
      ipnPayload: params.payload,
      actorUserId: null,
      ipAddress: params.ipAddress,
    });
  }

  async verifyRedirectPayment(params: {
    principal: AuthenticatedPrincipal;
    tenantContextId: string | null;
    dto: VerifyPaymentRedirectDto;
    ipAddress: string | null;
  }) {
    const paymentRow = await this.tenantDb.withTenant(
      params.tenantContextId ?? params.principal.activeTenantId ?? '',
      async (tx) => {
        const [p] = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, params.dto.paymentId))
          .limit(1);
        if (!p) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Payment transaction not found.');
        }
        return p;
      },
    );

    const providerUpper = paymentRow.provider.toUpperCase();
    if (providerUpper !== 'SSLCOMMERZ' && providerUpper !== 'BKASH' && providerUpper !== 'NAGAD') {
      throw new DomainException(
        'INVALID_STATE_TRANSITION',
        'Manual payments must be verified through reconciliation.',
      );
    }

    return this.validateAndApplyPayment({
      provider: providerUpper,
      providerReference: params.dto.tranId ?? paymentRow.providerReference,
      valId: params.dto.valId ?? '',
      ipnPayload: {
        tran_id: params.dto.tranId ?? paymentRow.providerReference,
        val_id: params.dto.valId ?? '',
      },
      actorUserId: params.principal.userId,
      ipAddress: params.ipAddress,
    });
  }

  private async validateAndApplyPayment(params: {
    provider: OnlinePaymentProvider;
    providerReference: string;
    valId: string;
    ipnPayload: Record<string, unknown>;
    actorUserId: string | null;
    ipAddress: string | null;
  }): Promise<{
    received: boolean;
    idempotent: boolean;
    paymentId: string;
    status: string;
    invoiceStatus: string;
  }> {
    const existing = await this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select({
          pay: payments,
          invoiceStatus: invoices.status,
        })
        .from(payments)
        .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
        .where(
          and(
            eq(payments.provider, params.provider),
            eq(payments.providerReference, params.providerReference),
          ),
        )
        .limit(1);
      return row ?? null;
    });

    if (!existing) {
      throw new DomainException(
        'RESOURCE_NOT_FOUND',
        `No payment transaction found for ${params.provider}:${params.providerReference}.`,
      );
    }

    if (existing.pay.status === 'VALIDATED') {
      return {
        received: true,
        idempotent: true,
        paymentId: existing.pay.id,
        status: 'VALIDATED',
        invoiceStatus: existing.invoiceStatus,
      };
    }

    const adapter = this.resolveOnlineAdapter(params.provider);
    const validation = await adapter.validateTransaction({
      valId: params.valId,
      tranId: existing.pay.providerReference,
      expectedAmountMinor: Number(existing.pay.amountMinor),
      expectedCurrency: existing.pay.currency,
      ipnPayload: params.ipnPayload,
    });

    if (validation.outcome === 'UNKNOWN') {
      let reconcileOutboxId: string | null = null;
      await this.tenantDb.withSystemBypass(async (tx) => {
        await tx
          .update(payments)
          .set({
            status: 'UNKNOWN',
            rawMetadata: {
              ...(existing.pay.rawMetadata ?? {}),
              lastValidation: validation.rawResponse,
              mismatchReason: validation.mismatchReason ?? 'Gateway unreachable',
              valId: params.valId || null,
            },
            updatedAt: new Date(),
          })
          .where(eq(payments.id, existing.pay.id));

        reconcileOutboxId = await this.outboxService.writeInTx(tx, {
          tenantId: existing.pay.tenantId,
          aggregateType: 'payment',
          aggregateId: existing.pay.id,
          eventName: 'payment.reconcile',
          queueName: SUBSCRIPTION_BILLING_QUEUE,
          payload: {
            paymentId: existing.pay.id,
            provider: existing.pay.provider,
            providerReference: existing.pay.providerReference,
            valId: params.valId || null,
          },
        });
      });

      if (reconcileOutboxId) {
        await this.outboxService.notifyRelayBestEffort(reconcileOutboxId);
      }

      return {
        received: true,
        idempotent: false,
        paymentId: existing.pay.id,
        status: 'UNKNOWN',
        invoiceStatus: existing.invoiceStatus,
      };
    }

    if (validation.outcome === 'MISMATCH' || validation.outcome === 'FAILED') {
      await this.tenantDb.withSystemBypass(async (tx) => {
        await tx
          .update(payments)
          .set({
            status: 'FAILED',
            rawMetadata: {
              ...(existing.pay.rawMetadata ?? {}),
              validationOutcome: validation.outcome,
              mismatchReason: validation.mismatchReason ?? 'Rejected',
              validatorResponse: validation.rawResponse,
            },
            updatedAt: new Date(),
          })
          .where(eq(payments.id, existing.pay.id));

        await tx.insert(securityEvents).values({
          tenantId: existing.pay.tenantId,
          userId: params.actorUserId,
          eventType:
            validation.outcome === 'MISMATCH'
              ? 'PAYMENT_VALIDATION_MISMATCH'
              : 'PAYMENT_VALIDATION_FAILED',
          severity: validation.outcome === 'MISMATCH' ? 'HIGH' : 'MEDIUM',
          ipAddress: params.ipAddress,
          details: {
            paymentId: existing.pay.id,
            provider: existing.pay.provider,
            providerReference: existing.pay.providerReference,
            valId: params.valId,
            reason: validation.mismatchReason ?? null,
          },
        });
      });

      throw new DomainException(
        'PROVIDER_POLICY_REJECTED',
        validation.mismatchReason ?? 'Payment server-to-server validation failed.',
      );
    }

    let notifyOutboxId: string | null = null;
    const outcome = await this.tenantDb.withSystemBypass(async (tx) => {
      const invLockRes = await tx.execute(
        sql`SELECT id, tenant_id, subscription_id, status, total_minor, amount_paid_minor, invoice_number
            FROM invoices WHERE id = ${existing.pay.invoiceId} FOR UPDATE`,
      );
      const lockedInv = invLockRes.rows[0] as
        | {
            id: string;
            tenant_id: string;
            subscription_id: string | null;
            status: string;
            total_minor: string | number;
            amount_paid_minor: string | number;
            invoice_number: string;
          }
        | undefined;
      if (!lockedInv) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Target invoice not found.');
      }

      const payLockRes = await tx.execute(
        sql`SELECT id, status, amount_minor FROM payments WHERE id = ${existing.pay.id} FOR UPDATE`,
      );
      const lockedPay = payLockRes.rows[0] as
        | { id: string; status: string; amount_minor: string | number }
        | undefined;
      if (!lockedPay) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Payment transaction not found.');
      }

      if (lockedPay.status === 'VALIDATED') {
        return {
          idempotent: true,
          invoiceStatus: lockedInv.status,
        };
      }

      const now = new Date();
      const paidDelta = Number(lockedPay.amount_minor);
      const nextPaidMinor = Number(lockedInv.amount_paid_minor) + paidDelta;

      const adjRows = await tx
        .select()
        .from(financialAdjustments)
        .where(eq(financialAdjustments.invoiceId, lockedInv.id));
      const bal = computeInvoiceAdjustmentBalance({
        totalMinor: Number(lockedInv.total_minor),
        amountPaidMinor: nextPaidMinor,
        adjustments: adjRows.map((a) => ({
          adjustmentType: a.adjustmentType as AdjustmentDto['adjustmentType'],
          amountMinor: Number(a.amountMinor),
        })),
        currentStatus: InvoiceStatusSchema.parse(lockedInv.status),
      });

      const nextInvoiceStatus = bal.balanceDueMinor === 0 ? 'PAID' : 'PARTIALLY_PAID';

      await tx
        .update(payments)
        .set({
          status: 'VALIDATED',
          paidAt: now,
          rawMetadata: {
            ...(existing.pay.rawMetadata ?? {}),
            valId: validation.valId,
            validatorResponse: validation.rawResponse,
          },
          updatedAt: now,
        })
        .where(eq(payments.id, existing.pay.id));

      await tx
        .update(invoices)
        .set({
          amountPaidMinor: nextPaidMinor,
          status: nextInvoiceStatus,
          updatedAt: now,
        })
        .where(eq(invoices.id, lockedInv.id));

      if (nextInvoiceStatus === 'PAID') {
        await this.restoreSuspendedSubscriptionInTx(tx, lockedInv.tenant_id, lockedInv.subscription_id, now);
      }

      await this.auditService.record(tx, {
        tenantId: lockedInv.tenant_id,
        actorUserId: params.actorUserId,
        actorType: params.actorUserId ? 'USER' : 'INTEGRATION_SERVICE',
        action: 'finance.payment_validated',
        entityType: 'payment',
        entityId: existing.pay.id,
        afterData: {
          invoiceId: lockedInv.id,
          invoiceNumber: lockedInv.invoice_number,
          paidMinor: paidDelta,
          amountPaidMinor: nextPaidMinor,
          invoiceStatus: nextInvoiceStatus,
          valId: validation.valId,
        },
        ipAddress: params.ipAddress,
      });

      notifyOutboxId = await this.outboxService.writeInTx(tx, {
        tenantId: lockedInv.tenant_id,
        aggregateType: 'payment',
        aggregateId: existing.pay.id,
        eventName: 'billing.payment_received',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          paymentId: existing.pay.id,
          invoiceId: lockedInv.id,
          invoiceNumber: lockedInv.invoice_number,
          tenantId: lockedInv.tenant_id,
          amountMinor: paidDelta,
          invoiceStatus: nextInvoiceStatus,
        },
      });

      return { idempotent: false, invoiceStatus: nextInvoiceStatus };
    });

    if (notifyOutboxId) {
      await this.outboxService.notifyRelayBestEffort(notifyOutboxId);
    }

    return {
      received: true,
      idempotent: outcome.idempotent,
      paymentId: existing.pay.id,
      status: 'VALIDATED',
      invoiceStatus: outcome.invoiceStatus,
    };
  }

  async reconcileManualPayment(params: {
    principal: AuthenticatedPrincipal;
    dto: ReconcileManualPaymentDto;
    ipAddress: string | null;
  }): Promise<PaymentDto> {
    const { principal, dto, ipAddress } = params;
    const providerRef = this.manualAdapter.validateReferenceFormat(
      dto.provider,
      dto.providerReference,
    );

    let outboxEventId: string | null = null;
    const result = await this.tenantDb.withSystemBypass(async (tx) => {
      const invLockRes = await tx.execute(
        sql`SELECT id, tenant_id, subscription_id, status, currency, total_minor, amount_paid_minor, invoice_number
            FROM invoices WHERE id = ${dto.invoiceId} FOR UPDATE`,
      );
      const lockedInv = invLockRes.rows[0] as
        | {
            id: string;
            tenant_id: string;
            subscription_id: string | null;
            status: string;
            currency: string;
            total_minor: string | number;
            amount_paid_minor: string | number;
            invoice_number: string;
          }
        | undefined;
      if (!lockedInv) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Target invoice not found.');
      }
      if (!['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'].includes(lockedInv.status)) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot reconcile payment against invoice in status ${lockedInv.status}.`,
        );
      }

      const scopedProofKey = this.manualAdapter.assertProofObjectScoped(
        lockedInv.tenant_id,
        dto.proofObjectKey,
      );

      const [existingRef] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(eq(payments.provider, dto.provider), eq(payments.providerReference, providerRef)),
        )
        .limit(1);
      if (existingRef) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `Payment reference ${providerRef} was already reconciled for ${dto.provider}.`,
        );
      }

      const now = new Date();
      const [created] = await tx
        .insert(payments)
        .values({
          tenantId: lockedInv.tenant_id,
          invoiceId: lockedInv.id,
          provider: dto.provider,
          providerReference: providerRef,
          amountMinor: dto.amountMinor,
          currency: lockedInv.currency,
          status: 'VALIDATED',
          proofObjectKey: scopedProofKey,
          reconciledBy: principal.userId,
          reconciledAt: now,
          paidAt: new Date(dto.paidAt),
          rawMetadata: dto.notes ? { notes: dto.notes } : null,
        })
        .returning();
      if (!created) throw new Error('Failed inserting reconciled payment');

      const nextPaidMinor = Number(lockedInv.amount_paid_minor) + dto.amountMinor;
      const adjRows = await tx
        .select()
        .from(financialAdjustments)
        .where(eq(financialAdjustments.invoiceId, lockedInv.id));
      const bal = computeInvoiceAdjustmentBalance({
        totalMinor: Number(lockedInv.total_minor),
        amountPaidMinor: nextPaidMinor,
        adjustments: adjRows.map((a) => ({
          adjustmentType: a.adjustmentType as AdjustmentDto['adjustmentType'],
          amountMinor: Number(a.amountMinor),
        })),
        currentStatus: 'ISSUED',
      });
      const nextInvoiceStatus = bal.balanceDueMinor === 0 ? 'PAID' : 'PARTIALLY_PAID';

      await tx
        .update(invoices)
        .set({
          amountPaidMinor: nextPaidMinor,
          status: nextInvoiceStatus,
          updatedAt: now,
        })
        .where(eq(invoices.id, lockedInv.id));

      if (nextInvoiceStatus === 'PAID') {
        await this.restoreSuspendedSubscriptionInTx(tx, lockedInv.tenant_id, lockedInv.subscription_id, now);
      }

      await this.auditService.record(tx, {
        tenantId: lockedInv.tenant_id,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'finance.payment_reconciled',
        entityType: 'payment',
        entityId: created.id,
        afterData: {
          invoiceId: lockedInv.id,
          invoiceNumber: lockedInv.invoice_number,
          provider: dto.provider,
          providerReference: providerRef,
          amountMinor: dto.amountMinor,
          invoiceStatus: nextInvoiceStatus,
        },
        reason: dto.notes ?? undefined,
        ipAddress,
      });

      outboxEventId = await this.outboxService.writeInTx(tx, {
        tenantId: lockedInv.tenant_id,
        aggregateType: 'payment',
        aggregateId: created.id,
        eventName: 'billing.payment_received',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          paymentId: created.id,
          invoiceId: lockedInv.id,
          invoiceNumber: lockedInv.invoice_number,
          tenantId: lockedInv.tenant_id,
          amountMinor: dto.amountMinor,
          invoiceStatus: nextInvoiceStatus,
        },
      });

      return { created, invoiceNumber: lockedInv.invoice_number };
    });

    if (outboxEventId) {
      await this.outboxService.notifyRelayBestEffort(outboxEventId);
    }

    return this.toPaymentDto(result.created, { invoiceNumber: result.invoiceNumber });
  }

  private async restoreSuspendedSubscriptionInTx(
    tx: OperixTx,
    tenantId: string,
    subscriptionId: string | null,
    now: Date,
  ): Promise<void> {
    if (subscriptionId) {
      await tx
        .update(subscriptions)
        .set({ status: 'ACTIVE', graceEndsAt: null, updatedAt: now })
        .where(
          and(
            eq(subscriptions.id, subscriptionId),
            inArray(subscriptions.status, ['PENDING_PAYMENT', 'PAST_DUE', 'GRACE', 'SUSPENDED']),
          ),
        );
    }

    await tx
      .update(tenants)
      .set({ status: 'ACTIVE', updatedAt: now })
      .where(and(eq(tenants.id, tenantId), inArray(tenants.status, ['GRACE', 'SUSPENDED'])));
  }
}
