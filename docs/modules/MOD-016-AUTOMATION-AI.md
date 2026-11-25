# MOD-016 (`M16`) — Workflow Automation & AI

**Execution Phase:** `PHASE-12` | **Requirements:** `REQ-091`–`REQ-096` | **Database Tables:** `DB-104`–`DB-108`, `DB-009`, `DB-033`

---

## 1. Module Purpose
Executes rule-based operational workflows (`Trigger -> Conditions -> Actions`) with immutable version history, loop prevention, and dead-letter recovery, alongside human-supervised AI assistance (intent classification, thread summaries, suggested replies, order-field extraction, FAQ retrieval) governed by strict PII minimization and opt-in policies (`ADR-009`).

## 2. Business Objectives
- Automate repetitive routing, tagging, overdue follow-up tasks, and escalation alerts cleanly without runaway loops.
- Speed up agent typing in Bangla/Banglish/English while guaranteeing zero hallucinated refunds, unauthorized discounts, or unreviewed outbound replies.

## 3. Actors & Permissions
- `OPERATIONS_MANAGER`, `PLATFORM_OWNER`, `PLATFORM_ADMIN`: `PERM-093`–`PERM-095` (`automation.workflows.*`, `automation.runs.retry`).
- `TEAM_LEAD`, `CLIENT_MANAGER`: `PERM-093` (Read runs & workflows).
- `CLIENT_OWNER`: `PERM-093`, `PERM-077` (`client_approvals` for enabling AI on tenant).
- `OPERATIONS_EXECUTIVE`: Calls `API-068` (`POST /conversations/:id/ai-suggest`) inside Inbox (`PERM-038`).

## 4. Functional Requirements
- `REQ-091`: Versioned workflow definitions (`automation_workflows`, `automation_versions`)—active versions are immutable; editing clones a new `DRAFT` version.
- `REQ-092`: Deterministic workflow runner logging every run (`automation_runs`) & step (`automation_run_steps`), enforcing `maxDepth = 5`, deduplication, retry, and DLQ inspection.
- `REQ-093`: Vendor-agnostic `AiProvider` adapter supporting `SUGGEST_REPLY`, `SUMMARY`, `CLASSIFY`, `EXTRACT_ORDER`, `FAQ_RETRIEVAL`, and `DUPLICATE_WARNING`.
- `REQ-094`: Require explicit `tenant_settings.ai_enabled = true` (`client_approvals`) + PII redaction (`ai_pii_redaction = true` strips phone/email/street addresses before LLM dispatch) + `ai_prompt_logs` telemetry.
- `REQ-095`: Label every AI suggestion clearly as `"AI-Generated — Review Before Sending"` and block AI from executing refunds, cancellations, invoice edits, or unapproved outbound messaging.
- `REQ-096`: Graceful fallback ensuring AI timeouts/errors leave manual Inbox and Knowledge search 100% functional.

## 5. Detailed User Stories
- As an **Operations Manager**, I activate Workflow v2: *"When a new Messenger thread includes 'delivery charge' AND is unassigned -> assign to Dhaka Sales Team + add tag `delivery-inquiry`"*. Later edits create v3 without breaking running v2 jobs.
- As an **Operations Executive**, I click "Suggest Reply" (`API-068`); the AI drafts a polite Bangla answer citing the tenant's published Knowledge Base delivery rates into my editor box—it NEVER auto-sends until I review, edit, and hit Send.

## 6. Complete User Workflows
1. **Workflow Trigger Execution (`automation-execution`):** Outbox event arrives (`depth = N`) -> checks `depth <= 5` (if `> 5`, aborts with `LOOP_GUARD_ABORT` & alerts admin) -> loads `ACTIVE` versions matching `trigger_event` -> evaluates JSON condition AST (`AND`/`OR`/`equals`/`contains`) -> executes allowed actions (`ASSIGN_TASK`, `ADD_TAG`, `NOTIFY_USER`, `CREATE_FOLLOWUP`, `REQUEST_APPROVAL`, `GENERATE_REPORT`) -> writes `automation_run_steps`.
2. **AI Suggestion (`API-068`):** Checks `tenant_settings.ai_enabled === true` -> loads last 10 sanitized messages + top 3 published `TENANT_SHARED` KB snippets (`MOD-017`) -> runs `PiiRedactor.redact()` replacing BD phones (`017...`), emails, and street addresses with `[PHONE_REDACTED]`, `[ADDRESS_REDACTED]` -> invokes `AiProvider` (15s timeout) -> inserts `ai_prompt_logs` -> returns editable draft to UI.

## 7. Frontend Pages & Components
- `UI-055` `/app/automation/workflows`, `UI-056` `/app/automation/workflows/[id]` & `/app/automation/runs`
- Inbox `AiSuggestBar` inside `UI-023` (`/app/inbox/[conversationId]`).

