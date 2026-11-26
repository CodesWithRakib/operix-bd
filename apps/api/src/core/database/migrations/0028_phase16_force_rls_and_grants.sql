ALTER TABLE "invoices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "financial_adjustments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expense_categories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "vendors" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expenses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "salary_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE
  "invoices",
  "invoice_items",
  "payments",
  "expense_categories",
  "vendors",
  "expenses",
  "salary_records"
TO operix_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "financial_adjustments" TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "financial_adjustments" FROM operix_app;--> statement-breakpoint
REVOKE DELETE ON TABLE
  "invoices",
  "invoice_items",
  "payments",
  "expense_categories",
  "vendors",
  "expenses",
  "salary_records"
FROM operix_app;--> statement-breakpoint
INSERT INTO "expense_categories" ("code", "name", "is_active") VALUES
  ('SALARIES', 'Staff Salaries & Payroll', true),
  ('INFRASTRUCTURE', 'Cloud, Hosting & APIs', true),
  ('OFFICE_RENT', 'Office Space & Utilities', true),
  ('MARKETING', 'Sales & Growth Marketing', true),
  ('MISC_OPS', 'Miscellaneous Operating Expenses', true)
ON CONFLICT ("code") DO NOTHING;
