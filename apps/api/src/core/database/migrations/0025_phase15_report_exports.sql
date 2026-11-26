CREATE TABLE "report_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"report_key" varchar(64) NOT NULL,
	"format" varchar(10) NOT NULL,
	"filters_json" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'QUEUED' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"object_key" text,
	"expires_at" timestamp with time zone,
	"error_message" text,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_report_exports_format" CHECK ("report_exports"."format" IN ('CSV', 'XLSX', 'PDF')),
	CONSTRAINT "chk_report_exports_status" CHECK ("report_exports"."status" IN ('QUEUED', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED'))
);
--> statement-breakpoint
ALTER TABLE "report_exports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_report_exports_tenant_req_created" ON "report_exports" USING btree ("tenant_id","requested_by","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_report_exports_status_expires" ON "report_exports" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "idx_conversations_tenant_created" ON "conversations" USING btree ("tenant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_orders_tenant_created" ON "orders" USING btree ("tenant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_shipments_tenant_created" ON "shipments" USING btree ("tenant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE POLICY "rls_report_exports_dual_scope" ON "report_exports" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));