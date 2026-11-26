ALTER TABLE "job_failures" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE
  "feature_flags",
  "integration_configs",
  "job_failures"
TO operix_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE
  "backup_records"
TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE
  "backup_records"
FROM operix_app;--> statement-breakpoint
REVOKE DELETE ON TABLE
  "job_failures"
FROM operix_app;
