CREATE EXTENSION IF NOT EXISTS pgcrypto;--> statement-breakpoint
DO $$
BEGIN
  -- Staging/production DBAs pre-create `operix_app` via IaC/Vault before running migrations.
  -- In local dev/CI where it does not yet exist, create the non-superuser runtime role.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operix_app') THEN
    CREATE ROLE operix_app WITH LOGIN PASSWORD 'operix_dev_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "tenant_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_business_hours" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_holidays" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO operix_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO operix_app;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO operix_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO operix_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "audit_logs" FROM operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "security_events" FROM operix_app;
