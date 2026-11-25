import { Inject, Injectable } from '@nestjs/common';
import type { CreateInternalNoteDto, InternalNoteDto, OffsetPaginationQuery } from '@operix/contracts';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { conversations, internalNotes, users } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { ConversationsService } from './conversations.service.js';

@Injectable()
export class InternalNotesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(ConversationsService) private readonly conversationsService: ConversationsService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  private assertStaffOnly(principal: AuthenticatedPrincipal): void {
    const hasClientRole = principal.roles.some((r) => r.roleCategory === 'CLIENT');
    if (!principal.isPlatformStaff || hasClientRole) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Internal notes are restricted to Operix platform operations staff and cannot be accessed by client users.',
      );
    }
  }

  async listNotes(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    conversationId: string,
    query: OffsetPaginationQuery,
  ): Promise<PaginatedResult<InternalNoteDto>> {
    this.assertStaffOnly(principal);

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.id, conversationId)))
        .limit(1);

      if (!convo) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found.');
      }

      this.conversationsService.assertConversationAccess(
        principal,
        'inbox.internal_notes.read',
        convo.assignedUserId,
      );

      const whereClause = and(
        eq(internalNotes.tenantId, tenantId),
        eq(internalNotes.conversationId, conversationId),
      );

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(internalNotes)
        .where(whereClause);

      const total = countRow?.total ?? 0;
      const offset = (query.page - 1) * query.limit;

      const rows = await tx
        .select({
          id: internalNotes.id,
          tenantId: internalNotes.tenantId,
          conversationId: internalNotes.conversationId,
          authorUserId: internalNotes.authorUserId,
          authorName: users.fullName,
          body: internalNotes.body,
          createdAt: internalNotes.createdAt,
          updatedAt: internalNotes.updatedAt,
        })
        .from(internalNotes)
        .innerJoin(users, eq(users.id, internalNotes.authorUserId))
        .where(whereClause)
        .orderBy(desc(internalNotes.createdAt), desc(internalNotes.id))
        .limit(query.limit)
        .offset(offset);

      const data: InternalNoteDto[] = rows
        .reverse()
        .map((r) => ({
          id: r.id,
          tenantId: r.tenantId,
          conversationId: r.conversationId,
          authorUserId: r.authorUserId,
          authorName: r.authorName,
          body: r.body,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        }));

      return new PaginatedResult(data, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async createNote(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: CreateInternalNoteDto;
    ipAddress: string | null;
  }): Promise<InternalNoteDto> {
    this.assertStaffOnly(input.principal);

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        )
        .limit(1);

      if (!convo) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found.');
      }

      this.conversationsService.assertConversationAccess(
        input.principal,
        'inbox.internal_notes.create',
        convo.assignedUserId,
      );

      const [created] = await tx
        .insert(internalNotes)
        .values({
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          authorUserId: input.principal.userId,
          body: input.dto.body.trim(),
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create internal note');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.note_created',
        entityType: 'internal_note',
        entityId: created.id,
        afterData: { conversationId: input.conversationId },
        ipAddress: input.ipAddress,
      });

      return {
        id: created.id,
        tenantId: created.tenantId,
        conversationId: created.conversationId,
        authorUserId: created.authorUserId,
        authorName: input.principal.fullName,
        body: created.body,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }
}
