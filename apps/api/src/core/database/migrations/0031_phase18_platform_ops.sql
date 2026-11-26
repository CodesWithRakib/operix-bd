CREATE TABLE "backup_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"backup_type" varchar(30) NOT NULL,
	"status" varchar(20) NOT NULL,
	"rpo_minutes" integer,
	"rto_minutes" integer,
	"verified_by" uuid,
	"notes" text,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feature_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flag_key" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"default_enabled" boolean DEFAULT false NOT NULL,
	"tenant_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(60) NOT NULL,
	"config_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"health_status" varchar(24) DEFAULT 'UNKNOWN' NOT NULL,
	"last_checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue_name" varchar(80) NOT NULL,
	"job_id" varchar(120) NOT NULL,
	"job_name" varchar(120) NOT NULL,
	"tenant_id" uuid,
	"payload_sanitized" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_message" text NOT NULL,
	"attempts_made" integer DEFAULT 1 NOT NULL,
	"status" varchar(24) DEFAULT 'DEAD_LETTERED' NOT NULL,
	"retried_by" uuid,
	"retry_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_failures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "backup_records" ADD CONSTRAINT "backup_records_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_failures" ADD CONSTRAINT "job_failures_retried_by_users_id_fk" FOREIGN KEY ("retried_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_backup_records_executed" ON "backup_records" USING btree ("executed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_feature_flags_key" ON "feature_flags" USING btree ("flag_key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_integration_configs_provider" ON "integration_configs" USING btree ("provider");--> statement-breakpoint
CREATE INDEX "idx_job_failures_queue_status_created" ON "job_failures" USING btree ("queue_name","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE POLICY "rls_job_failures_dual_scope" ON "job_failures" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));