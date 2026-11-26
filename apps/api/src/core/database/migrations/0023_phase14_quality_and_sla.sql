CREATE TABLE "qa_checklists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"template_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"criteria" jsonb NOT NULL,
	"pass_threshold" smallint DEFAULT 80 NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_qa_checklists_pass_threshold" CHECK ("qa_checklists"."pass_threshold" BETWEEN 1 AND 100)
);
--> statement-breakpoint
ALTER TABLE "qa_checklists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "qa_review_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"criterion_key" varchar(64) NOT NULL,
	"score" smallint NOT NULL,
	"max_score" smallint NOT NULL,
	"evidence_note" text,
	CONSTRAINT "chk_qa_review_items_score_range" CHECK ("qa_review_items"."score" >= 0 AND "qa_review_items"."score" <= "qa_review_items"."max_score")
);
--> statement-breakpoint
ALTER TABLE "qa_review_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "qa_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"checklist_id" uuid NOT NULL,
	"target_type" varchar(30) NOT NULL,
	"target_id" uuid NOT NULL,
	"reviewed_user_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"total_score" smallint NOT NULL,
	"passed" boolean NOT NULL,
	"severity" varchar(20) DEFAULT 'LOW' NOT NULL,
	"feedback" text,
	"rework_task_id" uuid,
	"acknowledged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_qa_reviews_target_type" CHECK ("qa_reviews"."target_type" IN ('CONVERSATION', 'ORDER', 'COD_CALL')),
	CONSTRAINT "chk_qa_reviews_total_score" CHECK ("qa_reviews"."total_score" BETWEEN 0 AND 100),
	CONSTRAINT "chk_qa_reviews_severity" CHECK ("qa_reviews"."severity" IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
	CONSTRAINT "chk_qa_reviews_no_self_review" CHECK ("qa_reviews"."reviewed_user_id" <> "qa_reviews"."reviewer_user_id")
);
--> statement-breakpoint
ALTER TABLE "qa_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "qa_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"name" varchar(160) NOT NULL,
	"review_target" varchar(30) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_qa_templates_review_target" CHECK ("qa_templates"."review_target" IN ('CONVERSATION', 'ORDER', 'COD_CALL'))
);
--> statement-breakpoint
ALTER TABLE "qa_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sla_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"entity_type" varchar(40) NOT NULL,
	"entity_id" uuid NOT NULL,
	"event_type" varchar(30) NOT NULL,
	"elapsed_business_minutes" integer DEFAULT 0 NOT NULL,
	"override_reason" text,
	"actor_user_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_sla_events_event_type" CHECK ("sla_events"."event_type" IN ('STARTED', 'PAUSED', 'RESUMED', 'WARNING', 'BREACHED', 'MET', 'OVERRIDDEN'))
);
--> statement-breakpoint
ALTER TABLE "sla_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sla_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"target_type" varchar(30) NOT NULL,
	"priority" "priority_level" DEFAULT 'NORMAL' NOT NULL,
	"first_response_minutes" integer NOT NULL,
	"resolution_minutes" integer NOT NULL,
	"use_business_hours" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_sla_policies_target_type" CHECK ("sla_policies"."target_type" IN ('INBOX_FRT', 'INBOX_RT', 'COD_VERIFY', 'SUPPORT_TICKET')),
	CONSTRAINT "chk_sla_policies_positive_minutes" CHECK ("sla_policies"."first_response_minutes" > 0 AND "sla_policies"."resolution_minutes" > 0)
);
--> statement-breakpoint
ALTER TABLE "sla_policies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "qa_checklists" ADD CONSTRAINT "qa_checklists_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_checklists" ADD CONSTRAINT "qa_checklists_template_id_qa_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."qa_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_review_items" ADD CONSTRAINT "qa_review_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_review_items" ADD CONSTRAINT "qa_review_items_review_id_qa_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."qa_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_checklist_id_qa_checklists_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."qa_checklists"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_reviewed_user_id_users_id_fk" FOREIGN KEY ("reviewed_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_rework_task_id_tasks_id_fk" FOREIGN KEY ("rework_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_templates" ADD CONSTRAINT "qa_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_templates" ADD CONSTRAINT "qa_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_events" ADD CONSTRAINT "sla_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_events" ADD CONSTRAINT "sla_events_policy_id_sla_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."sla_policies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_events" ADD CONSTRAINT "sla_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_qa_checklists_template_version" ON "qa_checklists" USING btree ("template_id","version");--> statement-breakpoint
CREATE INDEX "idx_qa_review_items_review" ON "qa_review_items" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "idx_qa_reviews_tenant_reviewed_created" ON "qa_reviews" USING btree ("tenant_id","reviewed_user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_qa_templates_tenant_target" ON "qa_templates" USING btree ("tenant_id","review_target");--> statement-breakpoint
CREATE INDEX "idx_sla_events_tenant_entity_occurred" ON "sla_events" USING btree ("tenant_id","entity_type","entity_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sla_policies_tenant_target_priority" ON "sla_policies" USING btree ("tenant_id","target_type","priority");--> statement-breakpoint
CREATE POLICY "rls_qa_checklists_dual_isolation" ON "qa_checklists" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_qa_review_items" ON "qa_review_items" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_qa_reviews" ON "qa_reviews" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_qa_templates_dual_isolation" ON "qa_templates" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_sla_events" ON "sla_events" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_sla_policies" ON "sla_policies" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));