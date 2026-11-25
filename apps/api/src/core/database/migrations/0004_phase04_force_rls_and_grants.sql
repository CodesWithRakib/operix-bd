ALTER TABLE "tenant_members" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_client_assignments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lead_sources" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "leads" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lead_activities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "proposals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contracts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_profiles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_onboarding_checklists" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_onboarding_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service_agreements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaigns" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaign_leads" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "referrals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_approvals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscription_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "usage_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "tenant_members",
  "staff_client_assignments",
  "lead_sources",
  "leads",
  "lead_activities",
  "proposals",
  "contracts",
  "client_profiles",
  "client_onboarding_checklists",
  "client_onboarding_items",
  "service_agreements",
  "campaigns",
  "campaign_leads",
  "referrals",
  "client_approvals",
  "plans",
  "plan_features",
  "subscriptions",
  "subscription_items",
  "usage_records"
TO operix_app;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "usage_records" FROM operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "audit_logs", "security_events" FROM operix_app;
