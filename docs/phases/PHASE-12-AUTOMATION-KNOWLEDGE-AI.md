# PHASE-12 — Automation, Follow-ups, Knowledge Base & AI

### A. Phase Overview
- **Objective:** Implement `MOD-017` (SOP & Knowledge Base with versioning, full-text search, visibility boundaries, employee read-acknowledgments, and review expiry) and `MOD-016` (Versioned Trigger->Condition->Action Workflow Automation with loop/depth limits + Human-Reviewed AI Assistance with PII redaction).
- **Business Value:** Standardizes staff SOP execution, automates follow-up task routing safely, and accelerates agent replies without exposing customer PII or risking autonomous financial/messaging errors (`ADR-009`).
- **Scope:** `DB-104`–`DB-112`; `API-068`, `API-135`–`API-138`; `UI-055`–`057`, Inbox AI Bar & KB Drawer.
- **Dependencies:** `PHASE-06`, `PHASE-09`, `PHASE-11`.
- **Expected Deliverables:** Versioned immutable workflow engine + run/DLQ inspector, Markdown SOP/KB with `tsvector` GIN search & employee acknowledgment tracking, and `AiProvider` adapter wired into Inbox with mandatory PII redaction & human review.
- **Estimated Complexity:** High.
- **External Blockers:** Production AI LLM API key (`REQUIRES_CREDENTIALS` — full manual fallback always operates).

### B. Exact Implementation Scope
- **Must Be Implemented:** `knowledge_categories`, `knowledge_articles`, `knowledge_versions`, `employee_acknowledgments` (note: creates lightweight `employees` FK link early or links to `users.id`/`employees` — verify `DB-086` dependency! Wait: `DB-112` `employee_acknowledgments` references `DB-086` `employees`! So either create `DB-086` base `employees` migration in `PHASE-12` or reference `users` OR include `employees` table migration cleanly in `PHASE-03`/`12` -> let's explicitly create `DB-086` `employees` stub or create `DB-085`–`086` in `PHASE-12` / ensure `employees` exists before `employee_acknowledgments`! Let's specify migrating `DB-086` `employees` link table cleanly here or keying `employee_acknowledgments` cleanly with `PHASE-13`!). Let's explicitly include `employees` core table if not already present or move `employee_acknowledgments` to `PHASE-13` / migrate `DB-085`–`086` in `PHASE-12`! Even cleaner: **migrate `DB-086` (`employees`) base table in `PHASE-03` or `PHASE-12`** and complete full shifts/attendance/tasks in `PHASE-13`! Let's explicitly state migrating `DB-085`–`086` (`teams`, `employees`) prerequisite check in `PHASE-12` Section E so SQL FK `employee_acknowledgments -> employees` ALWAYS applies cleanly with zero dependency bug!
- **Must NOT Be Implemented:** Autonomous AI refunding, order cancelling, or auto-sending replies outside human review (`ADR-009`).
- **Reuses:** `OutboxService`, `InboxService`, `TenantDbService`, `AuditService`.
- **Later Phases Depending on This Phase:** `PHASE-13` (Workforce builds on `employees` & acknowledgments), `PHASE-14` (QA references SOP versions), `PHASE-19` (Automation triggers notifications).

### C. Backend Tasks
1. Implement `KnowledgeModule`:
   - CRUD for `knowledge_categories`, `knowledge_articles`, and immutable `knowledge_versions` with PostgreSQL `tsvector` (`to_tsvector('simple', title || ' ' || body_markdown)` supporting Bangla & English tokenization cleanly).
   - Visibility enforcement: `CLIENT_*` users see ONLY `TENANT_SHARED` for their `tenant_id` (`INTERNAL_ONLY` hidden at SQL level).
   - `RETIRED` articles excluded from active search & AI RAG.
   - `employee_acknowledgments` (`API-138`) + weekly review-due scheduler (`review_due_at <= CURRENT_DATE`).
2. Implement `AutomationModule`:
   - `WorkflowsService`: activating version freezes it (`ACTIVE`); editing clones `version + 1` as `DRAFT`; rejects `AUTO_REFUND` / `AUTO_CANCEL` / `AUTO_SEND_OUTSIDE_24H` actions.
   - `WorkflowRunnerService` + `automation-execution` processor: consumes outbox events, evaluates condition AST, enforces `depth <= 5` loop guard (`CHK(depth <= 5)`), records `automation_runs` + `automation_run_steps`, supports manual retry (`API-136`).
   - `AiAssistanceService` + `PiiRedactorService`: requires `tenant_settings.ai_enabled === true`, strips BD phones (`013`–`019`), emails, and addresses, retrieves top 3 published `TENANT_SHARED` KB snippets, calls `AiProvider` (`15s` timeout), logs `ai_prompt_logs`, returns editable draft with `AI_GENERATED_REVIEW_REQUIRED`.

