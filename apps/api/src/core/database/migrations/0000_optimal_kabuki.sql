CREATE TYPE "public"."approval_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."channel_type" AS ENUM('MESSENGER', 'INSTAGRAM', 'WEBSITE_CHAT', 'WHATSAPP');--> statement-breakpoint
CREATE TYPE "public"."connection_status" AS ENUM('NOT_CONFIGURED', 'PENDING', 'PENDING_APPROVAL', 'ACTIVE', 'DEGRADED', 'EXPIRED', 'REVOKED', 'ERROR', 'DISCONNECTED');--> statement-breakpoint
CREATE TYPE "public"."conversation_status" AS ENUM('OPEN', 'PENDING', 'RESOLVED', 'ARCHIVED', 'SPAM');--> statement-breakpoint
CREATE TYPE "public"."delivery_status" AS ENUM('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOIDED');--> statement-breakpoint
CREATE TYPE "public"."lead_stage" AS ENUM('NEW', 'CONTACTED', 'QUALIFIED', 'DEMO', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST');--> statement-breakpoint
CREATE TYPE "public"."membership_status" AS ENUM('INVITED', 'ACTIVE', 'SUSPENDED', 'REMOVED');--> statement-breakpoint
CREATE TYPE "public"."message_direction" AS ENUM('INBOUND', 'OUTBOUND');--> statement-breakpoint
CREATE TYPE "public"."message_sender_type" AS ENUM('CUSTOMER', 'AGENT', 'SYSTEM', 'AI_DRAFT');--> statement-breakpoint
CREATE TYPE "public"."message_type" AS ENUM('TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'FILE', 'TEMPLATE', 'ORDER_SUMMARY');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('DRAFT', 'PENDING_VERIFICATION', 'CONFIRMED', 'READY_TO_SHIP', 'COURIER_BOOKED', 'IN_TRANSIT', 'DELIVERED', 'FAILED_DELIVERY', 'RETURN_REQUESTED', 'RETURNED', 'CANCELLED', 'ON_HOLD');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('COD', 'PREPAID_MFS', 'PREPAID_BANK', 'PREPAID_CARD');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('PENDING', 'VALIDATED', 'FAILED', 'CANCELLED', 'REFUNDED', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."priority_level" AS ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('PENDING_APPROVAL', 'APPROVED', 'PROCESSING', 'COMPLETED', 'FAILED', 'REJECTED', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."return_status" AS ENUM('REQUESTED', 'APPROVED', 'REJECTED', 'PICKUP_BOOKED', 'RECEIVED', 'INSPECTED', 'REFUNDED', 'EXCHANGED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."scope_type" AS ENUM('GLOBAL', 'TENANT', 'TEAM', 'ASSIGNED', 'OWN');--> statement-breakpoint
CREATE TYPE "public"."shipment_status" AS ENUM('PENDING_BOOKING', 'BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_ATTEMPT', 'RTO_INITIATED', 'RETURNED', 'CANCELLED', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('DRAFT', 'PENDING_PAYMENT', 'TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE', 'SUSPENDED', 'CANCELLED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."tenant_status" AS ENUM('PENDING_SETUP', 'ACTIVE', 'GRACE', 'SUSPENDED', 'OFFBOARDED');--> statement-breakpoint
CREATE TYPE "public"."ticket_status" AS ENUM('OPEN', 'IN_PROGRESS', 'WAITING_ON_CLIENT', 'ESCALATED', 'RESOLVED', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('INVITED', 'ACTIVE', 'SUSPENDED', 'TERMINATED');--> statement-breakpoint
CREATE TYPE "public"."verification_outcome" AS ENUM('CONFIRMED', 'NO_ANSWER', 'BUSY', 'WRONG_NUMBER', 'CANCEL_REQUESTED', 'CALLBACK_REQUESTED');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"actor_user_id" uuid,
	"actor_type" varchar(32) NOT NULL,
	"action" varchar(160) NOT NULL,
	"entity_type" varchar(80) NOT NULL,
	"entity_id" uuid,
	"before_data" jsonb,
	"after_data" jsonb,
	"reason" text,
	"request_id" varchar(100),
	"ip_address" "inet",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"user_id" uuid,
	"route_key" varchar(160) NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"status" varchar(20) NOT NULL,
	"response_status" smallint,
	"response_body" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"aggregate_type" varchar(80) NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"event_name" varchar(120) NOT NULL,
	"queue_name" varchar(80),
	"payload" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'PENDING' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "security_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"user_id" uuid,
	"event_type" varchar(80) NOT NULL,
	"severity" varchar(16) NOT NULL,
	"details" jsonb NOT NULL,
	"ip_address" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenant_business_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"day_of_week" smallint NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"open_time" time NOT NULL,
	"close_time" time NOT NULL,
	CONSTRAINT "chk_tenant_business_hours_day" CHECK ("tenant_business_hours"."day_of_week" BETWEEN 0 AND 6)
);
--> statement-breakpoint
ALTER TABLE "tenant_business_hours" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant_holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"holiday_date" date NOT NULL,
	"name" varchar(150) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_holidays" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"cod_verification_required" boolean DEFAULT true NOT NULL,
	"cod_max_attempts" smallint DEFAULT 3 NOT NULL,
	"portal_show_conversations" boolean DEFAULT true NOT NULL,
	"ai_enabled" boolean DEFAULT false NOT NULL,
	"ai_pii_redaction" boolean DEFAULT true NOT NULL,
	"refund_client_approval_threshold_minor" bigint DEFAULT 0 NOT NULL,
	"cancel_client_approval_threshold_minor" bigint DEFAULT 500000 NOT NULL,
	"require_mfa_for_members" boolean DEFAULT false NOT NULL,
	"retention_days_messages" integer DEFAULT 730 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(180) NOT NULL,
	"slug" varchar(100) NOT NULL,
	"status" "tenant_status" DEFAULT 'PENDING_SETUP' NOT NULL,
	"timezone" varchar(64) DEFAULT 'Asia/Dhaka' NOT NULL,
	"currency" char(3) DEFAULT 'BDT' NOT NULL,
	"locale" varchar(5) DEFAULT 'bn' NOT NULL,
	"order_seq_counter" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_business_hours" ADD CONSTRAINT "tenant_business_hours_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_holidays" ADD CONSTRAINT "tenant_holidays_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_audit_logs_tenant_created" ON "audit_logs" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_entity_created" ON "audit_logs" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_actor_created" ON "audit_logs" USING btree ("actor_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_idempotency_scope_route_key" ON "idempotency_keys" USING btree (COALESCE("tenant_id", '00000000-0000-0000-0000-000000000000'::uuid),"route_key","idempotency_key");--> statement-breakpoint
CREATE INDEX "idx_idempotency_keys_expires_at" ON "idempotency_keys" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_outbox_events_status_created" ON "outbox_events" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "idx_security_events_type_created" ON "security_events" USING btree ("event_type","created_at");--> statement-breakpoint
CREATE INDEX "idx_security_events_severity_created" ON "security_events" USING btree ("severity","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenant_business_hours_tenant_day" ON "tenant_business_hours" USING btree ("tenant_id","day_of_week");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenant_holidays_tenant_date" ON "tenant_holidays" USING btree ("tenant_id","holiday_date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenant_settings_tenant_id" ON "tenant_settings" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenants_slug" ON "tenants" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "idx_tenants_status" ON "tenants" USING btree ("status");--> statement-breakpoint
CREATE POLICY "tenant_isolation_audit_logs" ON "audit_logs" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR (tenant_id IS NULL AND current_setting('app.platform_scope', true) = 'true')
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_tenant_business_hours" ON "tenant_business_hours" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_tenant_holidays" ON "tenant_holidays" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_tenant_settings" ON "tenant_settings" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));