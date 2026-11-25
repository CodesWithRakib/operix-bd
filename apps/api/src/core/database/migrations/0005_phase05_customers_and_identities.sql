CREATE TABLE "customer_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"channel" "channel_type" NOT NULL,
	"external_user_id" varchar(255) NOT NULL,
	"display_name" varchar(255),
	"avatar_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_identities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"display_name" varchar(255) NOT NULL,
	"primary_phone_encrypted" text,
	"phone_masked" varchar(24),
	"phone_search_hash" varchar(128),
	"email_encrypted" text,
	"default_district" varchar(80),
	"default_area" varchar(120),
	"default_address_encrypted" text,
	"total_orders_count" integer DEFAULT 0 NOT NULL,
	"rto_count" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"merged_into_customer_id" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_identities" ADD CONSTRAINT "customer_identities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_identities" ADD CONSTRAINT "customer_identities_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_merged_into_customer_id_customers_id_fk" FOREIGN KEY ("merged_into_customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_customer_identities_tenant_channel_ext" ON "customer_identities" USING btree ("tenant_id","channel","external_user_id");--> statement-breakpoint
CREATE INDEX "idx_customer_identities_customer_id" ON "customer_identities" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "idx_customers_tenant_phone_hash" ON "customers" USING btree ("tenant_id","phone_search_hash");--> statement-breakpoint
CREATE INDEX "idx_customers_tenant_created" ON "customers" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_customers_tenant_active_phone_hash" ON "customers" USING btree ("tenant_id","phone_search_hash") WHERE deleted_at IS NULL AND phone_search_hash IS NOT NULL;--> statement-breakpoint
CREATE POLICY "rls_customer_identities_tenant_isolation" ON "customer_identities" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "rls_customers_tenant_isolation" ON "customers" AS PERMISSIVE FOR ALL TO "operix_app" USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));