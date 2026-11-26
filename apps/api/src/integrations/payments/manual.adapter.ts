import { Injectable } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception.js';

@Injectable()
export class ManualPaymentAdapter {
  validateReferenceFormat(provider: 'MANUAL_MFS' | 'MANUAL_BANK', reference: string): string {
    const normalized = reference.trim().toUpperCase();
    if (normalized.length < 3) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `${provider} reference / TxID must be at least 3 characters.`,
      );
    }
    return normalized;
  }

  assertProofObjectScoped(tenantId: string, proofObjectKey: string | null | undefined): string | null {
    if (!proofObjectKey) return null;
    const trimmed = proofObjectKey.trim();
    if (!trimmed) return null;
    if (trimmed.includes('..') || !trimmed.startsWith(`tenants/${tenantId}/`)) {
      throw new DomainException(
        'TENANT_SCOPE_VIOLATION',
        'Payment proof objectKey must reside within the active tenant storage prefix.',
      );
    }
    return trimmed;
  }
}
