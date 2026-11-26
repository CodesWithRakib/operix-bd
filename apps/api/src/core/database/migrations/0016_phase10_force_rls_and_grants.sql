ALTER TABLE "verification_tasks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "verification_attempts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "callback_schedules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "verification_tasks",
  "verification_attempts",
  "callback_schedules"
TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "verification_attempts" FROM operix_app;