## 8. Backend Modules & Services
- `modules/automation/`: `workflows.controller.ts`, `workflows.service.ts`, `workflow-runner.service.ts`, `workflow.processor.ts`, `ai-assistance.service.ts`, `pii-redactor.service.ts`.
- `integrations/ai/`: `AiProvider` interface (`GeminiAdapter`, `OpenAiAdapter`).

## 9. Database Entities & Relationships
- `DB-104` `automation_workflows`, `DB-105` `automation_versions`, `DB-106` `automation_runs`, `DB-107` `automation_run_steps`, `DB-108` `ai_prompt_logs`.

## 10. API Endpoints
`API-068`, `API-135`, `API-136`.

## 11. Request DTOs
- `CreateWorkflowDto: { name, triggerEvent, definitionJson: { conditions[], actions[] } }`
- `AiSuggestDto: { taskType: 'SUGGEST_REPLY'|'SUMMARY'|'EXTRACT_ORDER' }`

## 12. Response DTOs
- `WorkflowDto`, `WorkflowRunDetailDto` (`{ run, steps[] }`), `AiSuggestionDto` (`{ suggestionId, text, sources[], disclaimer: 'AI_GENERATED_REVIEW_REQUIRED' }`).

## 13. Validation Rules
- `definitionJson.actions` allowlist explicitly EXCLUDES `AUTO_REFUND`, `AUTO_CANCEL_ORDER`, `AUTO_MODIFY_INVOICE`, `AUTO_SEND_OUTSIDE_24H`.
- Editing an `ACTIVE` version is rejected (`422`); must create `version + 1`.

## 14. Business Rules
- AI NEVER sends customer messages automatically by default (`ADR-009`).
- AI provider failure returns clean fallback message (`"AI helper temporarily unavailable — use Saved Replies or manual reply"`), never HTTP 500 crashing the Inbox!

## 15. State Transitions
- `automation_versions`: `DRAFT` -> `ACTIVE` -> `ARCHIVED` (immutable once `ACTIVE`).
- `automation_runs`: `RUNNING` -> `SUCCEEDED` | `FAILED` | `DEAD_LETTERED`.

## 16. Error & Edge Cases
- Self-triggering workflow (e.g., `order.updated` action updates order -> triggers `order.updated`) stopped cleanly at `depth > 5` (`CHK(depth <= 5)` in PostgreSQL + runner guard).
- Tenant has `ai_enabled = false` -> `API-068` returns `403 SUBSCRIPTION_LIMIT_EXCEEDED` / feature disabled.

## 17. Loading, Empty, Success & Failure UI States
- Draft badge with subtle lavender tint (`AI Suggested — Edit before sending`); run step timeline highlighting failed step error message + Retry button.

## 18. Notifications & Events
- `automation.run_failed` alerts Operations Manager / Platform Admin when dead-lettered.

## 19. Background Jobs
- `automation-execution` (`workflow.evaluate`, `workflow.step`), `ai-assistance` (`ai.classify`, `ai.summarize`).

## 20. Security & Tenant-Isolation Requirements
- RLS on `DB-104`–`108`; PII redactor mandatory before external AI API calls; `ai_prompt_logs` stores `pii_redacted = true` verification and prompt version.

## 21. Audit Logging Requirements
- Audited: `automation.workflow_activated`, `automation.run_retried`, `ai.suggestion_generated`, `clients.settings_updated` (AI opt-in).

## 22. Unit Tests
- `TEST-091` (Unit): `WorkflowRunner` aborts infinite recursion at `depth = 5` and validates condition AST deterministically.
- `TEST-092` (Unit): `PiiRedactorService` strips BD phones (`+8801712345678`, `01812-345678`), emails, and addresses cleanly before LLM call.

## 23. Integration Tests
- `TEST-093` (Integration): Activating workflow v2 archives v1 cleanly; attempting `PATCH` on `ACTIVE` version fails `422`.
- `TEST-094` (Integration): `API-068` blocked when `tenant_settings.ai_enabled = false`; mocked AI timeout degrades cleanly without blocking Inbox send.

## 24. E2E Tests
- `TEST-095` (Frontend): AI suggestion inserts editable draft with mandatory disclaimer and never auto-dispatches.
- `TEST-096` (E2E): Trigger event fires workflow -> logs run steps -> dead-lettered step inspected and retried cleanly.

## 25. Acceptance Criteria
- Versions immutable post-activation; every run logs inputs/actions/result/error; loop prevention enforced; AI labeled and human-reviewed; tenant opt-in & PII redaction enforced.

## 26. Dependencies on Other Modules
- `MOD-002` (Tenant AI opt-in), `MOD-003` (Inbox suggestions), `MOD-017` (KB RAG retrieval), `MOD-009` (Task creation).

## 27. External Integration Dependencies
- LLM API key (`Gemini` / `OpenAI` `REQUIRES_CREDENTIALS`); full manual fallback when unavailable.

## 28. Definition of Done
- `DB-104`–`108` migrated with RLS, `WorkflowRunner` & `PiiRedactor` unit-tested, `UI-055`/`056` + Inbox AI bar complete, `TEST-091`–`096` passing.
