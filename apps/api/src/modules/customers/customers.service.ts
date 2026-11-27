import { Inject, Injectable } from '@nestjs/common';
import {
  maskAddressSummary,
  maskBdPhone,
  maskEmail,
  tryNormalizeBdPhone,
  type ChannelType,
  type CreateCustomerDto,
  type CustomerDetailDto,
  type CustomerIdentityDto,
  type CustomerQueryDto,
  type CustomerSummaryDto,
  type LinkCustomerIdentityDto,
  type UpdateCustomerDto,
} from '@operix/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import { BlindIndexService } from '../../core/crypto/blind-index.service.js';
import { customerIdentities, customers } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import {
  type CustomerIdentityRow,
  type CustomerRow,
  CustomersRepository,
} from './customers.repository.js';

@Injectable()
export class CustomersService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(CustomersRepository) private readonly repository: CustomersRepository,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(BlindIndexService) private readonly blindIndex: BlindIndexService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  private decryptOptional(envelope: string | null): string | null {
    if (!envelope) {
      return null;
    }
    return this.aes.decrypt(envelope, 'pii');
  }

  private toIdentityDto(row: CustomerIdentityRow): CustomerIdentityDto {
    return {
      id: row.id,
      customerId: row.customerId,
      channel: row.channel as ChannelType,
      externalUserId: row.externalUserId,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toSummaryDto(
    row: CustomerRow,
    identities: CustomerIdentityRow[],
    opts: { canRevealPii: boolean; unmask: boolean },
  ): CustomerSummaryDto {
    const rawEmail = this.decryptOptional(row.emailEncrypted);
    const emailMasked = rawEmail ? maskEmail(rawEmail) : null;
    const addressMasked = row.defaultAddressEncrypted
      ? maskAddressSummary(row.defaultDistrict, row.defaultArea)
      : null;

    const shouldUnmask = opts.canRevealPii && opts.unmask;
    const phone = shouldUnmask ? this.decryptOptional(row.primaryPhoneEncrypted) : null;
    const email = shouldUnmask ? rawEmail : null;
    const addressLine = shouldUnmask ? this.decryptOptional(row.defaultAddressEncrypted) : null;

    return {
      id: row.id,
      tenantId: row.tenantId,
      displayName: row.displayName,
      phoneMasked: row.phoneMasked,
      emailMasked,
      defaultDistrict: row.defaultDistrict,
      defaultArea: row.defaultArea,
      addressMasked,
      totalOrdersCount: row.totalOrdersCount,
      rtoCount: row.rtoCount,
      mergedIntoCustomerId: row.mergedIntoCustomerId,
      channels: Array.from(new Set(identities.map((i) => i.channel as ChannelType))),
      canRevealPii: opts.canRevealPii,
      piiUnmasked: shouldUnmask,
      phone,
      email,
      addressLine,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toDetailDto(
    row: CustomerRow,
    identities: CustomerIdentityRow[],
    opts: { canRevealPii: boolean; unmask: boolean },
  ): CustomerDetailDto {
    return {
      ...this.toSummaryDto(row, identities, opts),
      notes: row.notes,
      identities: identities.map((i) => this.toIdentityDto(i)),
    };
  }

  async listCustomers(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: CustomerQueryDto,
  ): Promise<PaginatedResult<CustomerSummaryDto>> {
    const canRevealPii = principal.effectivePermissions.has('customers.pii.unmasked');
    const offset = (query.page - 1) * query.limit;

    let exactPhoneHash: string | undefined;
    if (query.phone) {
      const normalized = tryNormalizeBdPhone(query.phone);
      if (!normalized) {
        return new PaginatedResult([], {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total: 0,
          totalPages: 1,
        });
      }
      exactPhoneHash = this.blindIndex.computeTenantScopedHash(tenantId, normalized);
    }

    let searchPhoneHash: string | undefined;
    if (query.search) {
      const maybePhone = tryNormalizeBdPhone(query.search);
      if (maybePhone) {
        searchPhoneHash = this.blindIndex.computeTenantScopedHash(tenantId, maybePhone);
      }
    }

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const { rows, identitiesByCustomerId, total } = await this.repository.list(tx, {
        tenantId,
        search: query.search,
        phoneSearchHash: searchPhoneHash,
        exactPhoneHash,
        channel: query.channel,
        includeMerged: query.includeMerged,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
        limit: query.limit,
        offset,
      });

      // Directory view keeps PII masked by default; single-record reveal triggers explicit audit logging.
      const items = rows.map((row) =>
        this.toSummaryDto(row, identitiesByCustomerId.get(row.id) ?? [], {
          canRevealPii,
          unmask: false,
        }),
      );

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async createCustomer(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateCustomerDto;
    ipAddress: string | null;
  }): Promise<CustomerDetailDto> {
    const canRevealPii = input.principal.effectivePermissions.has('customers.pii.unmasked');
    const normalizedPhone = input.dto.phone ? tryNormalizeBdPhone(input.dto.phone) : null;
    const phoneHash = normalizedPhone
      ? this.blindIndex.computeTenantScopedHash(input.tenantId, normalizedPhone)
      : null;

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      if (phoneHash) {
        const existing = await this.repository.findActiveByPhoneHash(tx, input.tenantId, phoneHash);
        if (existing) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            'A customer profile with this phone number already exists in this tenant.',
            { existingCustomerId: existing.id, existingDisplayName: existing.displayName },
          );
        }
      }

      if (input.dto.identity) {
        const existingIdentity = await this.repository.findIdentity(
          tx,
          input.tenantId,
          input.dto.identity.channel,
          input.dto.identity.externalUserId,
        );
        if (existingIdentity) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            'This channel identity is already linked to another customer profile.',
            { existingCustomerId: existingIdentity.customerId },
          );
        }
      }

      const [created] = await tx
        .insert(customers)
        .values({
          tenantId: input.tenantId,
          displayName: input.dto.displayName.trim(),
          primaryPhoneEncrypted: normalizedPhone ? this.aes.encrypt(normalizedPhone, 'pii') : null,
          phoneMasked: normalizedPhone ? maskBdPhone(normalizedPhone) : null,
          phoneSearchHash: phoneHash,
          emailEncrypted: input.dto.email ? this.aes.encrypt(input.dto.email.trim(), 'pii') : null,
          defaultDistrict: input.dto.district?.trim() || null,
          defaultArea: input.dto.area?.trim() || null,
          defaultAddressEncrypted: input.dto.addressLine?.trim()
            ? this.aes.encrypt(input.dto.addressLine.trim(), 'pii')
            : null,
          notes: input.dto.notes?.trim() || null,
        })
        .returning();

      if (!created) {
        throw new DomainException('INTERNAL_ERROR', 'Failed to persist customer profile.');
      }

      const insertedIdentities: CustomerIdentityRow[] = [];
      if (input.dto.identity) {
        const [identityRow] = await tx
          .insert(customerIdentities)
          .values({
            tenantId: input.tenantId,
            customerId: created.id,
            channel: input.dto.identity.channel,
            externalUserId: input.dto.identity.externalUserId.trim(),
            displayName: input.dto.identity.displayName?.trim() || null,
            avatarUrl: input.dto.identity.avatarUrl?.trim() || null,
          })
          .returning();
        if (identityRow) {
          insertedIdentities.push(identityRow);
        }
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'customers.created',
        entityType: 'customer',
        entityId: created.id,
        afterData: {
          displayName: created.displayName,
          phoneMasked: created.phoneMasked,
          district: created.defaultDistrict,
          area: created.defaultArea,
        },
        ipAddress: input.ipAddress,
      });

      return this.toDetailDto(created, insertedIdentities, {
        canRevealPii,
        unmask: false,
      });
    });
  }

  async getCustomerDetail(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    customerId: string;
    revealPii?: boolean;
    ipAddress: string | null;
  }): Promise<CustomerDetailDto> {
    const canRevealPii = input.principal.effectivePermissions.has('customers.pii.unmasked');
    const wantsUnmask = Boolean(input.revealPii);

    if (wantsUnmask && !canRevealPii) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Permission customers.pii.unmasked (PERM-031) is required to view plaintext PII.',
      );
    }

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const row = await this.repository.findById(tx, input.tenantId, input.customerId);
      if (!row || row.deletedAt !== null) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Customer profile not found.');
      }

      const identities = await this.repository.listIdentitiesByCustomerId(tx, row.id);

      if (wantsUnmask) {
        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'customers.pii_viewed',
          entityType: 'customer',
          entityId: row.id,
          afterData: {
            customerId: row.id,
            phoneMasked: row.phoneMasked,
          },
          ipAddress: input.ipAddress,
        });
      }

      return this.toDetailDto(row, identities, {
        canRevealPii,
        unmask: wantsUnmask,
      });
    });
  }

  async updateCustomer(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    customerId: string;
    dto: UpdateCustomerDto;
    ipAddress: string | null;
  }): Promise<CustomerDetailDto> {
    const canRevealPii = input.principal.effectivePermissions.has('customers.pii.unmasked');

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const current = await this.repository.findById(tx, input.tenantId, input.customerId, {
        forUpdate: true,
      });
      if (!current || current.deletedAt !== null || current.mergedIntoCustomerId !== null) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Customer profile not found.');
      }

      const patchValues: Partial<typeof customers.$inferInsert> = {
        updatedAt: new Date(),
      };

      if (input.dto.displayName !== undefined) {
        patchValues.displayName = input.dto.displayName.trim();
      }
      if (input.dto.phone !== undefined) {
        if (!input.dto.phone) {
          patchValues.primaryPhoneEncrypted = null;
          patchValues.phoneMasked = null;
          patchValues.phoneSearchHash = null;
        } else {
          const normalized = tryNormalizeBdPhone(input.dto.phone);
          if (!normalized) {
            throw new DomainException('VALIDATION_ERROR', 'Invalid Bangladesh phone number.');
          }
          const nextHash = this.blindIndex.computeTenantScopedHash(input.tenantId, normalized);
          const conflict = await this.repository.findActiveByPhoneHash(
            tx,
            input.tenantId,
            nextHash,
          );
          if (conflict && conflict.id !== current.id) {
            throw new DomainException(
              'DUPLICATE_RESOURCE',
              'Another active customer already uses this phone number.',
              { existingCustomerId: conflict.id },
            );
          }
          patchValues.primaryPhoneEncrypted = this.aes.encrypt(normalized, 'pii');
          patchValues.phoneMasked = maskBdPhone(normalized);
          patchValues.phoneSearchHash = nextHash;
        }
      }
      if (input.dto.email !== undefined) {
        patchValues.emailEncrypted = input.dto.email
          ? this.aes.encrypt(input.dto.email.trim(), 'pii')
          : null;
      }
      if (input.dto.district !== undefined) {
        patchValues.defaultDistrict = input.dto.district ? input.dto.district.trim() : null;
      }
      if (input.dto.area !== undefined) {
        patchValues.defaultArea = input.dto.area ? input.dto.area.trim() : null;
      }
      if (input.dto.addressLine !== undefined) {
        patchValues.defaultAddressEncrypted = input.dto.addressLine?.trim()
          ? this.aes.encrypt(input.dto.addressLine.trim(), 'pii')
          : null;
      }
      if (input.dto.notes !== undefined) {
        patchValues.notes = input.dto.notes ? input.dto.notes.trim() : null;
      }

      const [updated] = await tx
        .update(customers)
        .set(patchValues)
        .where(and(eq(customers.tenantId, input.tenantId), eq(customers.id, current.id)))
        .returning();

      if (!updated) {
        throw new DomainException('INTERNAL_ERROR', 'Failed to update customer profile.');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'customers.updated',
        entityType: 'customer',
        entityId: updated.id,
        beforeData: {
          displayName: current.displayName,
          phoneMasked: current.phoneMasked,
          district: current.defaultDistrict,
        },
        afterData: {
          displayName: updated.displayName,
          phoneMasked: updated.phoneMasked,
          district: updated.defaultDistrict,
        },
        ipAddress: input.ipAddress,
      });

      const identities = await this.repository.listIdentitiesByCustomerId(tx, updated.id);
      return this.toDetailDto(updated, identities, {
        canRevealPii,
        unmask: false,
      });
    });
  }

  async linkIdentity(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    customerId: string;
    dto: LinkCustomerIdentityDto;
    ipAddress: string | null;
  }): Promise<CustomerDetailDto> {
    const canRevealPii = input.principal.effectivePermissions.has('customers.pii.unmasked');

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const target = await this.repository.findById(tx, input.tenantId, input.customerId);
      if (!target || target.deletedAt !== null || target.mergedIntoCustomerId !== null) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Customer profile not found.');
      }

      const existing = await this.repository.findIdentity(
        tx,
        input.tenantId,
        input.dto.channel,
        input.dto.externalUserId,
      );
      if (existing) {
        if (existing.customerId === target.id) {
          const identities = await this.repository.listIdentitiesByCustomerId(tx, target.id);
          return this.toDetailDto(target, identities, { canRevealPii, unmask: false });
        }
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          'External channel identity is already linked to a different customer.',
          { existingCustomerId: existing.customerId },
        );
      }

      await tx.insert(customerIdentities).values({
        tenantId: input.tenantId,
        customerId: target.id,
        channel: input.dto.channel,
        externalUserId: input.dto.externalUserId.trim(),
        displayName: input.dto.displayName?.trim() || null,
        avatarUrl: input.dto.avatarUrl?.trim() || null,
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'customers.identity_linked',
        entityType: 'customer',
        entityId: target.id,
        afterData: {
          channel: input.dto.channel,
          externalUserId: input.dto.externalUserId,
        },
        ipAddress: input.ipAddress,
      });

      const identities = await this.repository.listIdentitiesByCustomerId(tx, target.id);
      return this.toDetailDto(target, identities, { canRevealPii, unmask: false });
    });
  }

  async mergeCustomers(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    targetCustomerId: string;
    sourceCustomerId: string;
    ipAddress: string | null;
  }): Promise<CustomerDetailDto> {
    if (input.targetCustomerId === input.sourceCustomerId) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Cannot merge a customer profile into itself.',
      );
    }

    const canRevealPii = input.principal.effectivePermissions.has('customers.pii.unmasked');

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      // Lock rows in canonical UUID order to eliminate circular deadlocks on concurrent merges
      const [firstId, secondId] =
        input.targetCustomerId < input.sourceCustomerId
          ? [input.targetCustomerId, input.sourceCustomerId]
          : [input.sourceCustomerId, input.targetCustomerId];

      const firstRow = await this.repository.findById(tx, input.tenantId, firstId, {
        forUpdate: true,
      });
      const secondRow = await this.repository.findById(tx, input.tenantId, secondId, {
        forUpdate: true,
      });

      const target = firstId === input.targetCustomerId ? firstRow : secondRow;
      const source = firstId === input.sourceCustomerId ? firstRow : secondRow;

      if (!target || target.deletedAt !== null || target.mergedIntoCustomerId !== null) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Target customer profile not found.');
      }
      if (!source) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Source duplicate customer not found.');
      }

      // Idempotent guard if source was already merged into target
      if (source.mergedIntoCustomerId === target.id) {
        const identities = await this.repository.listIdentitiesByCustomerId(tx, target.id);
        return this.toDetailDto(target, identities, { canRevealPii, unmask: false });
      }
      if (source.mergedIntoCustomerId !== null || source.deletedAt !== null) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Source customer profile has already been merged or deleted.',
        );
      }

      await tx
        .update(customerIdentities)
        .set({ customerId: target.id })
        .where(
          and(
            eq(customerIdentities.tenantId, input.tenantId),
            eq(customerIdentities.customerId, source.id),
          ),
        );

      // Future Phase 06 & 09 FK re-pointing hooks when conversations / orders tables exist
      const regRes = await tx.execute(sql`
        SELECT
          to_regclass('public.conversations')::text AS has_conversations,
          to_regclass('public.orders')::text AS has_orders
      `);
      const regRow = regRes.rows[0] as
        | { has_conversations: string | null; has_orders: string | null }
        | undefined;

      if (regRow?.has_conversations) {
        await tx.execute(
          sql`UPDATE "conversations" SET customer_id = ${target.id} WHERE tenant_id = ${input.tenantId} AND customer_id = ${source.id}`,
        );
      }
      if (regRow?.has_orders) {
        await tx.execute(
          sql`UPDATE "orders" SET customer_id = ${target.id} WHERE tenant_id = ${input.tenantId} AND customer_id = ${source.id}`,
        );
      }

      const mergedNotes = [target.notes, source.notes]
        .filter((n): n is string => Boolean(n && n.trim()))
        .join('\n---\n');

      const now = new Date();
      // Clear source's active phone blind index & mark deleted FIRST so transferring
      // source.phoneSearchHash onto target never violates uq_customers_tenant_active_phone_hash.
      await tx
        .update(customers)
        .set({
          mergedIntoCustomerId: target.id,
          phoneSearchHash: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(and(eq(customers.tenantId, input.tenantId), eq(customers.id, source.id)));

      const [updatedTarget] = await tx
        .update(customers)
        .set({
          primaryPhoneEncrypted: target.primaryPhoneEncrypted ?? source.primaryPhoneEncrypted,
          phoneMasked: target.phoneMasked ?? source.phoneMasked,
          phoneSearchHash: target.phoneSearchHash ?? source.phoneSearchHash,
          emailEncrypted: target.emailEncrypted ?? source.emailEncrypted,
          defaultDistrict: target.defaultDistrict ?? source.defaultDistrict,
          defaultArea: target.defaultArea ?? source.defaultArea,
          defaultAddressEncrypted:
            target.defaultAddressEncrypted ?? source.defaultAddressEncrypted,
          totalOrdersCount: target.totalOrdersCount + source.totalOrdersCount,
          rtoCount: target.rtoCount + source.rtoCount,
          notes: mergedNotes || null,
          updatedAt: now,
        })
        .where(and(eq(customers.tenantId, input.tenantId), eq(customers.id, target.id)))
        .returning();

      if (!updatedTarget) {
        throw new DomainException('INTERNAL_ERROR', 'Failed to finalize customer merge.');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'customers.merged',
        entityType: 'customer',
        entityId: target.id,
        beforeData: {
          sourceCustomerId: source.id,
          sourceDisplayName: source.displayName,
        },
        afterData: {
          targetCustomerId: target.id,
          totalOrdersCount: updatedTarget.totalOrdersCount,
          rtoCount: updatedTarget.rtoCount,
        },
        ipAddress: input.ipAddress,
      });

      const identities = await this.repository.listIdentitiesByCustomerId(tx, updatedTarget.id);
      return this.toDetailDto(updatedTarget, identities, {
        canRevealPii,
        unmask: false,
      });
    });
  }

  /**
   * Handoff helper for Phase 06 (Unified Inbox) and Phase 07 (Webhooks).
   */
  async findByPhone(tenantId: string, rawPhone: string): Promise<CustomerRow | null> {
    const normalized = tryNormalizeBdPhone(rawPhone);
    if (!normalized) {
      return null;
    }
    const phoneHash = this.blindIndex.computeTenantScopedHash(tenantId, normalized);
    return this.tenantDb.withTenant(tenantId, async (tx) =>
      this.repository.findActiveByPhoneHash(tx, tenantId, phoneHash),
    );
  }

  /**
   * Handoff helper for Phase 06/07: idempotently resolves or provisions a customer profile
   * by external channel identity inside an active transaction or standalone tenant transaction.
   */
  async findOrCreateByExternalIdentity(input: {
    tenantId: string;
    channel: ChannelType;
    externalUserId: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    phone?: string | null;
    tx?: OperixTx;
  }): Promise<{ customer: CustomerRow; identity: CustomerIdentityRow; created: boolean }> {
    const executeInTx = async (tx: OperixTx) => {
      const existingIdentity = await this.repository.findIdentity(
        tx,
        input.tenantId,
        input.channel,
        input.externalUserId,
      );
      if (existingIdentity) {
        const customer = await this.repository.findById(
          tx,
          input.tenantId,
          existingIdentity.customerId,
        );
        if (customer && customer.deletedAt === null) {
          return { customer, identity: existingIdentity, created: false };
        }
      }

      const normalizedPhone = input.phone ? tryNormalizeBdPhone(input.phone) : null;
      const phoneHash = normalizedPhone
        ? this.blindIndex.computeTenantScopedHash(input.tenantId, normalizedPhone)
        : null;

      let customer = phoneHash
        ? await this.repository.findActiveByPhoneHash(tx, input.tenantId, phoneHash)
        : null;
      let created = false;

      if (!customer) {
        const [inserted] = await tx
          .insert(customers)
          .values({
            tenantId: input.tenantId,
            displayName: input.displayName?.trim() || `Customer (${input.channel})`,
            primaryPhoneEncrypted: normalizedPhone ? this.aes.encrypt(normalizedPhone, 'pii') : null,
            phoneMasked: normalizedPhone ? maskBdPhone(normalizedPhone) : null,
            phoneSearchHash: phoneHash,
          })
          .returning();
        if (!inserted) {
          throw new DomainException('INTERNAL_ERROR', 'Failed to provision channel customer.');
        }
        customer = inserted;
        created = true;
      }

      const [identity] = await tx
        .insert(customerIdentities)
        .values({
          tenantId: input.tenantId,
          customerId: customer.id,
          channel: input.channel,
          externalUserId: input.externalUserId,
          displayName: input.displayName?.trim() || null,
          avatarUrl: input.avatarUrl?.trim() || null,
        })
        .returning();

      if (!identity) {
        throw new DomainException('INTERNAL_ERROR', 'Failed to bind channel identity.');
      }

      return { customer, identity, created };
    };

    if (input.tx) {
      return executeInTx(input.tx);
    }
    return this.tenantDb.withTenant(input.tenantId, executeInTx);
  }
}
