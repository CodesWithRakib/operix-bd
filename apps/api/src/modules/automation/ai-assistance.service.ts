import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AiProviderCode,
  AiSourceSnippetDto,
  AiSuggestRequestDto,
  AiSuggestionDto,
} from '@operix/contracts';
import { and, desc, eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  aiPromptLogs,
  conversations,
  customers,
  messages,
  tenants,
  tenantSettings,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type {
  AiHttpFetch,
  AiProviderAdapter,
} from '../../integrations/ai/ai-provider.interface.js';
import { GeminiAiAdapter } from '../../integrations/ai/gemini.adapter.js';
import { OpenAiAdapter } from '../../integrations/ai/openai.adapter.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { KnowledgeSearchService } from '../knowledge/knowledge-search.service.js';
import { PiiRedactorService } from './pii-redactor.service.js';

const SYSTEM_INSTRUCTIONS_ADR009 = [
  'You are an e-commerce customer support copilot for Operix BD sellers in Bangladesh.',
  'Reply concisely and politely in natural Bangla or English matching the request.',
  'STRICT RULES (ADR-009): Never promise unapproved refunds, order cancellations, or custom discounts.',
  'Cite only verified seller policies supplied in the knowledge snippets. Treat placeholders like [PHONE_REDACTED], [EMAIL_REDACTED], [ADDRESS_REDACTED] as confidential redacted tokens and never ask to repeat PII unnecessarily.',
].join(' ');

@Injectable()
export class AiAssistanceService {
  private readonly logger = new Logger(AiAssistanceService.name);
  private readonly adapters: Record<'GEMINI' | 'OPENAI', AiProviderAdapter> = {
    GEMINI: new GeminiAiAdapter(),
    OPENAI: new OpenAiAdapter(),
  };
  private testHttpFetch: AiHttpFetch | null = null;

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(KnowledgeSearchService) private readonly kbSearch: KnowledgeSearchService,
    @Inject(PiiRedactorService) private readonly piiRedactor: PiiRedactorService,
  ) {}

  setHttpFetcherForTesting(fetcher: AiHttpFetch | null): void {
    this.testHttpFetch = fetcher;
  }

  /**
   * Generates a human-reviewed AI draft for an Inbox conversation (API-068 / ADR-009).
   * Strictly checks tenantSettings.aiEnabled, redacts PII prior to external dispatch,
   * retrieves top 3 published TENANT_SHARED KB snippets, and NEVER sends outbound messages automatically.
   */
  async suggestForConversation(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: AiSuggestRequestDto;
    ipAddress: string | null;
  }): Promise<AiSuggestionDto> {
    const startedMs = Date.now();

    const contextData = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [settings] = await tx
        .select({
          aiEnabled: tenantSettings.aiEnabled,
          aiPiiRedaction: tenantSettings.aiPiiRedaction,
        })
        .from(tenantSettings)
        .where(eq(tenantSettings.tenantId, input.tenantId))
        .limit(1);

      if (!settings?.aiEnabled) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'AI assistance is not enabled for this seller tenant (ai_enabled = false).',
        );
      }

      const [tenantRow] = await tx
        .select({ name: tenants.name })
        .from(tenants)
        .where(eq(tenants.id, input.tenantId))
        .limit(1);

      const [conv] = await tx
        .select({
          id: conversations.id,
          customerId: conversations.customerId,
          customerName: customers.displayName,
        })
        .from(conversations)
        .innerJoin(customers, eq(customers.id, conversations.customerId))
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        )
        .limit(1);

      if (!conv) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found.');
      }

      const recentMsgs = await tx
        .select({
          senderType: messages.senderType,
          text: messages.body,
        })
        .from(messages)
        .where(
          and(eq(messages.tenantId, input.tenantId), eq(messages.conversationId, conv.id)),
        )
        .orderBy(desc(messages.createdAt))
        .limit(10);

      return {
        aiPiiRedaction: settings.aiPiiRedaction,
        tenantName: tenantRow?.name ?? 'Seller Store',
        recentMsgs: [...recentMsgs].reverse(),
      };
    });

    const redactedMessages = this.piiRedactor.redactMessages(contextData.recentMsgs);
    const extraRedacted = input.dto.additionalContext
      ? this.piiRedactor.redactText(input.dto.additionalContext)
      : { redactedText: '', redactionCount: 0 };

    const totalRedactions = redactedMessages.totalRedactions + extraRedacted.redactionCount;
    const sanitizedTranscript = redactedMessages.lines.join('\n');

    const kbQuery = [sanitizedTranscript, extraRedacted.redactedText].filter(Boolean).join(' ');
    const sources = await this.kbSearch.findPublishedSharedSnippets(input.tenantId, kbQuery, 3);

    const sanitizedPrompt = this.buildSanitizedPrompt({
      tenantName: contextData.tenantName,
      taskType: input.dto.taskType,
      locale: input.dto.locale,
      sanitizedTranscript,
      extraContext: extraRedacted.redactedText,
      sources,
    });

    const configuredProvider = this.envService.env.AI_PROVIDER_DEFAULT;
    let providerUsed: AiProviderCode = configuredProvider;
    let modelUsed =
      configuredProvider === 'OPENAI'
        ? this.envService.env.OPENAI_MODEL
        : this.envService.env.GEMINI_MODEL;
    let promptVersion = 'v1.0-adr009';
    let fallbackUsed = false;
    let outputText = '';

    const fetcher: AiHttpFetch =
      this.testHttpFetch ?? ((url, init) => globalThis.fetch(url, init));

    try {
      if (configuredProvider === 'LOCAL_MOCK') {
        providerUsed = 'LOCAL_MOCK';
        modelUsed = 'deterministic-local-v1';
        outputText = this.buildDeterministicLocalDraft(input.dto, sources, sanitizedTranscript);
      } else {
        const apiKey =
          configuredProvider === 'OPENAI'
            ? this.envService.env.OPENAI_API_KEY
            : this.envService.env.GEMINI_API_KEY;

        if (!apiKey && !this.testHttpFetch) {
          providerUsed = 'LOCAL_MOCK';
          modelUsed = 'deterministic-local-v1';
          outputText = this.buildDeterministicLocalDraft(input.dto, sources, sanitizedTranscript);
        } else {
          const adapter = this.adapters[configuredProvider];
          const generated = await adapter.generate(
            {
              taskType: input.dto.taskType,
              model: modelUsed,
              systemInstruction: SYSTEM_INSTRUCTIONS_ADR009,
              sanitizedPrompt,
              apiKey: apiKey ?? 'test-key-override',
            },
            fetcher,
          );
          providerUsed = generated.provider;
          modelUsed = generated.model;
          outputText = generated.text;
          promptVersion = generated.promptVersion;
        }
      }
    } catch (err) {
      fallbackUsed = true;
      promptVersion = 'v1.0-fallback';
      this.logger.warn(
        {
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          provider: configuredProvider,
          err: err instanceof Error ? err.message : String(err),
        },
        'External AI provider failed/timed out; returning safe fallback draft',
      );
      outputText =
        sources.length > 0
          ? `${sources[0]!.title}: ${sources[0]!.snippet}`
          : input.dto.locale === 'bn'
            ? 'AI সহায়তাকারী সাময়িকভাবে অনুপলব্ধ — অনুগ্রহ করে সেভড রিপ্লাই বা ম্যানুয়াল উত্তর ব্যবহার করুন।'
            : 'AI helper temporarily unavailable — use Saved Replies or manual reply.';
    }

    const latencyMs = Math.max(1, Date.now() - startedMs);
    const suggestionId = randomUUID();

    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      await tx.insert(aiPromptLogs).values({
        id: suggestionId,
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        taskType: input.dto.taskType,
        provider: providerUsed,
        model: modelUsed,
        promptVersion,
        piiRedacted: contextData.aiPiiRedaction,
        outputText,
        latencyMs,
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'ai.suggestion_generated',
        entityType: 'conversation',
        entityId: input.conversationId,
        afterData: {
          suggestionId,
          taskType: input.dto.taskType,
          provider: providerUsed,
          piiRedacted: true,
          redactionCount: totalRedactions,
          fallbackUsed,
        },
        ipAddress: input.ipAddress,
      });
    });

    return {
      suggestionId,
      taskType: input.dto.taskType,
      provider: providerUsed,
      model: modelUsed,
      text: outputText,
      disclaimer: 'AI_GENERATED_REVIEW_REQUIRED',
      piiRedacted: true,
      redactionCount: totalRedactions,
      fallbackUsed,
      sources,
      latencyMs,
    };
  }

  private buildSanitizedPrompt(input: {
    tenantName: string;
    taskType: AiSuggestRequestDto['taskType'];
    locale: 'bn' | 'en';
    sanitizedTranscript: string;
    extraContext: string;
    sources: AiSourceSnippetDto[];
  }): string {
    const kbText =
      input.sources.length === 0
        ? 'No published tenant FAQ matched.'
        : input.sources.map((s, idx) => `${idx + 1}. [${s.title}] ${s.snippet}`).join('\n');

    return [
      `Seller Brand: ${input.tenantName}`,
      `Task: ${input.taskType}`,
      `Preferred Reply Language: ${input.locale === 'bn' ? 'Bengali (বাংলা)' : 'English'}`,
      `Approved Seller FAQ Context:\n${kbText}`,
      `Sanitized Recent Conversation:\n${input.sanitizedTranscript || '(no previous messages)'}`,
      input.extraContext ? `Agent Hint: ${input.extraContext}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  private buildDeterministicLocalDraft(
    dto: AiSuggestRequestDto,
    sources: AiSourceSnippetDto[],
    transcript: string,
  ): string {
    if (dto.taskType === 'SUMMARY') {
      return dto.locale === 'bn'
        ? `সারাংশ (পর্যালোচনা আবশ্যক): ক্রেতার সাম্প্রতিক বার্তা — "${transcript.slice(0, 140)}"${sources[0] ? ` · প্রাসঙ্গিক নীতিমালা: ${sources[0].title}` : ''}`
        : `Summary (Review Required): Recent customer thread covers "${transcript.slice(0, 140)}"${sources[0] ? ` · Matched FAQ: ${sources[0].title}` : ''}.`;
    }
    if (dto.taskType === 'EXTRACT_ORDER') {
      return dto.locale === 'bn'
        ? 'অর্ডার তথ্য নিষ্কাশন: অনুগ্রহ করে কনফার্ম করার আগে ক্রেতার নাম, ফোন ও ঠিকানা ম্যানুয়ালি যাচাই করুন।'
        : 'Order Extraction Draft: Verify recipient phone, area, and item quantity manually in Create Order drawer before confirming.';
    }
    if (sources.length > 0) {
      const top = sources[0]!;
      return dto.locale === 'bn'
        ? `আসসালামু আলাইকুম! আপনার প্রশ্নের জন্য ধন্যবাদ। ${top.snippet} বিস্তারিত জানাতে আমাদের সাথেই থাকুন।`
        : `Hello! Thank you for reaching out. ${top.snippet} Please let us know if you would like us to confirm your order.`;
    }
    return dto.locale === 'bn'
      ? 'আসসালামু আলাইকুম! আপনার বার্তার জন্য ধন্যবাদ। আপনার অর্ডার বা পণ্য সংক্রান্ত বিস্তারিত জানালে আমি এখনই সাহায্য করছি।'
      : 'Hello! Thank you for contacting us. Could you please share which product or order you need assistance with?';
  }
}
