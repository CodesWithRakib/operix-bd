ALTER TABLE "qa_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "qa_checklists" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "qa_reviews" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "qa_review_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sla_policies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sla_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "qa_templates",
  "qa_checklists",
  "qa_reviews",
  "qa_review_items",
  "sla_policies"
TO operix_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "sla_events" TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "sla_events" FROM operix_app;
