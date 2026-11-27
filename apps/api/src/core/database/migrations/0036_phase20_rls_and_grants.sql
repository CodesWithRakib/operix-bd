ALTER TABLE "data_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_keys" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE
  "data_requests",
  "api_keys"
TO operix_app;--> statement-breakpoint
REVOKE DELETE ON TABLE
  "data_requests",
  "api_keys"
FROM operix_app;
