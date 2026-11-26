CREATE TABLE "ai_prompt_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid,
	"task_type" varchar(40) NOT NULL,
	"provider" varchar(40) NOT NULL,
	"model" varchar(80) NOT NULL,
	"prompt_version" varchar(32) NOT NULL,
	"pii_redacted" boolean DEFAULT true NOT NULL,
	"output_text" text,
	"accepted_by_user_id" uuid,
	"was_edited" boolean,
	"latency_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_prompt_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "automation_run_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"step_index" smallint NOT NULL,
	"action_type" varchar(60) NOT NULL,
	"status" varchar(24) NOT NULL,
	"output_snapshot" jsonb,
	"error_message" text,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "automation_run_steps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "automation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workflow_version_id" uuid NOT NULL,
	"trigger_event_id" uuid NOT NULL,
	"depth" smallint DEFAULT 1 NOT NULL,
	"status" varchar(24) NOT NULL,
	"input_snapshot" jsonb NOT NULL,
	"error_message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "chk_automation_runs_depth" CHECK ("automation_runs"."depth" BETWEEN 1 AND 5),
	CONSTRAINT "chk_automation_runs_status" CHECK ("automation_runs"."status" IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD_LETTERED'))
);
--> statement-breakpoint
ALTER TABLE "automation_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "automation_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"definition_json" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'DRAFT' NOT NULL,
	"activated_by" uuid,
	"activated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_automation_versions_status" CHECK ("automation_versions"."status" IN ('DRAFT', 'ACTIVE', 'ARCHIVED'))
);
--> statement-breakpoint
ALTER TABLE "automation_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "automation_workflows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" varchar(160) NOT NULL,
	"trigger_event" varchar(80) NOT NULL,
	"active_version_id" uuid,
	"is_enabled" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "automation_workflows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "employee_acknowledgments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"article_version_id" uuid NOT NULL,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"employee_code" varchar(40) NOT NULL,
	"department" varchar(80) NOT NULL,
	"job_title" varchar(100) NOT NULL,
	"manager_user_id" uuid,
	"employment_status" varchar(24) DEFAULT 'ACTIVE' NOT NULL,
	"joined_on" date NOT NULL,
	"terminated_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_employees_status" CHECK ("employees"."employment_status" IN ('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"category_id" uuid NOT NULL,
	"title" varchar(255) NOT NULL,
	"visibility" varchar(24) NOT NULL,
	"status" varchar(20) DEFAULT 'DRAFT' NOT NULL,
	"current_version_id" uuid,
	"requires_acknowledgment" boolean DEFAULT false NOT NULL,
	"review_due_at" date,
	"deleted_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_knowledge_articles_visibility" CHECK ("knowledge_articles"."visibility" IN ('INTERNAL_ONLY', 'TENANT_SHARED')),
	CONSTRAINT "chk_knowledge_articles_status" CHECK ("knowledge_articles"."status" IN ('DRAFT', 'PUBLISHED', 'RETIRED'))
);
--> statement-breakpoint
ALTER TABLE "knowledge_articles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "knowledge_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"name" varchar(120) NOT NULL,
	"visibility" varchar(24) NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_knowledge_categories_visibility" CHECK ("knowledge_categories"."visibility" IN ('INTERNAL_ONLY', 'TENANT_SHARED'))
);
--> statement-breakpoint
ALTER TABLE "knowledge_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "knowledge_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"article_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"body_markdown" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"search_vector" "tsvector",
	"published_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"lead_user_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_prompt_logs" ADD CONSTRAINT "ai_prompt_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_prompt_logs" ADD CONSTRAINT "ai_prompt_logs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_prompt_logs" ADD CONSTRAINT "ai_prompt_logs_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_run_id_automation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."automation_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_workflow_version_id_automation_versions_id_fk" FOREIGN KEY ("workflow_version_id") REFERENCES "public"."automation_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_versions" ADD CONSTRAINT "automation_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_versions" ADD CONSTRAINT "automation_versions_workflow_id_automation_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."automation_workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_versions" ADD CONSTRAINT "automation_versions_activated_by_users_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_workflows" ADD CONSTRAINT "automation_workflows_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_workflows" ADD CONSTRAINT "automation_workflows_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_acknowledgments" ADD CONSTRAINT "employee_acknowledgments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_acknowledgments" ADD CONSTRAINT "employee_acknowledgments_article_version_id_knowledge_versions_id_fk" FOREIGN KEY ("article_version_id") REFERENCES "public"."knowledge_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_manager_user_id_users_id_fk" FOREIGN KEY ("manager_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_category_id_knowledge_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."knowledge_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_categories" ADD CONSTRAINT "knowledge_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_article_id_knowledge_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."knowledge_articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_lead_user_id_users_id_fk" FOREIGN KEY ("lead_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ai_prompt_logs_tenant_created" ON "ai_prompt_logs" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_automation_run_steps_run_step" ON "automation_run_steps" USING btree ("run_id","step_index");--> statement-breakpoint
CREATE INDEX "idx_automation_runs_tenant_status_started" ON "automation_runs" USING btree ("tenant_id","status","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_automation_versions_workflow_version" ON "automation_versions" USING btree ("workflow_id","version");--> statement-breakpoint
CREATE INDEX "idx_automation_workflows_tenant_trigger_enabled" ON "automation_workflows" USING btree ("tenant_id","trigger_event","is_enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_employee_acknowledgments_emp_ver" ON "employee_acknowledgments" USING btree ("employee_id","article_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_employees_user_id" ON "employees" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_employees_employee_code" ON "employees" USING btree ("employee_code");--> statement-breakpoint
CREATE INDEX "idx_knowledge_articles_tenant_status_visibility" ON "knowledge_articles" USING btree ("tenant_id","status","visibility");--> statement-breakpoint
CREATE INDEX "idx_knowledge_categories_tenant_visibility" ON "knowledge_categories" USING btree ("tenant_id","visibility");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_knowledge_versions_article_version" ON "knowledge_versions" USING btree ("article_id","version");--> statement-breakpoint
CREATE INDEX "idx_knowledge_versions_search_vector" ON "knowledge_versions" USING gin ("search_vector");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_teams_lower_name" ON "teams" USING btree (lower("name"));--> statement-breakpoint
CREATE POLICY "rls_ai_prompt_logs_tenant_isolation" ON "ai_prompt_logs" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_automation_run_steps_tenant_isolation" ON "automation_run_steps" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_automation_runs_tenant_isolation" ON "automation_runs" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_automation_versions_tenant_isolation" ON "automation_versions" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_automation_workflows_tenant_isolation" ON "automation_workflows" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_knowledge_articles_dual_scope" ON "knowledge_articles" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_knowledge_categories_dual_scope" ON "knowledge_categories" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_knowledge_versions_dual_scope" ON "knowledge_versions" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));