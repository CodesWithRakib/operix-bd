import { Inject, Injectable } from '@nestjs/common';
import type {
  ChannelType,
  CreateSavedReplyDto,
  SavedRepliesQueryDto,
  SavedReplyDto,
  UpdateSavedReplyDto,
} from '@operix/contracts';
import { and, asc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { savedReplies } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class SavedRepliesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  private toDto(row: typeof savedReplies.$inferSelect): SavedReplyDto {
    return {
      id: row.id,
      tenantId: row.tenantId,
      shortcut: row.shortcut,
      title: row.title,
      bodyBn: row.bodyBn,
      bodyEn: row.bodyEn,
      channelScope: (row.channelScope as ChannelType | null) ?? null,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listSavedReplies(
    tenantId: string,
    query: SavedRepliesQueryDto,
  ): Promise<PaginatedResult<SavedReplyDto>> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(savedReplies.tenantId, tenantId), isNull(savedReplies.deletedAt)];

      if (query.channelScope) {
        filters.push(
          or(isNull(savedReplies.channelScope), eq(savedReplies.channelScope, query.channelScope))!,
        );
      }

      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        filters.push(
          or(
            ilike(savedReplies.shortcut, pattern),
            ilike(savedReplies.title, pattern),
            ilike(savedReplies.bodyEn, pattern),
            ilike(savedReplies.bodyBn, pattern),
          )!,
        );
      }

      const whereClause = and(...filters);
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(savedReplies)
        .where(whereClause);

      const total = countRow?.total ?? 0;
      const offset = (query.page - 1) * query.limit;

      const rows = await tx
        .select()
        .from(savedReplies)
        .where(whereClause)
        .orderBy(asc(savedReplies.shortcut))
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => this.toDto(r)),
        {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.limit)),
        },
      );
    });
  }

  async createSavedReply(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateSavedReplyDto;
    ipAddress: string | null;
  }): Promise<SavedReplyDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [dup] = await tx
        .select({ id: savedReplies.id })
        .from(savedReplies)
        .where(
          and(
            eq(savedReplies.tenantId, input.tenantId),
            eq(savedReplies.shortcut, input.dto.shortcut),
            isNull(savedReplies.deletedAt),
          ),
        )
        .limit(1);

      if (dup) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `Saved reply shortcut "/${input.dto.shortcut}" already exists for this tenant.`,
        );
      }

      const [created] = await tx
        .insert(savedReplies)
        .values({
          tenantId: input.tenantId,
          shortcut: input.dto.shortcut,
          title: input.dto.title,
          bodyBn: input.dto.bodyBn ?? null,
          bodyEn: input.dto.bodyEn,
          channelScope: input.dto.channelScope ?? null,
          createdBy: input.principal.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create saved reply');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.saved_reply_changed',
        entityType: 'saved_reply',
        entityId: created.id,
        afterData: { operation: 'CREATE', shortcut: created.shortcut },
        ipAddress: input.ipAddress,
      });

      return this.toDto(created);
    });
  }

  async updateSavedReply(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    id: string;
    dto: UpdateSavedReplyDto;
    ipAddress: string | null;
  }): Promise<SavedReplyDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(savedReplies)
        .where(
          and(
            eq(savedReplies.tenantId, input.tenantId),
            eq(savedReplies.id, input.id),
            isNull(savedReplies.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Saved reply not found.');
      }

      if (input.dto.shortcut && input.dto.shortcut !== existing.shortcut) {
        const [dup] = await tx
          .select({ id: savedReplies.id })
          .from(savedReplies)
          .where(
            and(
              eq(savedReplies.tenantId, input.tenantId),
              eq(savedReplies.shortcut, input.dto.shortcut),
              isNull(savedReplies.deletedAt),
            ),
          )
          .limit(1);
        if (dup) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            `Saved reply shortcut "/${input.dto.shortcut}" already exists for this tenant.`,
          );
        }
      }

      const [updated] = await tx
        .update(savedReplies)
        .set({
          shortcut: input.dto.shortcut ?? existing.shortcut,
          title: input.dto.title ?? existing.title,
          bodyBn: input.dto.bodyBn !== undefined ? input.dto.bodyBn : existing.bodyBn,
          bodyEn: input.dto.bodyEn ?? existing.bodyEn,
          channelScope:
            input.dto.channelScope !== undefined ? input.dto.channelScope : existing.channelScope,
          updatedAt: new Date(),
        })
        .where(eq(savedReplies.id, existing.id))
        .returning();

      if (!updated) {
        throw new Error('Failed to update saved reply');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.saved_reply_changed',
        entityType: 'saved_reply',
        entityId: updated.id,
        afterData: { operation: 'UPDATE', shortcut: updated.shortcut },
        ipAddress: input.ipAddress,
      });

      return this.toDto(updated);
    });
  }

  async deleteSavedReply(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    id: string;
    ipAddress: string | null;
  }): Promise<{ deleted: boolean }> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(savedReplies)
        .where(
          and(
            eq(savedReplies.tenantId, input.tenantId),
            eq(savedReplies.id, input.id),
            isNull(savedReplies.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Saved reply not found.');
      }

      await tx
        .update(savedReplies)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(savedReplies.id, existing.id));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.saved_reply_changed',
        entityType: 'saved_reply',
        entityId: existing.id,
        afterData: { operation: 'DELETE', shortcut: existing.shortcut },
        ipAddress: input.ipAddress,
      });

      return { deleted: true };
    });
  }
}