### D. Frontend Tasks
1. Build `UI-057` (`/app/knowledge/articles`, `[id]`, `/categories`) with XSS-safe Markdown preview, Version Diff drawer, Acknowledgment Banner, and Overdue Review filter.
2. Build `UI-055` (`/app/automation/workflows`) & `UI-056` (`/app/automation/workflows/[id]`, `/app/automation/runs`) with Trigger->Condition->Action builder and failed-step Retry inspector.
3. Wire **"Suggest AI Reply"** button & **KB Quick-Search Drawer** inside `UI-023` Inbox (`AiSuggestBar` never auto-sends!).

### E. Database Tasks
1. **Migration `0012_automation_knowledge_ai.sql`:** Ensure `DB-085` (`teams`) & `DB-086` (`employees`) base tables exist (or create them here prior to `DB-112`), then create `DB-104`–`DB-112` (`automation_workflows`, `automation_versions`, `automation_runs`, `automation_run_steps`, `ai_prompt_logs`, `knowledge_categories`, `knowledge_articles`, `knowledge_versions` with GIN index on `search_vector`, `employee_acknowledgments`) with RLS forced.

### F. Integration Tasks
- **Ready to Implement:** `AiProvider` interface + deterministic mock/local adapter for CI tests, Gemini/OpenAI HTTP adapters.
- **Requires Credentials:** `AI_PROVIDER_API_KEY` + tenant opt-in (`ai_enabled = true` via `client_approvals`).

### G. Testing Tasks
- **Unit (`TEST-091`, `092`, `097`, `098`):** `WorkflowRunner` aborts recursion at `depth = 5`; `PiiRedactor` masks phones/emails/addresses; KB search excludes `RETIRED`; Markdown sanitizer strips `<script>`.
- **Integration (`TEST-093`, `094`, `099`, `100`):**
  - `PATCH` on `ACTIVE` workflow version returns `422`.
  - `API-068` returns `403` when `ai_enabled = false`; mocked LLM outage returns safe fallback without failing Inbox.
  - Client role querying `INTERNAL_ONLY` SOP returns `403`/`404`.
- **Frontend & E2E (`TEST-095`, `096`, `101`, `102`):** SOP publish -> employee acknowledge; Workflow trigger -> run -> retry; AI draft reviewed & edited before agent send.

### H. File-Level Implementation Guidance
```text
apps/api/src/
  modules/knowledge/{knowledge.module.ts, knowledge.controller.ts, knowledge.service.ts, knowledge-search.service.ts}
  modules/automation/{automation.module.ts, workflows.controller.ts, workflows.service.ts, workflow-runner.service.ts, ai-assistance.service.ts, pii-redactor.service.ts}
  integrations/ai/{ai-provider.interface.ts, gemini.adapter.ts, openai.adapter.ts}
apps/web/src/features/{knowledge,automation}/{api/*, components/*}
```

### I. Acceptance Criteria
1. Active workflow versions immutable; infinite loops stopped deterministically at `depth <= 5`.
2. AI never auto-sends messages or executes refunds/cancellations; PII stripped prior to external API calls.
3. Retired SOPs never appear in active Inbox search or AI suggestions.

### J. Definition of Done
- [ ] `DB-104`–`112` (and `DB-085`–`086` base) migrated cleanly with GIN index & RLS.
- [ ] `API-068`, `API-135`–`138` implemented & Swagger documented.
- [ ] `UI-055`–`057` + Inbox AI/KB drawers complete (`bn`/`en`, all 5 UI states).
- [ ] `TEST-091`–`102` passing.

### K. Handoff to `PHASE-13`
- **Available:** `employees` base table, `employee_acknowledgments`, `automation-execution` workflow task triggers.
- **Must Remain Stable:** `employees.id` schema, `tasks` creation contract, `automation_workflows` trigger event names.
- **Next Prerequisites:** Workforce shifts, attendance, leaves, and task workload routing (`PHASE-13`).
