CREATE TABLE "callback_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"verification_task_id" uuid NOT NULL,
	"scheduled_for" timestamp with time zone NOT NULL,
	"status" varchar(20) DEFAULT 'PENDING' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_callback_schedules_status" CHECK ("callback_schedules"."status" IN ('PENDING', 'TRIGGERED', 'COMPLETED', 'CANCELLED'))
);
--> statement-breakpoint
ALTER TABLE "callback_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "verification_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"verification_task_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"outcome" "verification_outcome" NOT NULL,
	"notes" text,
	"duration_seconds" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_verification_attempts_duration_non_neg" CHECK ("verification_attempts"."duration_seconds" >= 0 OR "verification_attempts"."duration_seconds" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "verification_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "verification_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"assigned_user_id" uuid,
	"status" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"attempt_count" smallint DEFAULT 0 NOT NULL,
	"advisory_risk_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"next_callback_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_verification_tasks_attempt_non_neg" CHECK ("verification_tasks"."attempt_count" >= 0),
	CONSTRAINT "chk_verification_tasks_status" CHECK ("verification_tasks"."status" IN ('PENDING', 'IN_PROGRESS', 'CALLBACK_SCHEDULED', 'CONFIRMED', 'CANCELLED', 'ESCALATED'))
);
--> statement-breakpoint
ALTER TABLE "verification_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "callback_schedules" ADD CONSTRAINT "callback_schedules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "callback_schedules" ADD CONSTRAINT "callback_schedules_verification_task_id_verification_tasks_id_fk" FOREIGN KEY ("verification_task_id") REFERENCES "public"."verification_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "callback_schedules" ADD CONSTRAINT "callback_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_attempts" ADD CONSTRAINT "verification_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_attempts" ADD CONSTRAINT "verification_attempts_verification_task_id_verification_tasks_id_fk" FOREIGN KEY ("verification_task_id") REFERENCES "public"."verification_tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_attempts" ADD CONSTRAINT "verification_attempts_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_attempts" ADD CONSTRAINT "verification_attempts_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_tasks" ADD CONSTRAINT "verification_tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_tasks" ADD CONSTRAINT "verification_tasks_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_tasks" ADD CONSTRAINT "verification_tasks_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_callback_schedules_status_for" ON "callback_schedules" USING btree ("status","scheduled_for");--> statement-breakpoint
CREATE INDEX "idx_callback_schedules_task_for" ON "callback_schedules" USING btree ("verification_task_id","scheduled_for");--> statement-breakpoint
CREATE INDEX "idx_verification_attempts_task_created" ON "verification_attempts" USING btree ("verification_task_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_verification_attempts_order_created" ON "verification_attempts" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_verification_tasks_order_id" ON "verification_tasks" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "idx_verification_tasks_tenant_status_cb" ON "verification_tasks" USING btree ("tenant_id","status","next_callback_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation_callback_schedules" ON "callback_schedules" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_verification_attempts" ON "verification_attempts" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_verification_tasks" ON "verification_tasks" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));