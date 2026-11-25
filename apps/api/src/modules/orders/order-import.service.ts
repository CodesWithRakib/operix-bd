import { Inject, Injectable } from '@nestjs/common';
import {
  buildCsvErrorReport,
  maskBdPhone,
  parseBdtStringToMinor,
  parseCsvMatrix,
  PaymentMethodSchema,
  tryNormalizeBdPhone,
  type CsvImportMode,
  type CsvRowErrorDto,
  type OrderCsvImportResultDto,
} from '@operix/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { AuditService } from '../../core/audit/audit.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import { BlindIndexService } from '../../core/crypto/blind-index.service.js';
import { customers, productVariants } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { OrdersService } from './orders.service.js';

@Injectable()
export class OrderImportService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(OrdersService) private readonly ordersService: OrdersService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(BlindIndexService) private readonly blindIndex: BlindIndexService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async importOrdersCsv(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    csvContent: string;
    mode: CsvImportMode;
    ipAddress: string | null;
  }): Promise<OrderCsvImportResultDto> {
    const { headers, rows } = parseCsvMatrix(input.csvContent);
    const errors: CsvRowErrorDto[] = [];

    const requiredHeaders = [
      'customer_phone',
      'recipient_name',
      'district',
      'area',
      'address_line',
      'sku',
      'quantity',
    ];
    for (const h of requiredHeaders) {
      if (!headers.includes(h)) {
        errors.push({
          rowNumber: 1,
          identifier: 'header',
          field: h,
          message: `Missing required header "${h}".`,
        });
      }
    }

    if (errors.length > 0 || rows.length === 0) {
      if (errors.length === 0) {
        errors.push({
          rowNumber: 1,
          identifier: 'file',
          field: 'rows',
          message: 'Order CSV contains no data rows.',
        });
      }
      const errReport = await this.storeErrorReport(input.tenantId, errors);
      return { createdCount: 0, failedCount: errors.length, errorReportUrl: errReport, errors };
    }

    const col = (name: string) => headers.indexOf(name);
    const parsedRows: Array<{
      rowNumber: number;
      phone: string;
      recipientName: string;
      district: string;
      area: string;
      addressLine: string;
      paymentMethod: 'COD' | 'PREPAID_MFS' | 'PREPAID_BANK' | 'PREPAID_CARD';
      sku: string;
      quantity: number;
      deliveryFeeMinor: number;
      discountMinor: number;
      notes: string | null;
    }> = [];

    for (let i = 0; i < rows.length; i += 1) {
      const cells = rows[i]!;
      const rowNumber = i + 2;
      const cell = (name: string): string => {
        const idx = col(name);
        return idx >= 0 ? (cells[idx] ?? '').trim() : '';
      };

      const phoneRaw = cell('customer_phone');
      const recipientName = cell('recipient_name');
      const district = cell('district');
      const area = cell('area');
      const addressLine = cell('address_line');
      const paymentRaw = cell('payment_method') || 'COD';
      const sku = cell('sku');
      const qtyRaw = cell('quantity');
      const deliveryRaw = cell('delivery_fee_bdt') || '0';
      const discountRaw = cell('discount_bdt') || '0';
      const notes = cell('notes') || null;
      const rowId = sku || phoneRaw || `row-${rowNumber}`;

      const normalizedPhone = tryNormalizeBdPhone(phoneRaw);
      if (!normalizedPhone) {
        errors.push({
          rowNumber,
          identifier: rowId,
          field: 'customer_phone',
          message: `Invalid BD phone "${phoneRaw}".`,
        });
        continue;
      }

      if (!recipientName || !district || !area || addressLine.length < 3 || !sku) {
        errors.push({
          rowNumber,
          identifier: rowId,
          field: 'address',
          message: 'recipient_name, district, area, address_line, and sku are required.',
        });
        continue;
      }

      const paymentParsed = PaymentMethodSchema.safeParse(paymentRaw);
      if (!paymentParsed.success) {
        errors.push({
          rowNumber,
          identifier: rowId,
          field: 'payment_method',
          message: `Unsupported payment_method "${paymentRaw}".`,
        });
        continue;
      }

      const quantity = Number(qtyRaw);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
        errors.push({
          rowNumber,
          identifier: rowId,
          field: 'quantity',
          message: `Invalid quantity "${qtyRaw}".`,
        });
        continue;
      }

      let deliveryFeeMinor = 0;
      let discountMinor = 0;
      try {
        deliveryFeeMinor = parseBdtStringToMinor(deliveryRaw);
        discountMinor = parseBdtStringToMinor(discountRaw);
      } catch {
        errors.push({
          rowNumber,
          identifier: rowId,
          field: 'amounts',
          message: 'Invalid delivery_fee_bdt or discount_bdt decimal string.',
        });
        continue;
      }

      parsedRows.push({
        rowNumber,
        phone: normalizedPhone,
        recipientName,
        district,
        area,
        addressLine,
        paymentMethod: paymentParsed.data,
        sku,
        quantity,
        deliveryFeeMinor,
        discountMinor,
        notes,
      });
    }

    if (input.mode === 'ATOMIC_ALL_OR_NOTHING' && errors.length > 0) {
      const errorReportUrl = await this.storeErrorReport(input.tenantId, errors);
      return { createdCount: 0, failedCount: errors.length, errorReportUrl, errors };
    }

    let createdCount = 0;
    for (const row of parsedRows) {
      try {
        const { customerId, variantId } = await this.tenantDb.withTenant(
          input.tenantId,
          async (tx) => {
            const [variant] = await tx
              .select({ id: productVariants.id })
              .from(productVariants)
              .where(
                and(
                  eq(productVariants.tenantId, input.tenantId),
                  eq(productVariants.sku, row.sku),
                  isNull(productVariants.deletedAt),
                ),
              )
              .limit(1);

            if (!variant) {
              throw new Error(`Unknown variant SKU "${row.sku}"`);
            }

            const phoneHash = this.blindIndex.computeTenantScopedHash(input.tenantId, row.phone);
            let [customer] = await tx
              .select({ id: customers.id })
              .from(customers)
              .where(
                and(
                  eq(customers.tenantId, input.tenantId),
                  eq(customers.phoneSearchHash, phoneHash),
                  isNull(customers.deletedAt),
                ),
              )
              .limit(1);

            if (!customer) {
              const [createdCust] = await tx
                .insert(customers)
                .values({
                  tenantId: input.tenantId,
                  displayName: row.recipientName,
                  primaryPhoneEncrypted: this.aes.encrypt(row.phone, 'pii'),
                  phoneMasked: maskBdPhone(row.phone),
                  phoneSearchHash: phoneHash,
                  defaultDistrict: row.district,
                  defaultArea: row.area,
                  defaultAddressEncrypted: this.aes.encrypt(row.addressLine, 'pii'),
                })
                .returning({ id: customers.id });
              if (!createdCust) {
                throw new Error('Failed to create customer for imported order row');
              }
              customer = createdCust;
            }

            return { customerId: customer.id, variantId: variant.id };
          },
        );

        await this.ordersService.createOrder({
          principal: input.principal,
          tenantId: input.tenantId,
          dto: {
            customerId,
            paymentMethod: row.paymentMethod,
            items: [{ productVariantId: variantId, quantity: row.quantity }],
            shippingAddress: {
              recipientName: row.recipientName,
              phone: row.phone,
              district: row.district,
              area: row.area,
              addressLine: row.addressLine,
            },
            discountMinor: row.discountMinor,
            deliveryFeeMinor: row.deliveryFeeMinor,
            notes: row.notes,
            confirmDuplicate: true,
          },
          ipAddress: input.ipAddress,
        });
        createdCount += 1;
      } catch (err) {
        errors.push({
          rowNumber: row.rowNumber,
          identifier: row.sku,
          field: 'order',
          message: err instanceof Error ? err.message : 'Failed to create imported order.',
        });
      }
    }

    await this.tenantDb.withTenant(input.tenantId, (tx) =>
      this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'orders.imported',
        entityType: 'order',
        afterData: { createdCount, failedCount: errors.length },
        ipAddress: input.ipAddress,
      }),
    );

    const errorReportUrl =
      errors.length > 0 ? await this.storeErrorReport(input.tenantId, errors) : null;

    return {
      createdCount,
      failedCount: errors.length,
      errorReportUrl,
      errors,
    };
  }

  private async storeErrorReport(
    tenantId: string,
    errors: CsvRowErrorDto[],
  ): Promise<string> {
    const csv = buildCsvErrorReport(errors);
    const stored = await this.storageService.storeGeneratedObject({
      tenantId,
      folder: 'exports',
      fileName: `order-import-errors-${Date.now()}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      buffer: Buffer.from(`\uFEFF${csv}`, 'utf8'),
    });
    return stored.downloadUrl;
  }
}
