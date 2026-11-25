import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import { ChannelTypeSchema, type ChannelType } from './enums.js';
import { BdPhoneSchema, maskBdPhone } from './phone.js';

export function maskEmail(rawEmail: string): string {
  const trimmed = rawEmail.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) {
    return '***';
  }
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  return `${local[0] ?? '*'}***@${domain}`;
}

export function maskAddressSummary(district: string | null, area: string | null): string | null {
  if (district && area) {
    return `${area}, ${district} (full address restricted)`;
  }
  if (district) {
    return `${district} (full address restricted)`;
  }
  return null;
}

export const CustomerQuerySchema = OffsetPaginationQuerySchema.extend({
  phone: z.string().trim().max(32).optional(),
  channel: ChannelTypeSchema.optional(),
  includeMerged: z.coerce.boolean().optional(),
});
export type CustomerQueryDto = z.infer<typeof CustomerQuerySchema>;

export const CustomerDetailQuerySchema = z.object({
  revealPii: z.coerce.boolean().optional(),
});
export type CustomerDetailQueryDto = z.infer<typeof CustomerDetailQuerySchema>;

export const CreateCustomerSchema = z
  .object({
    displayName: z.string().trim().min(2, 'Customer name is required').max(255),
    phone: BdPhoneSchema.optional().or(z.literal('')),
    email: z.string().trim().email('Valid email required').max(255).optional().or(z.literal('')),
    district: z.string().trim().max(80).optional(),
    area: z.string().trim().max(120).optional(),
    addressLine: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(3000).optional(),
    identity: z
      .object({
        channel: ChannelTypeSchema,
        externalUserId: z.string().trim().min(1).max(255),
        displayName: z.string().trim().max(255).optional(),
        avatarUrl: z.string().trim().url().max(1000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CreateCustomerDto = z.infer<typeof CreateCustomerSchema>;

export const UpdateCustomerSchema = z
  .object({
    displayName: z.string().trim().min(2).max(255).optional(),
    phone: BdPhoneSchema.nullable().optional().or(z.literal('')),
    email: z.string().trim().email().max(255).nullable().optional().or(z.literal('')),
    district: z.string().trim().max(80).nullable().optional(),
    area: z.string().trim().max(120).nullable().optional(),
    addressLine: z.string().trim().max(500).nullable().optional(),
    notes: z.string().trim().max(3000).nullable().optional(),
  })
  .strict();
export type UpdateCustomerDto = z.infer<typeof UpdateCustomerSchema>;

export const MergeCustomerSchema = z
  .object({
    sourceCustomerId: z.string().uuid('Select a valid duplicate customer profile'),
  })
  .strict();
export type MergeCustomerDto = z.infer<typeof MergeCustomerSchema>;

export const LinkCustomerIdentitySchema = z
  .object({
    channel: ChannelTypeSchema,
    externalUserId: z.string().trim().min(1).max(255),
    displayName: z.string().trim().max(255).optional(),
    avatarUrl: z.string().trim().url().max(1000).optional(),
  })
  .strict();
export type LinkCustomerIdentityDto = z.infer<typeof LinkCustomerIdentitySchema>;

export interface CustomerIdentityDto {
  id: string;
  customerId: string;
  channel: ChannelType;
  externalUserId: string;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
}

export interface CustomerSummaryDto {
  id: string;
  tenantId: string;
  displayName: string;
  phoneMasked: string | null;
  emailMasked: string | null;
  defaultDistrict: string | null;
  defaultArea: string | null;
  addressMasked: string | null;
  totalOrdersCount: number;
  rtoCount: number;
  mergedIntoCustomerId: string | null;
  channels: ChannelType[];
  canRevealPii: boolean;
  piiUnmasked: boolean;
  phone: string | null;
  email: string | null;
  addressLine: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerDetailDto extends CustomerSummaryDto {
  notes: string | null;
  identities: CustomerIdentityDto[];
}

export { maskBdPhone };
