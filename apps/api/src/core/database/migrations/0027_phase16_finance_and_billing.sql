CREATE TABLE "expense_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(50) NOT NULL,
	"name" varchar(120) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expense_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"vendor_id" uuid,
	"allocated_tenant_id" uuid,
	"description" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'BDT' NOT NULL,
	"incurred_on" date NOT NULL,
	"status" varchar(24) DEFAULT 'SUBMITTED' NOT NULL,
	"receipt_object_key" text,
	"created_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_expenses_amount_pos" CHECK ("expenses"."amount_minor" > 0),
	CONSTRAINT "chk_expenses_status" CHECK ("expenses"."status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PAID', 'REJECTED')),
	CONSTRAINT "chk_expenses_maker_checker" CHECK ("expenses"."approved_by" IS NULL OR "expenses"."created_by" <> "expenses"."approved_by")
);
--> statement-breakpoint
ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "financial_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"adjustment_type" varchar(20) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"approved_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_financial_adjustments_maker_checker" CHECK ("financial_adjustments"."created_by" <> "financial_adjustments"."approved_by"),
	CONSTRAINT "chk_financial_adjustments_amount_pos" CHECK ("financial_adjustments"."amount_minor" > 0),
	CONSTRAINT "chk_financial_adjustments_type" CHECK ("financial_adjustments"."adjustment_type" IN ('CREDIT_NOTE', 'DEBIT_NOTE', 'WAIVER'))
);
--> statement-breakpoint
ALTER TABLE "financial_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"description" varchar(255) NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"line_total_minor" bigint NOT NULL,
	CONSTRAINT "chk_invoice_items_valid" CHECK ("invoice_items"."quantity" > 0 AND "invoice_items"."unit_price_minor" >= 0 AND "invoice_items"."line_total_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "invoice_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subscription_id" uuid,
	"invoice_number" varchar(64) NOT NULL,
	"status" "invoice_status" DEFAULT 'DRAFT' NOT NULL,
	"currency" char(3) DEFAULT 'BDT' NOT NULL,
	"subtotal_minor" bigint NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"discount_minor" bigint DEFAULT 0 NOT NULL,
	"total_minor" bigint NOT NULL,
	"amount_paid_minor" bigint DEFAULT 0 NOT NULL,
	"billing_period_start" timestamp with time zone,
	"billing_period_end" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"due_at" timestamp with time zone NOT NULL,
	"pdf_object_key" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_invoices_amounts_non_neg" CHECK ("invoices"."subtotal_minor" >= 0 AND "invoices"."tax_minor" >= 0 AND "invoices"."discount_minor" >= 0 AND "invoices"."total_minor" >= 0 AND "invoices"."amount_paid_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"provider" varchar(60) NOT NULL,
	"provider_reference" varchar(255) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'BDT' NOT NULL,
	"status" "payment_status" NOT NULL,
	"proof_object_key" text,
	"reconciled_by" uuid,
	"reconciled_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"raw_metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_payments_amount_pos" CHECK ("payments"."amount_minor" > 0),
	CONSTRAINT "chk_payments_provider" CHECK ("payments"."provider" IN ('SSLCOMMERZ', 'BKASH', 'NAGAD', 'MANUAL_MFS', 'MANUAL_BANK'))
);
--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "salary_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"period_month" date NOT NULL,
	"base_salary_minor" bigint NOT NULL,
	"bonus_minor" bigint DEFAULT 0 NOT NULL,
	"deduction_minor" bigint DEFAULT 0 NOT NULL,
	"net_pay_minor" bigint NOT NULL,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"paid_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_salary_records_amounts_non_neg" CHECK ("salary_records"."base_salary_minor" >= 0 AND "salary_records"."bonus_minor" >= 0 AND "salary_records"."deduction_minor" >= 0 AND "salary_records"."net_pay_minor" >= 0),
	CONSTRAINT "chk_salary_records_status" CHECK ("salary_records"."status" IN ('DRAFT', 'APPROVED', 'PAID')),
	CONSTRAINT "chk_salary_records_maker_checker" CHECK ("salary_records"."approved_by" IS NULL OR "salary_records"."created_by" <> "salary_records"."approved_by")
);
--> statement-breakpoint
ALTER TABLE "salary_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(180) NOT NULL,
	"contact_phone" varchar(30),
	"email" varchar(255),
	"tax_id" varchar(80),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vendors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_expense_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_allocated_tenant_id_tenants_id_fk" FOREIGN KEY ("allocated_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_reconciled_by_users_id_fk" FOREIGN KEY ("reconciled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_records" ADD CONSTRAINT "salary_records_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_records" ADD CONSTRAINT "salary_records_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_records" ADD CONSTRAINT "salary_records_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_expense_categories_code" ON "expense_categories" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_expenses_status_incurred" ON "expenses" USING btree ("status","incurred_on");--> statement-breakpoint
CREATE INDEX "idx_expenses_allocated_tenant" ON "expenses" USING btree ("allocated_tenant_id");--> statement-breakpoint
CREATE INDEX "idx_financial_adjustments_invoice_id" ON "financial_adjustments" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "idx_invoice_items_invoice_id" ON "invoice_items" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_invoices_number" ON "invoices" USING btree ("invoice_number");--> statement-breakpoint
CREATE INDEX "idx_invoices_tenant_status_due" ON "invoices" USING btree ("tenant_id","status","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_invoices_sub_period_active" ON "invoices" USING btree ("subscription_id","billing_period_start","billing_period_end") WHERE "invoices"."subscription_id" IS NOT NULL AND "invoices"."status" <> 'VOIDED';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payments_provider_ref" ON "payments" USING btree ("provider","provider_reference");--> statement-breakpoint
CREATE INDEX "idx_payments_tenant_invoice_status" ON "payments" USING btree ("tenant_id","invoice_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_salary_records_emp_month" ON "salary_records" USING btree ("employee_id","period_month");--> statement-breakpoint
CREATE INDEX "idx_vendors_name" ON "vendors" USING btree ("name");--> statement-breakpoint
CREATE POLICY "platform_isolation_expense_categories" ON "expense_categories" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
));--> statement-breakpoint
CREATE POLICY "platform_isolation_expenses" ON "expenses" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_financial_adjustments" ON "financial_adjustments" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_invoice_items" ON "invoice_items" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_invoices" ON "invoices" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "tenant_isolation_payments" ON "payments" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
));--> statement-breakpoint
CREATE POLICY "platform_isolation_salary_records" ON "salary_records" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
));--> statement-breakpoint
CREATE POLICY "platform_isolation_vendors" ON "vendors" AS PERMISSIVE FOR ALL TO public USING ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)) WITH CHECK ((
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
));