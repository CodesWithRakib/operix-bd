import { describe, expect, it } from 'vitest';
import { buildKnowledgeSearchFilterSpec } from './knowledge-search.service.js';

describe('KnowledgeSearchService filter boundaries (TEST-097)', () => {
  it('forces TENANT_SHARED and excludes RETIRED for client roles', () => {
    const spec = buildKnowledgeSearchFilterSpec({
      isPlatformStaff: false,
      canManageKnowledge: true,
      visibility: 'INTERNAL_ONLY',
      includeRetired: true,
      search: 'delivery charge',
    });

    expect(spec.allowInternalScope).toBe(false);
    expect(spec.allowedVisibility).toEqual(['TENANT_SHARED']);
    expect(spec.excludeRetired).toBe(true);
    expect(spec.searchTerms).toEqual(['delivery', 'charge']);
  });

  it('allows INTERNAL_ONLY + RETIRED visibility only when permitted manager explicitly requests it', () => {
    const defaultStaffSpec = buildKnowledgeSearchFilterSpec({
      isPlatformStaff: true,
      canManageKnowledge: false,
      search: 'steadfast',
    });
    expect(defaultStaffSpec.allowInternalScope).toBe(true);
    expect(defaultStaffSpec.allowedVisibility).toEqual(['INTERNAL_ONLY', 'TENANT_SHARED']);
    expect(defaultStaffSpec.excludeRetired).toBe(true);

    const managerAuditSpec = buildKnowledgeSearchFilterSpec({
      isPlatformStaff: true,
      canManageKnowledge: true,
      includeRetired: true,
    });
    expect(managerAuditSpec.excludeRetired).toBe(false);
  });
});
