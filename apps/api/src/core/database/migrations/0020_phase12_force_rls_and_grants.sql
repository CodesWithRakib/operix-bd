ALTER TABLE "ai_prompt_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "automation_run_steps" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "automation_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "automation_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "automation_workflows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "knowledge_articles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "knowledge_categories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "knowledge_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "teams",
  "employees",
  "automation_workflows",
  "automation_versions",
  "automation_runs",
  "automation_run_steps",
  "ai_prompt_logs",
  "knowledge_categories",
  "knowledge_articles",
  "knowledge_versions",
  "employee_acknowledgments"
TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "employee_acknowledgments" FROM operix_app;
