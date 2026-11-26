ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consent_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE
  "notifications",
  "notification_templates",
  "notification_preferences"
TO operix_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE
  "notification_deliveries"
TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE
  "notification_deliveries"
FROM operix_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (revoked_at) ON TABLE
  "consent_records"
TO operix_app;--> statement-breakpoint
REVOKE DELETE ON TABLE
  "consent_records"
FROM operix_app;
