import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  KnowledgeArticleStatusSchema,
  KnowledgeVisibilitySchema,
  type KnowledgeArticleStatus,
  type KnowledgeVisibility,
} from './enums.js';

/**
 * Strips executable HTML, script blocks, inline event handlers, and javascript: URIs
 * from Markdown content while keeping safe Markdown formatting intact (TEST-098).
 */
export function sanitizeKnowledgeMarkdown(raw: string): string {
  if (!raw) return '';
  let out = raw;
  // Remove complete dangerous blocks
  out = out.replace(/<\s*(script|iframe|object|embed|style|svg)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  // Remove self-closing / standalone dangerous tags
  out = out.replace(/<\s*\/?\s*(script|iframe|object|embed|style|svg|link|meta|base)\b[^>]*>/gi, '');
  // Strip inline event handlers like onerror="...", onload='...', onclick=...
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Neutralize javascript:, vbscript:, data:text/html in Markdown/HTML links
  out = out.replace(/(javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, 'blocked:');
  return out.trim();
}

/**
 * Extracts a clean plaintext reply snippet from sanitized Markdown for Inbox insertion.
 */
export function extractMarkdownSnippet(markdown: string, maxLen = 280): string {
  const sanitized = sanitizeKnowledgeMarkdown(markdown);
  const plain = sanitized
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]+/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function isKnowledgeArticleOverdue(
  reviewDueAt: string | null,
  status: KnowledgeArticleStatus,
  now = new Date(),
): boolean {
  if (!reviewDueAt || status === 'RETIRED') return false;
  const parsed = Date.parse(reviewDueAt);
  if (Number.isNaN(parsed)) return false;
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return parsed < todayUtc;
}

export const CreateKnowledgeCategorySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    visibility: KnowledgeVisibilitySchema.default('TENANT_SHARED'),
    sortOrder: z.number().int().min(0).max(1000).default(0),
  })
  .strict();
export type CreateKnowledgeCategoryDto = z.infer<typeof CreateKnowledgeCategorySchema>;

export const SaveKnowledgeArticleSchema = z
  .object({
    categoryId: z.string().uuid(),
    title: z.string().trim().min(2).max(255),
    visibility: KnowledgeVisibilitySchema.default('TENANT_SHARED'),
    bodyMarkdown: z.string().trim().min(3).max(50000),
    tags: z.array(z.string().trim().min(1).max(48)).max(20).default([]),
    requiresAcknowledgment: z.boolean().default(false),
    reviewDueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').nullable().optional(),
    status: KnowledgeArticleStatusSchema.default('PUBLISHED'),
  })
  .strict();
export type SaveKnowledgeArticleDto = z.infer<typeof SaveKnowledgeArticleSchema>;

export const UpdateKnowledgeArticleSchema = z
  .object({
    categoryId: z.string().uuid().optional(),
    title: z.string().trim().min(2).max(255).optional(),
    bodyMarkdown: z.string().trim().min(3).max(50000).optional(),
    tags: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
    requiresAcknowledgment: z.boolean().optional(),
    reviewDueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').nullable().optional(),
    status: KnowledgeArticleStatusSchema.optional(),
  })
  .strict();
export type UpdateKnowledgeArticleDto = z.infer<typeof UpdateKnowledgeArticleSchema>;

export const KnowledgeArticlesQuerySchema = OffsetPaginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  categoryId: z.string().uuid().optional(),
  visibility: KnowledgeVisibilitySchema.optional(),
  status: KnowledgeArticleStatusSchema.optional(),
  includeRetired: z.coerce.boolean().optional(),
  overdueOnly: z.coerce.boolean().optional(),
}).strict();
export type KnowledgeArticlesQueryDto = z.infer<typeof KnowledgeArticlesQuerySchema>;

export const AcknowledgeArticleSchema = z
  .object({
    versionId: z.string().uuid(),
  })
  .strict();
export type AcknowledgeArticleDto = z.infer<typeof AcknowledgeArticleSchema>;

export interface KnowledgeCategoryDto {
  id: string;
  tenantId: string | null;
  name: string;
  visibility: KnowledgeVisibility;
  sortOrder: number;
  createdAt: string;
}

export interface KnowledgeVersionDto {
  id: string;
  articleId: string;
  version: number;
  bodyMarkdown: string;
  tags: string[];
  publishedBy: string | null;
  createdAt: string;
}

export interface KnowledgeArticleDto {
  id: string;
  tenantId: string | null;
  categoryId: string;
  categoryName: string;
  title: string;
  visibility: KnowledgeVisibility;
  status: KnowledgeArticleStatus;
  currentVersionId: string | null;
  currentVersion: number;
  bodyMarkdown: string;
  snippet: string;
  tags: string[];
  requiresAcknowledgment: boolean;
  userAcknowledgedCurrentVersion: boolean;
  reviewDueAt: string | null;
  isReviewOverdue: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeArticleDetailDto extends KnowledgeArticleDto {
  versions: KnowledgeVersionDto[];
  acknowledgmentStats: {
    acknowledgedCount: number;
    totalActiveEmployees: number;
  };
}

export interface KnowledgeAckReportRowDto {
  articleId: string;
  title: string;
  currentVersion: number;
  visibility: KnowledgeVisibility;
  requiresAcknowledgment: boolean;
  acknowledgedCount: number;
  totalActiveEmployees: number;
  completionPercent: number;
}
