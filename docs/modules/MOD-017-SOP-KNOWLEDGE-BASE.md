# MOD-017 (`M17`) — SOP & Knowledge Base

**Execution Phase:** `PHASE-12` | **Requirements:** `REQ-097`–`REQ-102` | **Database Tables:** `DB-109`–`DB-112`

---

## 1. Module Purpose
Stores versioned internal Operix Standard Operating Procedures (SOPs) and client-specific seller FAQs, courier rules, and product scripts with strict internal/client visibility boundaries, full-text Bangla/English search, mandatory employee read-acknowledgments, and content review expiry alerts.

## 2. Business Objectives
- Ensure all executives follow consistent, up-to-date seller policies without searching scattered Google Docs or WhatsApp chats.
- Guarantee critical SOP updates are formally acknowledged by assigned staff.

## 3. Actors & Permissions
- `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `OPERATIONS_MANAGER`, `TEAM_LEAD`, `QA_REVIEWER`: `PERM-096`–`PERM-097` (`knowledge.articles.read`, `knowledge.articles.manage`).
- `CLIENT_OWNER`, `CLIENT_MANAGER`: `PERM-096`–`097` strictly for `tenant_id = ownTenant AND visibility = 'TENANT_SHARED'`.
- `OPERATIONS_EXECUTIVE`, `SALES_AGENT`, `SUPPORT_AGENT`, `FINANCE_MANAGER`, `CLIENT_STAFF`: `PERM-096` (Read permitted scope + `API-138` acknowledge).

## 4. Functional Requirements
- `REQ-097`: Categorized, tagged Markdown articles (`knowledge_categories`, `knowledge_articles`) scoped either globally (`INTERNAL_ONLY` platform SOPs) or to a specific tenant (`TENANT_SHARED` seller policies/FAQs).
- `REQ-098`: Versioned content (`knowledge_versions`); retiring an article (`status = 'RETIRED'`) immediately excludes it from active Inbox search and AI RAG retrieval.
- `REQ-099`: Enforce visibility boundaries so `INTERNAL_ONLY` Operix SOPs/coaching guides are never visible to Client Portal users or leaked into client AI responses.
- `REQ-100`: PostgreSQL `tsvector` GIN full-text search across titles, tags, and bodies directly from Inbox (`UI-023`) and COD workspace (`UI-028`).
- `REQ-101`: Track mandatory `employee_acknowledgments` linked to exact `article_version_id`; publishing a major version with `requiresAcknowledgment = true` prompts pending staff acknowledgments.
- `REQ-102`: Flag articles past `review_due_at` for content owner verification.

## 5. Detailed User Stories
- As an **Operations Manager**, I update the *"Steadfast Return Pickup SOP"* to v3 with `requiresAcknowledgment = true`; assigned executives see a persistent banner until they click "I have read and understood v3".
- As a **Client Owner**, I publish a `TENANT_SHARED` delivery-charge FAQ in `/portal` (or via Ops Manager) so agents and AI suggestions immediately cite the updated Dhaka/Outside-Dhaka rates.

## 6. Complete User Workflows
1. **Publish & Acknowledge (`API-137`, `API-138`):** Author creates/updates article -> creates `knowledge_versions` (`version + 1`), builds `search_vector`, sets `status = 'PUBLISHED'`, updates `knowledge_articles.current_version_id` -> if `requires_acknowledgment = true`, notifies active employees assigned to scope -> employee opens article and submits `API-138` inserting `employee_acknowledgments` (`UQ(employee_id, article_version_id)`).
2. **Search Integration:** Inbox sidebar search calls `GET /knowledge/articles?search=delivery&status=PUBLISHED` -> RLS + visibility filter returns only permitted non-retired articles for current tenant + Operix internal SOPs (if staff actor).

## 7. Frontend Pages & Components
- `UI-057` `/app/knowledge/{articles,articles/[id],categories}` (`KnowledgeExplorer`, `MarkdownEditorPreview`, `VersionDiffDrawer`, `PendingAcknowledgmentBanner`, `ReviewDueAlertList`)
- Embedded quick-search drawer in `UI-023` Inbox & `UI-028` COD Verification.

## 8. Backend Modules & Services
- `modules/knowledge/`: `knowledge.controller.ts`, `knowledge.service.ts`, `knowledge-search.service.ts`, `acknowledgments.service.ts`.

## 9. Database Entities & Relationships
- `DB-109` `knowledge_categories`, `DB-110` `knowledge_articles`, `DB-111` `knowledge_versions`, `DB-112` `employee_acknowledgments`.

## 10. API Endpoints
`API-137`, `API-138`.

## 11. Request DTOs
- `SaveKnowledgeArticleDto: { categoryId, title, visibility, bodyMarkdown, tags[], requiresAcknowledgment, reviewDueAt?, status }`
- `AcknowledgeArticleDto: { versionId }`

## 12. Response DTOs
- `KnowledgeArticleDto: { id, title, visibility, status, currentVersion, requiresAcknowledgment, userAcknowledgedCurrentVersion, reviewDueAt, isReviewOverdue }`

## 13. Validation Rules
- Client users CANNOT create or view `visibility = 'INTERNAL_ONLY'` (`403 PERMISSION_DENIED`).
- `bodyMarkdown` sanitized via strict Markdown renderer (no raw executable `<script>` HTML in UI!).

## 14. Business Rules
- `RETIRED` articles remain accessible strictly in historical audit/version views (`?includeRetired=true` for managers), NEVER returned in Inbox search, saved-reply suggestions, or AI FAQ retrieval (`MOD-016`).

## 15. State Transitions
- `knowledge_articles.status`: `DRAFT` -> `PUBLISHED` -> `RETIRED` -> `PUBLISHED` (re-publish creates new version).

## 16. Error & Edge Cases
- Unassigned staff searching Tenant B's `TENANT_SHARED` knowledge -> blocked by `TenantMembershipGuard` + RLS (`403`).
- Acknowledging an outdated version when v3 is live -> rejected (`422`) or explicitly mapped to `versionId` while current v3 stays unacknowledged.

## 17. Loading, Empty, Success & Failure UI States
- Markdown skeleton; "No SOP articles match search" empty state; amber "Review Overdue" badge on stale articles.

## 18. Notifications & Events
- `knowledge.acknowledgment_required`, `knowledge.review_overdue`.

## 19. Background Jobs
- Weekly scheduler checks `review_due_at <= CURRENT_DATE` and notifies article creators/Ops Manager.

## 20. Security & Tenant-Isolation Requirements
- Dual-scope RLS on `DB-109`–`111`; strict XSS sanitization on Markdown rendering; `INTERNAL_ONLY` filter enforced at SQL level for client roles.

## 21. Audit Logging Requirements
- Audited: `knowledge.article_saved`, `knowledge.article_retired`, `knowledge.acknowledged`.

## 22. Unit Tests
- `TEST-097` (Unit): Search query builder filters out `RETIRED` articles and separates `INTERNAL_ONLY` from `TENANT_SHARED`.
- `TEST-098` (Unit): Markdown XSS sanitizer strips `<script>` and `onerror=` attributes.

## 23. Integration Tests
- `TEST-099` (Integration): Client user querying `INTERNAL_ONLY` article ID receives `403`/`404`.
- `TEST-100` (Integration): Publishing v2 with `requiresAcknowledgment=true` resets `userAcknowledgedCurrentVersion` to `false` until employee acknowledges v2.

## 24. E2E Tests
- `TEST-101` (Frontend): Inbox sidebar KB search inserts snippet into reply composer cleanly.
- `TEST-102` (E2E): Author publishes SOP v2 -> Executive acknowledges -> Manager verifies 100% team acknowledgment report.

## 25. Acceptance Criteria
- Staff sees only permitted internal/client knowledge; updated versions trigger acknowledgment; retired instructions never suggested as current.

## 26. Dependencies on Other Modules
- `MOD-003` (Inbox KB drawer), `MOD-005` (COD scripts), `MOD-009` (Employee profile link), `MOD-016` (AI FAQ retrieval).

## 27. External Integration Dependencies
- None.

## 28. Definition of Done
- `DB-109`–`112` migrated with GIN search index & RLS, XSS-safe UI `UI-057`, `TEST-097`–`102` passing.
