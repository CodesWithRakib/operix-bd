CREATE TABLE "chat_widget_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"widget_key" varchar(64) NOT NULL,
	"channel_connection_id" uuid NOT NULL,
	"allowed_origins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"brand_color" varchar(16) DEFAULT '#0F172A' NOT NULL,
	"welcome_message_bn" text NOT NULL,
	"welcome_message_en" text NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_widget_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "chat_widget_visitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"visitor_token_id" varchar(128) NOT NULL,
	"display_name" varchar(120),
	"phone_encrypted" text,
	"consent_given" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_widget_visitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_widget_configs" ADD CONSTRAINT "chat_widget_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_widget_configs" ADD CONSTRAINT "chat_widget_configs_channel_connection_id_channel_connections_id_fk" FOREIGN KEY ("channel_connection_id") REFERENCES "public"."channel_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_widget_visitors" ADD CONSTRAINT "chat_widget_visitors_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chat_widget_configs_tenant_id" ON "chat_widget_configs" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chat_widget_configs_widget_key" ON "chat_widget_configs" USING btree ("widget_key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chat_widget_visitors_tenant_token" ON "chat_widget_visitors" USING btree ("tenant_id","visitor_token_id");--> statement-breakpoint
CREATE INDEX "idx_chat_widget_visitors_last_seen" ON "chat_widget_visitors" USING btree ("tenant_id","last_seen_at");--> statement-breakpoint
CREATE POLICY "rls_chat_widget_configs_tenant_isolation" ON "chat_widget_configs" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_chat_widget_visitors_tenant_isolation" ON "chat_widget_visitors" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));